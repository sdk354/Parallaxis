"""Read-only API over the article database, and the front end alongside it.

    uvicorn api:app --app-dir src --port 8010        # from the repo root
    open http://localhost:8010/

Compliance (data-sources-compliance.md §4): the API returns links, metadata
and derived figures only. Article body text and feed summaries are never
selected, so they cannot be re-served by accident; every query below names its
columns.

The measure is attention: an outlet's articles on an event as a share of all it
published in the window. See measure() for why, and RULES for the thresholds.
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles

from db import connect

ROOT = Path(__file__).resolve().parent.parent
app = FastAPI(title="Parallaxis", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)


def rows(sql, params=()):
    with connect() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        cols = [c.name for c in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]


def pid(name):
    """Perspective name -> a stable id for the front end ('Western' -> 'western')."""
    return name.strip().lower().replace(" ", "-")


def since(days):
    return datetime.now(timezone.utc) - timedelta(days=days)


@app.get("/api/outlets")
def outlets():
    """Every outlet, with what has been collected from it."""
    out = rows("""
        SELECT o.slug, o.name, o.country, o.perspective, o.funding, o.language,
               o.robots_ai_blocked, o.active, o.text_policy, o.publisher,
               count(a.id)                             AS articles,
               count(a.id) FILTER (WHERE a.extract_ok) AS with_text,
               max(a.published_at)                     AS newest_article,
               max(a.fetched_at)                       AS last_fetched
          FROM outlets o LEFT JOIN articles a ON a.outlet_id = o.id
         GROUP BY o.id ORDER BY o.perspective, o.name""")
    for o in out:
        o["perspective_id"] = pid(o["perspective"])
    return {"outlets": out}


@app.get("/api/articles")
def articles(outlet: str | None = None, perspective: str | None = None, event: str | None = None,
             q: str | None = Query(None, description="text to find in the headline"),
             days: int | None = Query(None, ge=1, le=3650),
             limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    """Headlines and links, newest first. No article text."""
    where, params = ["true"], []
    if outlet:
        where.append("o.slug = %s"); params.append(outlet)
    if perspective:
        where.append("lower(replace(o.perspective, ' ', '-')) = %s"); params.append(perspective.lower())
    if event:
        where.append("EXISTS (SELECT 1 FROM article_events x WHERE x.article_id = a.id AND x.event_id = %s)")
        params.append(event)
    if q:
        where.append("a.title ILIKE %s"); params.append("%" + q + "%")
    if days:
        where.append("a.published_at >= %s"); params.append(since(days))
    cond = " AND ".join(where)
    total = rows("SELECT count(*) AS n FROM articles a JOIN outlets o ON o.id = a.outlet_id WHERE " + cond, params)[0]["n"]
    out = rows("""SELECT a.id, a.title, a.url, a.published_at, o.slug AS outlet, o.name AS outlet_name,
                         o.perspective, a.extract_ok AS has_text
                    FROM articles a JOIN outlets o ON o.id = a.outlet_id
                   WHERE """ + cond + """
                   ORDER BY a.published_at DESC NULLS LAST, a.id DESC LIMIT %s OFFSET %s""",
               params + [limit, offset])
    for a in out:
        a["perspective_id"] = pid(a["perspective"])
    return {"total": total, "limit": limit, "offset": offset, "articles": out}


# How attention is judged. Provisional: these are stated so they can be argued
# with, not because they are known to be right.
RULES = {
    # an outlet counts in a perspective only if it yielded articles in the window
    "live_outlet_min_articles": 1,
    # a perspective can only be called blind if this many of its outlets are live
    "blindspot_min_live_outlets": 3,
    # ...and the event was carried by outlets in at least this many other perspectives
    "blindspot_min_other_perspectives": 3,
    "blindspot_min_event_articles": 5,
    # two perspectives differ "notably" when one gave the event at least this many
    # times the attention of the other, and the gap is at least this many points
    "notable_ratio": 2.0,
    "notable_min_gap_points": 0.5,
    # ...and no comparison is made at all on fewer articles than this between them
    "compare_min_articles": 4,
}


def measure(days):
    """What each outlet published in the window, in total and per event.

    Attention is an outlet's articles on an event as a share of everything it
    published in the window. Counting outlets that ran "at least one article"
    says little: a wire service that publishes 300 items a month carries nearly
    every event, and two outlets against four turns one outlet into 25 points.
    A perspective's attention is the mean of its live outlets' shares, so each
    outlet has one voice however long its feed is.

    English-language outlets only, for now. Events are matched by English
    keywords, so an Arabic or Russian edition would count as publishing a
    great deal and never covering anything, which would drag its
    perspective's figure toward zero for no real reason.
    """
    start = since(days)
    totals = {r["slug"]: r for r in rows(
        """SELECT o.slug, o.name, o.perspective, count(a.id) AS n
             FROM outlets o LEFT JOIN articles a ON a.outlet_id = o.id AND a.published_at >= %s
            WHERE o.active AND o.language = 'en' GROUP BY o.id ORDER BY o.name""", (start,))}
    hits = {}
    for r in rows("""SELECT x.event_id, o.slug, count(*) AS k
                       FROM article_events x
                       JOIN articles a ON a.id = x.article_id
                       JOIN outlets o  ON o.id = a.outlet_id
                      WHERE o.active AND o.language = 'en' AND a.published_at >= %s
                      GROUP BY x.event_id, o.slug""", (start,)):
        hits.setdefault(r["event_id"], {})[r["slug"]] = r["k"]
    return totals, hits


def perspectives_in(totals):
    out = {}
    for o in totals.values():
        p = out.setdefault(pid(o["perspective"]), {"id": pid(o["perspective"]), "name": o["perspective"], "outlets": []})
        p["outlets"].append({"slug": o["slug"], "name": o["name"], "articles": o["n"],
                             "live": o["n"] >= RULES["live_outlet_min_articles"]})
    for p in out.values():
        p["outlet_count"] = len(p["outlets"])
        p["live_count"] = sum(o["live"] for o in p["outlets"])
    return sorted(out.values(), key=lambda p: p["name"])


def shape(e, persp, totals, hits, detail=False):
    mine = hits.get(e["id"], {})
    groups = {}
    for p in persp:
        outs = [{"slug": o["slug"], "name": o["name"], "articles": mine.get(o["slug"], 0),
                 "of": o["articles"], "live": o["live"],
                 "share": round(100 * mine.get(o["slug"], 0) / o["articles"], 2) if o["articles"] else None}
                for o in p["outlets"]]
        live = [o for o in outs if o["live"]]
        g = {"covering": sum(1 for o in live if o["articles"]), "live": len(live),
             "articles": sum(o["articles"] for o in outs),
             # percent of output, mean across live outlets; None when nothing was collected
             "attention": round(sum(o["share"] for o in live) / len(live), 2) if live else None}
        if detail:
            g["outlets"] = outs
        groups[p["id"]] = g
    e["articles"] = sum(g["articles"] for g in groups.values())
    e["groups"] = groups
    carried = [k for k, g in groups.items() if g["covering"]]
    e["blindspots"] = [
        k for k, g in groups.items()
        if g["covering"] == 0 and g["live"] >= RULES["blindspot_min_live_outlets"]
        and len(carried) >= RULES["blindspot_min_other_perspectives"]
        and e["articles"] >= RULES["blindspot_min_event_articles"]]
    return e


EVENT_COLS = "id, name, start_date, countries, lon, lat, note"


@app.get("/api/events")
def events(days: int = Query(14, ge=1, le=365, description="window, in days back from now")):
    """Curated events with each perspective's attention over the window."""
    totals, hits = measure(days)
    persp = perspectives_in(totals)
    out = [shape(e, persp, totals, hits) for e in rows("SELECT " + EVENT_COLS + " FROM events ORDER BY name")]
    out.sort(key=lambda e: -e["articles"])
    return {"window_days": days, "rules": RULES, "perspectives": persp, "events": out}


