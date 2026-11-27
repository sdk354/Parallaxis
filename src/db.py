"""Database connection and outlet seeding."""
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from outlets import OUTLETS

load_dotenv()


def connect(autocommit=False):
    # A hosted database is given as one address (DATABASE_URL). Without it, the
    # local Docker database is used, from the separate POSTGRES_* settings.
    #
    # autocommit: for work that waits on the network between statements. A hosted
    # database ends a connection left idle inside a transaction, and the
    # collector can spend minutes between one write and the next.
    url = os.getenv("DATABASE_URL")
    if url:
        # no server-side prepared statements: a pooled address shares connections
        # between clients, and a statement prepared on one is not there on the next
        return psycopg.connect(url, prepare_threshold=None, autocommit=autocommit)
    return psycopg.connect(
        autocommit=autocommit,
        host=os.getenv("POSTGRES_HOST", "localhost"),
        port=os.getenv("POSTGRES_PORT", "5433"),
        dbname=os.getenv("POSTGRES_DB", "parallaxis"),
        user=os.getenv("POSTGRES_USER", "parallaxis"),
        password=os.getenv("POSTGRES_PASSWORD", "parallaxis"),
    )


def ensure_schema(conn):
    """Apply db/schema.sql. Every statement in it is idempotent; the database
    container only runs it on first start, so later additions need this."""
    conn.execute((Path(__file__).resolve().parent.parent / "db" / "schema.sql").read_text())
    conn.commit()


def seed_outlets(conn):
    """Insert or update the curated outlet list. Idempotent. An outlet dropped
    from the list is kept, with its articles, but marked inactive."""
    ensure_schema(conn)
    with conn.cursor() as cur:
        for o in OUTLETS:
            cur.execute(
                """
                INSERT INTO outlets
                    (slug, name, country, perspective, funding, feed_url, language,
                     robots_ai_blocked, text_policy, publisher, source_kind, active)
                VALUES (%(slug)s, %(name)s, %(country)s, %(perspective)s, %(funding)s, %(feed_url)s,
                        %(language)s, %(ai_blocked)s, %(text)s, %(publisher)s, %(kind)s, %(active)s)
                ON CONFLICT (slug) DO UPDATE SET
                    name = EXCLUDED.name, country = EXCLUDED.country,
                    perspective = EXCLUDED.perspective, funding = EXCLUDED.funding,
                    feed_url = EXCLUDED.feed_url, language = EXCLUDED.language,
                    robots_ai_blocked = EXCLUDED.robots_ai_blocked,
                    text_policy = EXCLUDED.text_policy, publisher = EXCLUDED.publisher,
                    source_kind = EXCLUDED.source_kind, active = EXCLUDED.active
                """,
                dict(o, kind=o.get("kind", "feed")),
            )
        cur.execute("UPDATE outlets SET active = false WHERE slug <> ALL(%s)", ([o["slug"] for o in OUTLETS],))
    conn.commit()
    return len(OUTLETS)


if __name__ == "__main__":
    with connect() as conn:
        print(f"seeded {seed_outlets(conn)} outlets")
