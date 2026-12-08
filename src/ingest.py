"""Collection: feed (or index page) -> article row.

Compliance (data-sources-compliance.md §4-§6):
  - Feeds first: they are published for automated consumption. A section
    index page is read only for outlets with no feed, where robots.txt allows.
  - Named, contactable User-Agent on every request, feeds and articles alike.
  - CRAWL_DELAY seconds between requests to the same host, or the outlet's own
    Crawl-delay where that is longer. Several outlets are worked on at once,
    but never two requests to one host at a time: the wait is per host.
  - At most PAGES_PER_RUN article pages from one outlet in one run, so a run
    cannot balloon. Articles beyond that keep their headline and summary.
  - An article page is fetched only if the outlet's robots.txt allows it
    (src/robots.py). Where it does not, or the file cannot be read, the
    headline and summary from the feed are still stored, without the text.
  - Body text stored for analysis only; never re-served.

Usage:
    python src/ingest.py                 # every active outlet
    python src/ingest.py --limit 5       # first five
    python src/ingest.py --outlet bbc    # one outlet
    python src/ingest.py --no-body       # feed metadata only, no article fetches
"""
import argparse
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import feedparser
import requests
import trafilatura
from dotenv import load_dotenv

from db import connect, seed_outlets
from outlets import OUTLETS
from robots import Robots

load_dotenv()
UA = os.getenv("USER_AGENT", "ParallaxisBot/0.1")
DELAY = float(os.getenv("CRAWL_DELAY", "2.0"))
WORKERS = 8              # outlets worked on at once
PAGES_PER_RUN = 80       # article pages fetched from one outlet in one run
# Article pages are fetched only for outlets in these languages. Body text in the
# others was half of what the hosted database grows by and no analysis reads it
# yet; their headlines, summaries and links are still stored, so the pages can be
# fetched later. See scope-decisions.md, 2026-12-08.
BODY_LANGUAGES = {"en"}


class Net:
    """Every request goes through here. It carries the bot's name, and it makes
    requests to any one host take turns with a pause between them, however
    many outlets are being collected at the same moment."""

    def __init__(self, user_agent, delay):
        self.ua, self.delay = user_agent, delay
        self.lock, self.hosts = threading.Lock(), {}

    def get(self, url, wait=0, timeout=30, accept=None):
        with self.lock:
            h = self.hosts.setdefault(urlsplit(url).netloc, {"turn": threading.Lock(), "free_at": 0.0})
        headers = {"User-Agent": self.ua}
        if accept:
            headers["Accept"] = accept
        with h["turn"]:
            pause = h["free_at"] - time.monotonic()
            if pause > 0:
                time.sleep(pause)
            try:
                return requests.get(url, headers=headers, timeout=timeout)
            finally:
                h["free_at"] = time.monotonic() + max(self.delay, wait)


NET = Net(UA, DELAY)


def published_dt(entry):
    for key in ("published_parsed", "updated_parsed"):
        t = entry.get(key)
        if t:
            return datetime(*t[:6], tzinfo=timezone.utc)
    return None


# Query parameters that track where a click came from and are not part of the
# article's address. Feeds add them; several outlets' robots.txt disallows
# addresses that carry them (Al Jazeera `/*?traffic_source=`, RT `*?`).
TRACKING = ("utm_", "traffic_source", "fbclid", "gclid", "at_medium", "at_campaign",
            "at_custom", "ref", "source", "cmp", "ito")


def clean_url(url):
    p = urlsplit(url.strip())
    keep = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
            if not k.lower().startswith(TRACKING)]
    return urlunsplit((p.scheme, p.netloc, p.path, urlencode(keep), ""))


def fetch_page(url, wait=0):
    """The page's HTML, or None. Failure is normal: paywalls, timeouts."""
    try:
        r = NET.get(url, wait=wait)
        if r.status_code != 200:
            return None
        if r.encoding and r.encoding.lower() == "iso-8859-1":    # the header gave no charset
            r.encoding = r.apparent_encoding
        return r.text
    except requests.RequestException:
        return None


def fetch_body(url, wait=0):
    """Return (text, ok). Failure is normal: paywalls, JS pages, timeouts."""
    html = fetch_page(url, wait)
    text = trafilatura.extract(html, include_comments=False, include_tables=False) if html else None
    return (text, True) if text else (None, False)


