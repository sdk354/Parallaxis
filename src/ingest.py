"""Phase 1 ingestion: RSS feed -> article row.

Compliance (data-sources-compliance.md §4-§6):
  - RSS only. Feeds are published for automated consumption.
  - Named, contactable User-Agent on every request, feeds and articles alike.
  - CRAWL_DELAY seconds between requests to the same host, or the outlet's own
    Crawl-delay where that is longer.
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
import time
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


def fetch_page(url):
    """The page's HTML, or None. Failure is normal: paywalls, timeouts."""
    try:
        r = requests.get(url, headers={"User-Agent": UA}, timeout=30)
        if r.status_code != 200:
            return None
        if r.encoding and r.encoding.lower() == "iso-8859-1":    # the header gave no charset
            r.encoding = r.apparent_encoding
        return r.text
    except requests.RequestException:
        return None


def fetch_body(url):
    """Return (text, ok). Failure is normal: paywalls, JS pages, timeouts."""
    html = fetch_page(url)
    text = trafilatura.extract(html, include_comments=False, include_tables=False) if html else None
    return (text, True) if text else (None, False)


INDEX_MAX_NEW = 60       # article pages fetched from one index page in one run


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
    html = fetch_page(index_url) if permitted else None
    time.sleep(robots.crawl_delay(index_url))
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
        if inserted >= INDEX_MAX_NEW:
            note = "stopped at %d new articles; the rest wait for the next run" % INDEX_MAX_NEW
            break
        permitted, why = robots.check(url)
        if not permitted:
            errors += 1
            note = note or why
            continue
        page = fetch_page(url)
        time.sleep(robots.crawl_delay(url))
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

    feed = feedparser.parse(feed_url, agent=UA)
    entries = feed.entries or []
    inserted = skipped = errors = closed = 0
    note = None
    if getattr(feed, "bozo", 0) and not entries:
        note = str(getattr(feed, "bozo_exception", "feed parse failed"))[:200]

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
        if with_body:
            permitted, why = robots.check(url)
            if permitted:
                body, ok = fetch_body(url)
                time.sleep(robots.crawl_delay(url))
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
        robots = Robots(UA, DELAY)
        for o in outlets:
            # 'summary' outlets block AI crawlers by name: their article pages are not fetched
            fetch = not a.no_body and o["text_policy"] == "full"
            if o["source_kind"] == "index":
                n, ins, skip, err, note = ingest_index(conn, o, robots)
            else:
                n, ins, skip, err, note = ingest_outlet(conn, o, robots, with_body=fetch)
            totals = [t + v for t, v in zip(totals, (n, ins, skip, err))]
            print(f"{o['slug']:<16}{o['perspective'][:11]:<12}{n:>6}{ins:>6}{skip:>6}{err:>6}"
                  + (f"  {note}" if note else ""))
        print("-" * 52)
        print(f"{'TOTAL':<28}{totals[0]:>6}{totals[1]:>6}{totals[2]:>6}{totals[3]:>6}")

        with conn.cursor() as cur:
            cur.execute("SELECT * FROM coverage_by_perspective")
            rows = cur.fetchall()
        print(f"\n{'perspective':<12}{'outlets':>8}{'articles':>10}{'w/ body':>9}{'avg blocked':>13}")
        for p, outs, arts, body, avg in rows:
            print(f"{p:<12}{outs:>8}{arts:>10}{body:>9}{str(avg):>13}")


if __name__ == "__main__":
    main()