@app.get("/api/events/{event_id}")
def event(event_id: str, days: int = Query(14, ge=1, le=365)):
    """One event: attention per outlet, articles per day, and the headlines."""
    found = rows("SELECT " + EVENT_COLS + " FROM events WHERE id = %s", (event_id,))
    if not found:
        raise HTTPException(404, "no such event")
    totals, hits = measure(days)
    persp = perspectives_in(totals)
    e = shape(found[0], persp, totals, hits, detail=True)
    e["window_days"] = days

    # articles per day, per perspective, across the whole window (zeros included)
    first = since(days).date()
    day_list = [first + timedelta(days=i) for i in range(days + 1)]
    series = {p["id"]: [0] * len(day_list) for p in persp}
    for r in rows("""SELECT a.published_at::date AS day, o.perspective, count(*) AS n
                       FROM article_events x
                       JOIN articles a ON a.id = x.article_id
                       JOIN outlets o  ON o.id = a.outlet_id
                      WHERE x.event_id = %s AND o.active AND a.published_at >= %s
                      GROUP BY 1, 2""", (event_id, since(days))):
        i = (r["day"] - first).days
        if 0 <= i < len(day_list):
            series[pid(r["perspective"])][i] = r["n"]
    e["timeline"] = {"days": day_list, "series": series}

    e["headlines"] = rows("""
        SELECT a.title, a.url, a.published_at, o.name AS outlet, o.perspective
          FROM article_events x
          JOIN articles a ON a.id = x.article_id
          JOIN outlets o  ON o.id = a.outlet_id
         WHERE x.event_id = %s AND a.published_at >= %s
         ORDER BY a.published_at DESC NULLS LAST LIMIT 200""", (event_id, since(days)))
    for h in e["headlines"]:
        h["perspective_id"] = pid(h["perspective"])
    return e


@app.get("/api/stats")
def stats():
    """Collection per perspective: the standing figure for Objective 2."""
    by_p = rows("""
        SELECT o.perspective, count(DISTINCT o.id) AS outlets, count(a.id) AS articles,
               count(a.id) FILTER (WHERE a.extract_ok) AS with_text,
               round(avg(o.robots_ai_blocked), 1) AS avg_ai_crawlers_blocked,
               min(a.published_at) AS first_article, max(a.published_at) AS newest_article
          FROM outlets o LEFT JOIN articles a ON a.outlet_id = o.id
         WHERE o.active GROUP BY o.perspective ORDER BY articles DESC""")
    daily = rows("""SELECT fetched_at::date AS day, count(*) AS articles
                      FROM articles GROUP BY 1 ORDER BY 1 DESC LIMIT 60""")
    last = rows("SELECT max(finished_at) AS at FROM ingest_runs")[0]["at"]
    return {"last_ingest": last, "by_perspective": by_p, "collected_per_day": daily}


# The front end, on the same origin as the API. Mounted last so /api wins.
app.mount("/", StaticFiles(directory=ROOT / "prototype", html=True), name="app")