def ingest_index(conn, outlet, robots):
    """An outlet with no working feed: read its section index page for article
    links, and take the headline, date and text from each new article's page.
    Used only where robots.txt allows both the index and the articles."""
    oid, slug, index_url = outlet["id"], outlet["slug"], outlet["feed_url"]
    pattern = re.compile(next(o for o in OUTLETS if o["slug"] == slug)["links"])
    with conn.cursor() as cur:
        cur.execute("INSERT INTO ingest_runs (outlet_id) VALUES (%s) RETURNING id", (oid,))
        run_id = cur.fetchone()[0]
    conn.commit()

    links, inserted, skipped, errors, note = [], 0, 0, 0, None
    permitted, why = robots.check(index_url)
    html = fetch_page(index_url, robots.crawl_delay(index_url)) if permitted else None
    if not permitted:
        note = "index page: " + why
    elif not html:
        note = "index page could not be fetched"
    else:
        for href in re.findall(r'href=["\']([^"\'#]+)["\']', html):
            url = clean_url(urljoin(index_url, href))
            if pattern.fullmatch(url) and url not in links:
                links.append(url)

    for url in links:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM articles WHERE url = %s", (url,))
            if cur.fetchone():
                skipped += 1
                continue
        if inserted >= PAGES_PER_RUN:
            note = "stopped at %d new articles; the rest wait for the next run" % PAGES_PER_RUN
            break
        permitted, why = robots.check(url)
        if not permitted:
            errors += 1
            note = note or why
            continue
        page = fetch_page(url, robots.crawl_delay(url))
        doc = trafilatura.bare_extraction(page, with_metadata=True) if page else None
        doc = doc if doc is None or isinstance(doc, dict) else doc.as_dict()
        if not doc or not doc.get("title"):
            errors += 1
            continue
        text = doc.get("text") or None
        when = None
        if doc.get("date"):                       # the page gives a day, not a time
            try:
                when = datetime.fromisoformat(doc["date"][:10]).replace(tzinfo=timezone.utc)
            except ValueError:
                pass
        with conn.cursor() as cur:
            cur.execute(
                """INSERT INTO articles
                     (outlet_id, url, title, summary, published_at, language, body_text, body_chars, extract_ok)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (url) DO NOTHING""",
                (oid, url, doc["title"], (text or "")[:400] or None, when, outlet.get("language"),
                 text, len(text) if text else None, bool(text)),
            )
            inserted += cur.rowcount
        conn.commit()

    with conn.cursor() as cur:
        cur.execute(
            """UPDATE ingest_runs
                  SET finished_at = now(), entries=%s, inserted=%s, skipped=%s, errors=%s, note=%s
                WHERE id = %s""",
            (len(links), inserted, skipped, errors, note, run_id),
        )
    conn.commit()
    return len(links), inserted, skipped, errors, note


