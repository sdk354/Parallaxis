#!/usr/bin/env python3
"""Collect a small paired-edition corpus for the council test.

    python3 experiments/council_test/collect.py        # from the repo root

For each publisher that has an English and a native-language edition, take the
newest article on each of three running stories from each edition's feed, fetch
the article page where the outlet's robots.txt allows it, and extract the text.

Output: data/articles.jsonl (git-ignored: article text is held for analysis
only). Every skip is recorded in data/collect-log.txt with the reason.
"""
import json
import os
import sys
import time
import urllib.robotparser
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import feedparser
import requests
import trafilatura
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
DATA = HERE / 'data'
load_dotenv(HERE.parent.parent / '.env')
UA = os.getenv('USER_AGENT', 'ParallaxisBot/0.1')
BOT = 'ParallaxisBot'
DELAY = max(float(os.getenv('CRAWL_DELAY', '2.0')), 2.0)

# publisher -> {language: feed}. Feed addresses are the ones verified in
# evidence/outlet-survey-2026-11-17.csv and outlet-survey-native-2026-11-17.csv.
EDITIONS = {
    'aljazeera': {'en': 'https://www.aljazeera.com/xml/rss/all.xml',
                  'ar': 'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9'},
    'bbc':       {'en': 'https://feeds.bbci.co.uk/news/world/rss.xml',
                  'ar': 'https://feeds.bbci.co.uk/arabic/rss.xml',
                  'ru': 'https://feeds.bbci.co.uk/russian/rss.xml'},
    'rt':        {'en': 'https://www.rt.com/rss/news/', 'ru': 'https://russian.rt.com/rss'},
    'tass':      {'en': 'https://tass.com/rss/v2.xml', 'ru': 'https://tass.ru/rss/v2.xml'},
    'meduza':    {'en': 'https://meduza.io/rss/en/all', 'ru': 'https://meduza.io/rss/all'},
    'haaretz':   {'en': 'https://www.haaretz.com/srv/haaretz-latest-headlines',
                  'he': 'https://www.haaretz.co.il/srv/rss---feedly'},
    'anadolu':   {'en': 'https://www.aa.com.tr/en/rss/default?cat=world',
                  'tr': 'https://www.aa.com.tr/tr/rss/default?cat=dunya'},
}

# story -> {language: substrings that mark a headline or summary as about it}
STORIES = {
    'ukraine': {'en': ['Ukrain', 'Kyiv', 'Zelensky'], 'ru': ['Украин', 'Киев', 'Зеленск'],
                'ar': ['أوكراني', 'كييف'], 'he': ['אוקראינ'], 'tr': ['Ukrayna']},
    'gaza':    {'en': ['Gaza', 'Hamas'], 'ru': ['сектор Газа', 'Газе', 'ХАМАС'],
                'ar': ['غزة', 'حماس'], 'he': ['עזה', 'חמאס'], 'tr': ['Gazze', 'Hamas']},
    'iran':    {'en': ['Iran', 'Tehran'], 'ru': ['Иран', 'Тегеран'],
                'ar': ['إيران', 'طهران'], 'he': ['איראן', 'טהרן'], 'tr': ['İran', 'Tahran']},
}
PER_CELL = 1          # articles per publisher, language and story
MIN_CHARS = 600       # shorter than this is a stub or a failed extraction

_robots = {}


def allowed(url):
    """robots.txt verdict for a generic unlisted bot. A host whose robots.txt
    cannot be read is treated as disallowed: absence is not permission."""
    parts = urlsplit(url)
    host = parts.scheme + '://' + parts.netloc
    if host not in _robots:
        rp = None
        try:
            r = requests.get(host + '/robots.txt', headers={'User-Agent': UA}, timeout=20)
            if r.status_code == 200 and 'html' not in r.headers.get('content-type', ''):
                rp = urllib.robotparser.RobotFileParser()
                rp.parse(r.text.splitlines())
        except requests.RequestException:
            pass
        _robots[host] = rp
        time.sleep(DELAY)
    rp = _robots[host]
    return bool(rp) and rp.can_fetch(BOT, url)


def clean(url):
    """Drop the query string. Al Jazeera and RT put tracking parameters on feed
    links, and their robots.txt disallows exactly those; the bare address is
    the article and is allowed."""
    p = urlsplit(url.strip())
    return urlunsplit((p.scheme, p.netloc, p.path, '', ''))


def main():
    DATA.mkdir(exist_ok=True)
    log = open(DATA / 'collect-log.txt', 'w', encoding='utf-8')
    out = open(DATA / 'articles.jsonl', 'w', encoding='utf-8')

    def note(*a):
        line = ' | '.join(str(x) for x in a)
        print(line)
        log.write(line + '\n')

    kept = 0
    for pub, feeds in EDITIONS.items():
        for lang, feed_url in feeds.items():
            feed = feedparser.parse(feed_url, agent=UA)
            time.sleep(DELAY)
            if not feed.entries:
                note('NO FEED', pub, lang, feed_url)
                continue
            for story, words in STORIES.items():
                got = 0
                for e in feed.entries:
                    if got >= PER_CELL:
                        break
                    head = (e.get('title') or '') + ' ' + (e.get('summary') or '')
                    if not any(w in head for w in words.get(lang, [])):
                        continue
                    url = clean(e.get('link') or '')
                    if not url:
                        continue
                    if not allowed(url):
                        note('ROBOTS DISALLOW', pub, lang, story, url)
                        continue
                    try:
                        r = requests.get(url, headers={'User-Agent': UA}, timeout=30)
                        time.sleep(DELAY)
                        text = trafilatura.extract(r.text, include_comments=False,
                                                   include_tables=False) if r.status_code == 200 else None
                    except requests.RequestException as ex:
                        note('FETCH FAILED', pub, lang, story, url, type(ex).__name__)
                        continue
                    if not text or len(text) < MIN_CHARS:
                        note('NO TEXT', pub, lang, story, url, 'http %s' % r.status_code,
                             '%d chars' % len(text or ''))
                        continue
                    out.write(json.dumps({
                        'id': '%s-%s-%s' % (pub, lang, story), 'publisher': pub, 'language': lang,
                        'story': story, 'url': url, 'title': e.get('title'),
                        'published': e.get('published') or e.get('updated'), 'text': text,
                    }, ensure_ascii=False) + '\n')
                    kept += 1
                    got += 1
                    note('OK', pub, lang, story, '%d chars' % len(text), (e.get('title') or '')[:70])
                if not got:
                    note('NO MATCH', pub, lang, story)
    note('TOTAL', kept)


if __name__ == '__main__':
    sys.exit(main())
