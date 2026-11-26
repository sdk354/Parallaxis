"""Relevance filter: is an article about geopolitics at all?

Stage 1, here: keyword rules that settle the obvious cases either way and
leave the rest undecided. Stage 2 (embeddings, not built yet) decides those.

The term lists are PROVISIONAL. The written definition of "geopolitical" is
the codebook, which is not yet written; these lists are a first approximation
to be replaced by terms derived from it. They are checked against
evidence/relevance-sample.csv, a sample of headlines labelled by hand.

    python src/relevance.py --sample      # run stage 1 over the labelled sample
"""
import argparse
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Relations between states, armed conflict, and the instruments of both.
IN_TERMS = r"""
war|warfare|ceasefire|truce|armistice|invasion|invade[sd]?|occupation|annex\w*|offensive|counteroffensive
|air ?strikes?|missiles?|drones? (?:attack|strike|barrage)|shelling|bombardment|troops|military|army|navy|air force
|militar\w+|militia|rebels?|insurgen\w+|junta|coup|paramilitar\w+|armed (?:group|forces)|frontline|front line
|sanctions?|embargo|tariffs?|trade war|export controls?|blockade
|diplomat\w*|ambassador|embassy|envoy|foreign minist\w+|secretary of state|summit|peace talks?|negotiat\w+|treaty|accord
|nato|united nations|\bun\b|security council|\beu\b|european union|g20|g7|brics|asean|african union|iaea|opec
|nuclear (?:weapon|programme|program|deal|talks|test|arsenal)|ballistic|icbm|uranium enrichment
|refugees?|asylum seekers?|displaced|genocide|war crimes?|ethnic cleansing|humanitarian (?:aid|crisis|corridor)
|sovereignty|territorial|border (?:clash|dispute|closure|crossing)|disputed|separatis\w+|independence referendum
|espionage|spy(?:ing)?|spies|intelligence (?:agency|service)|cyber ?attack|election interference|disinformation
|terroris\w+|hostages?|kremlin|white house|pentagon|state department|hamas|hezbollah|houthis?|taliban|islamic state|isis
"""

# Subjects that fill general news feeds and are not geopolitics.
OUT_TERMS = r"""
premier league|champions league|world cup|olympics?|grand prix|formula 1|\bf1\b|cricket|football|soccer|tennis|golf
|rugby|basketball|\bnba\b|\bnfl\b|wimbledon|league of legends|esports|figure skating|marathon|transfer window
|box office|celebrit\w+|hollywood|bollywood|album|grammy|oscars?|netflix|film review|tv series|fashion week|royal family
|recipe|horoscope|weather forecast|heatwave|lifestyle|wellness|dating|pets?|travel tips
|astronom\w+|white dwarf|dinosaur|archaeolog\w+|fossil|space station|spacewalk|asteroid
|murder trial|stabbing|found dead|car crash|train (?:crash|collision|derail\w*)|plane crash|house fire|missing (?:girl|boy|child|woman|man)
|stock market|share price|quarterly (?:results|earnings)|ipo|smartphone|iphone|video game
"""


# The lists are written with one group per line for reading; line breaks are layout only.
def _build(terms):
    parts = [t.strip() for line in terms.strip().splitlines() for t in line.strip().strip("|").split("|") if t.strip()]
    return re.compile(r"\b(?:" + "|".join(parts) + r")\b", re.I)


IN_RX, OUT_RX = _build(IN_TERMS), _build(OUT_TERMS)


def keywords(text):
    """('in' | 'out' | None, [matched terms]). None means the keywords cannot
    say: neither list matched, or both did."""
    hit_in = sorted({m.group(0).lower() for m in IN_RX.finditer(text or "")})
    hit_out = sorted({m.group(0).lower() for m in OUT_RX.finditer(text or "")})
    if hit_in and not hit_out:
        return "in", hit_in
    if hit_out and not hit_in:
        return "out", hit_out
    return None, hit_in + hit_out


def run_sample():
    path = ROOT / "evidence" / "relevance-sample.csv"
    rows = list(csv.DictReader(open(path, encoding="utf-8-sig")))   # Excel keeps a byte-order mark
    verdicts = [(r, *keywords(r["headline"])) for r in rows]
    n = len(rows)
    count = {k: sum(1 for _, v, _ in verdicts if v == k) for k in ("in", "out", None)}
    print("%d headlines: keywords say in %d, out %d, undecided %d (%.0f%%)" % (
        n, count["in"], count["out"], count[None], 100 * count[None] / n))
    labelled = [(r, v) for r, v, _ in verdicts if r["label"].strip().lower() in ("in", "out")]
    if not labelled:
        print("No labels yet in %s; nothing to measure against." % path.name)
        return verdicts
    decided = [(r, v) for r, v in labelled if v]
    right = sum(1 for r, v in decided if v == r["label"].strip().lower())
    print("%d labelled; keywords decided %d of them and were right on %d (%.0f%%)" % (
        len(labelled), len(decided), right, 100 * right / max(len(decided), 1)))
    for r, v in decided:
        if v != r["label"].strip().lower():
            print("  wrong: said %s, labelled %s: %s" % (v, r["label"], r["headline"][:90]))
    return verdicts


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sample", action="store_true", help="run stage 1 over the labelled sample")
    a = ap.parse_args()
    if a.sample:
        v = run_sample()
    else:
        ap.print_help()