def ingest_outlet(conn, outlet, robots, with_body=True):
    oid, slug, feed_url = outlet["id"], outlet["slug"], outlet["feed_url"]
    with conn.cursor() as cur:
        cur.execute("INSERT INTO ingest_runs (outlet_id) VALUES (%s) RETURNING id", (oid,))
        run_id = cur.fetchone()[0]
    conn.commit()

    # Fetched here, not by feedparser, so a refusal shows up as what it is
    # (an HTTP status) and not as a baffling XML error from a block page.
    entries, note = [], None
    inserted = skipped = errors = closed = pages = capped = 0
    try:
        r = NET.get(feed_url, accept="application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5")
        if r.status_code != 200:
            note = "feed http %d" % r.status_code
        else:
            feed = feedparser.parse(r.content)
            entries = feed.entries or []
            if getattr(feed, "bozo", 0) and not entries:
                note = str(getattr(feed, "bozo_exception", "feed parse failed"))[:200]
    except requests.RequestException as ex:
        note = "feed " + type(ex).__name__

    for e in entries:
        raw = (e.get("link") or "").strip()
        if not raw:
            errors += 1
            continue
        url = clean_url(raw)
        with conn.cursor() as cur:
            # rows stored before links were cleaned still carry the tracked address
            cur.execute("SELECT 1 FROM articles WHERE url = %s OR url = %s", (url, raw))
            if cur.fetchone():
                skipped += 1
                continue

        body, ok = (None, False)
        if with_body and pages >= PAGES_PER_RUN:
            capped += 1                       # headline and summary are still stored
        elif with_body:
            permitted, why = robots.check(url)
            if permitted:
                body, ok = fetch_body(url, robots.crawl_delay(url))
                pages += 1
            else:
                closed += 1
                note = note or why

        try:
            with conn.cursor() as cur:
                cur.execute(
                    """INSERT INTO articles
                         (outlet_id, url, title, summary, published_at, language,
                          body_text, body_chars, extract_ok)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (url) DO NOTHING""",
                    (oid, url, e.get("title"), e.get("summary"), published_dt(e),
                     outlet.get("language"), body, len(body) if body else None, ok),
                )
                inserted += cur.rowcount
            conn.commit()
        except Exception as ex:
            conn.rollback()
            errors += 1
            note = note or str(ex)[:200]

    if closed:
        note = "%d without text: %s" % (closed, note)
    if capped:
        note = (note + "; " if note else "") + "%d over the %d-page limit, stored without text" % (capped, PAGES_PER_RUN)
    with conn.cursor() as cur:
        cur.execute(
            """UPDATE ingest_runs
                  SET finished_at = now(), entries=%s, inserted=%s, skipped=%s, errors=%s, note=%s
                WHERE id = %s""",
            (len(entries), inserted, skipped, errors, note, run_id),
        )
    conn.commit()
    return len(entries), inserted, skipped, errors, note


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--limit", type=int, help="only the first N outlets")
    ap.add_argument("--outlet", help="a single outlet slug")
    ap.add_argument("--no-body", action="store_true", help="skip article-text fetches")
    a = ap.parse_args()

    # The outlet list is read on one connection and the summary on another. A
    # single connection held open across the whole run sits idle for minutes,
    # and a hosted database closes it.
    with connect() as conn:
        seed_outlets(conn)
        q = "SELECT id, slug, name, perspective, feed_url, language, text_policy, source_kind FROM outlets WHERE active"
        params = []
        if a.outlet:
            q += " AND slug = %s"
            params.append(a.outlet)
        q += " ORDER BY id"
        if a.limit:
            q += f" LIMIT {int(a.limit)}"
        with conn.cursor() as cur:
            cur.execute(q, params)
            cols = [c.name for c in cur.description]
            outlets = [dict(zip(cols, r)) for r in cur.fetchall()]

    if not outlets:
        sys.exit("no matching outlets")

    print(f"{'outlet':<16}{'perspective':<12}{'feed':>6}{'new':>6}{'dup':>6}{'err':>6}")
    print("-" * 52)
    totals = [0, 0, 0, 0]
    robots = Robots(NET, DELAY)
    started = time.monotonic()

    def collect(o):
        # each outlet on its own connection, committing as it goes; 'summary'
        # outlets block AI crawlers by name, so their article pages are not fetched
        with connect(autocommit=True) as c:
            if o["source_kind"] == "index":
                return ingest_index(c, o, robots)
            body = not a.no_body and o["text_policy"] == "full" and o["language"] in BODY_LANGUAGES
            return ingest_outlet(c, o, robots, with_body=body)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        jobs = {pool.submit(collect, o): o for o in outlets}
        for job in as_completed(jobs):             # printed as each outlet finishes
            o = jobs[job]
            try:
                n, ins, skip, err, note = job.result()
            except Exception as ex:                # one outlet failing must not stop the rest
                # the type only: a database error's text can name the server, and
                # scheduled runs print to a public log
                n, ins, skip, err, note = 0, 0, 0, 1, "failed: %s" % type(ex).__name__
            totals = [t + v for t, v in zip(totals, (n, ins, skip, err))]
            print(f"{o['slug']:<16}{o['perspective'][:11]:<12}{n:>6}{ins:>6}{skip:>6}{err:>6}"
                  + (f"  {note}" if note else ""), flush=True)
    print("-" * 52)
    print("%d outlets in %.0f minutes" % (len(outlets), (time.monotonic() - started) / 60))
    print(f"{'TOTAL':<28}{totals[0]:>6}{totals[1]:>6}{totals[2]:>6}{totals[3]:>6}")

    with connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT * FROM coverage_by_perspective")
        rows = cur.fetchall()
    print(f"\n{'perspective':<12}{'outlets':>8}{'articles':>10}{'w/ body':>9}{'avg blocked':>13}")
    for p, outs, arts, body, avg in rows:
        print(f"{p[:11]:<12}{outs:>8}{arts:>10}{body:>9}{str(avg):>13}")


if __name__ == "__main__":
    main()
