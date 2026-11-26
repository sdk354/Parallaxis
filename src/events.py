"""Load the curated event list and assign articles to events.

    python src/events.py                      # events-draft.csv
    python src/events.py --file events.csv

The list is a CSV in the repo so it can be reviewed and argued with. Each row
carries a regular expression; an article belongs to the event if the expression
matches its headline or feed summary and it was published on or after the day
before the event's start date. The expressions are English, so only
English-language articles are matched; other editions are collected but not
yet assigned to events. Rows whose `your_decision` is "drop" are left
out.

Every run rebuilds the keyword assignments from scratch, so editing a rule or
dropping an event takes effect on the next run. Assignments made any other way
(matched_by other than 'keyword') are left alone.
"""
import argparse
import csv
import re
import sys
from datetime import date, timedelta
from pathlib import Path

from db import connect, ensure_schema

ROOT = Path(__file__).resolve().parent.parent


def read_events(path):
    out = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if (row.get("your_decision") or "").strip().lower() == "drop":
                continue
            try:
                rx = re.compile(row["match_regex"], re.I)
            except re.error as ex:
                sys.exit("bad match_regex for %s: %s" % (row["id"], ex))
            out.append({
                "id": row["id"].strip(), "name": row["name"].strip(),
                "start": date.fromisoformat(row["start_date"]) if row["start_date"].strip() else None,
                "countries": [c.strip() for c in row["countries_iso"].split(",") if c.strip()],
                "lon": float(row["lon"]) if row["lon"].strip() else None,
                "lat": float(row["lat"]) if row["lat"].strip() else None,
                "regex": row["match_regex"], "rx": rx, "note": row.get("note") or None,
            })
    return out


def load(conn, events):
    with conn.cursor() as cur:
        cur.execute("DELETE FROM events WHERE id <> ALL(%s)", ([e["id"] for e in events],))
        for e in events:
            cur.execute(
                """INSERT INTO events (id, name, start_date, countries, lon, lat, match_regex, note)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (id) DO UPDATE SET
                     name = EXCLUDED.name, start_date = EXCLUDED.start_date,
                     countries = EXCLUDED.countries, lon = EXCLUDED.lon, lat = EXCLUDED.lat,
                     match_regex = EXCLUDED.match_regex, note = EXCLUDED.note, updated_at = now()""",
                (e["id"], e["name"], e["start"], e["countries"], e["lon"], e["lat"], e["regex"], e["note"]),
            )
    conn.commit()


def match(conn, events):
    with conn.cursor() as cur:
        cur.execute("""SELECT a.id, coalesce(a.title,'') || ' ' || coalesce(a.summary,''), a.published_at
                         FROM articles a JOIN outlets o ON o.id = a.outlet_id
                        WHERE coalesce(a.language, o.language, 'en') = 'en'""")
        articles = cur.fetchall()
        cur.execute("DELETE FROM article_events WHERE matched_by = 'keyword'")
        counts = {}
        for e in events:
            floor = e["start"] - timedelta(days=1) if e["start"] else None
            hits = [(aid, e["id"]) for aid, text, when in articles
                    if e["rx"].search(text) and (floor is None or when is None or when.date() >= floor)]
            cur.executemany(
                "INSERT INTO article_events (article_id, event_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", hits)
            counts[e["id"]] = len(hits)
    conn.commit()
    return len(articles), counts


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--file", default=str(ROOT / "events-draft.csv"))
    a = ap.parse_args()
    events = read_events(a.file)
    with connect() as conn:
        ensure_schema(conn)
        load(conn, events)
        n, counts = match(conn, events)
    print("%d events loaded, %d articles checked" % (len(events), n))
    for eid, c in sorted(counts.items(), key=lambda kv: -kv[1]):
        print("  %-26s %d" % (eid, c))


if __name__ == "__main__":
    main()
