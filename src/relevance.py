"""Relevance filter: is an article about geopolitics at all?

Stage 1: keyword rules that settle the obvious cases either way and leave the
rest undecided.

Stage 2: the headline is turned into an embedding (bge-m3, run locally through
Ollama) and a logistic regression trained on the hand-labelled sample gives the
probability that it is in scope. Headline only, because 22 outlets are stored
without body text and every outlet has to be judged on the same input.

The term lists are PROVISIONAL. The written definition of "geopolitical" is
the codebook, which is not yet written; these lists are a first approximation
to be replaced by terms derived from it. They are checked against
evidence/relevance-sample.csv, a sample of headlines labelled by hand.

Stage 2 is measured here and not yet applied to the collection. Its figures
are provisional for the same reason: 300 labels by one person, in English only,
so nothing below says how it does on Arabic or Russian headlines.

    python src/relevance.py --sample      # run stage 1 over the labelled sample
    python src/relevance.py --stage2      # cross-validate stage 2 on the sample

--stage2 needs Ollama running with bge-m3 pulled, plus numpy and scikit-learn.
Those two are not in requirements.txt on purpose: the hosted collection run
installs that file and has no use for them.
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


# ---- stage 2 ---------------------------------------------------------------

EMBED_MODEL = "bge-m3"
EMBED_URL = "http://127.0.0.1:11434/api/embed"
CACHE = ROOT / "data" / "relevance" / "embeddings.npz"     # data/ is git-ignored


def embed(texts, batch=32):
    """Texts -> unit vectors, one row each. Vectors are kept in a local file
    keyed by the text, so a headline is only ever embedded once. They are not
    stored in the database: at 1024 numbers a headline they would outgrow it."""
    import hashlib
    import numpy as np
    import requests
    key = lambda t: hashlib.sha1((EMBED_MODEL + "\n" + t).encode("utf-8")).hexdigest()
    have = {}
    if CACHE.exists():
        z = np.load(CACHE)
        have = dict(zip(z["keys"].tolist(), z["vecs"]))
    todo = [t for t in dict.fromkeys(texts) if key(t) not in have]
    for i in range(0, len(todo), batch):
        part = todo[i:i + batch]
        r = requests.post(EMBED_URL, json={"model": EMBED_MODEL, "input": part}, timeout=600)
        r.raise_for_status()
        for t, v in zip(part, r.json()["embeddings"]):
            have[key(t)] = np.asarray(v, dtype="float32")
    if todo:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(CACHE, keys=np.array(list(have)), vecs=np.stack(list(have.values())))
    return np.stack([have[key(t)] for t in texts])


def _prf(truth, said):
    """Precision and recall for 'in', and overall accuracy."""
    tp = sum(1 for t, s in zip(truth, said) if t and s)
    fp = sum(1 for t, s in zip(truth, said) if not t and s)
    fn = sum(1 for t, s in zip(truth, said) if t and not s)
    right = sum(1 for t, s in zip(truth, said) if t == s)
    return tp / max(tp + fp, 1), tp / max(tp + fn, 1), right / len(truth), fn


def run_stage2(repeats=10, folds=5):
    """Cross-validated: every headline is scored by a model that never saw it.
    Repeated over several splits because 300 rows make one split noisy."""
    import numpy as np
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import RepeatedStratifiedKFold

    path = ROOT / "evidence" / "relevance-sample.csv"
    rows = [r for r in csv.DictReader(open(path, encoding="utf-8-sig"))
            if r["label"].strip().lower() in ("in", "out")]
    heads = [r["headline"] for r in rows]
    y = np.array([r["label"].strip().lower() == "in" for r in rows])
    X = embed(heads)
    print("%d labelled headlines (%d in, %d out), %d-dimension vectors from %s" % (
        len(rows), y.sum(), (~y).sum(), X.shape[1], EMBED_MODEL))

    prob = np.zeros(len(rows))
    split = RepeatedStratifiedKFold(n_splits=folds, n_repeats=repeats, random_state=0)
    for train, test in split.split(X, y):
        model = LogisticRegression(C=1.0, max_iter=1000, class_weight="balanced").fit(X[train], y[train])
        prob[test] += model.predict_proba(X[test])[:, 1] / repeats

    kw = [keywords(h)[0] for h in heads]
    line = "  %-46s precision %3.0f%%  recall %3.0f%%  accuracy %3.0f%%  relevant lost %d"

    def show(name, said):
        p, r, a, lost = _prf(y, said)
        print(line % (name, 100 * p, 100 * r, 100 * a, lost))

    print("\nJudged on 'in' (%d-fold, %d repeats, scores averaged):" % (folds, repeats))
    show("baseline: call everything in", [True] * len(rows))
    for t in (0.5, 0.4, 0.3, 0.2):
        show("stage 2 alone, in if score >= %.1f" % t, prob >= t)
    t = 0.5
    show("keywords first, stage 2 on the undecided", [k == "in" if k else p >= t for k, p in zip(kw, prob)])
    show("only OUT keywords first, stage 2 on the rest", [False if k == "out" else p >= t for k, p in zip(kw, prob)])

    said = prob >= 0.5
    for want, title in ((True, "relevant but scored out"), (False, "not relevant but scored in")):
        miss = sorted((abs(p - 0.5), p, r) for p, r, s, t in zip(prob, rows, said, y) if t == want and s != t)
        print("\n%d %s; the most confident mistakes:" % (len(miss), title))
        for _, p, r in miss[::-1][:8]:
            print("  %.2f  %s%s" % (p, r["headline"][:88], "  [noted unsure]" if r["unsure_note"].strip() else ""))
    unsure = np.array([bool(r["unsure_note"].strip()) for r in rows])
    wrong = said != y
    print("\nHeadlines noted as unsure: %d, wrong on %.0f%%. The rest: %d, wrong on %.0f%%." % (
        unsure.sum(), 100 * wrong[unsure].mean(), (~unsure).sum(), 100 * wrong[~unsure].mean()))
    return prob


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sample", action="store_true", help="run stage 1 over the labelled sample")
    ap.add_argument("--stage2", action="store_true", help="cross-validate stage 2 on the labelled sample")
    a = ap.parse_args()
    if a.sample:
        v = run_sample()
    elif a.stage2:
        run_stage2()
    else:
        ap.print_help()
