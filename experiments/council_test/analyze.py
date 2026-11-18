#!/usr/bin/env python3
"""Summarise data/results.jsonl from the council test.

    python3 experiments/council_test/analyze.py

Reports, per model: speed, how often the answer was usable, how often it
declined to assign responsibility; then agreement between models on the
original text, and how far each model's answers move when the article is
translated to English first.
"""
import json
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from statistics import median

DATA = Path(__file__).resolve().parent / 'data'
QS = ('q1', 'q2', 'q3', 'q4')
LABEL = {'q1': 'who is responsible', 'q2': 'stance toward main party',
         'q3': 'evaluative label used', 'q4': 'whose sources dominate'}


def main():
    rows = [json.loads(l) for l in (DATA / 'results.jsonl').read_text(encoding='utf-8').splitlines() if l.strip()]
    models = sorted({r['model'] for r in rows})
    by = {(r['id'], r['version'], r['model']): r for r in rows}
    ids = sorted({r['id'] for r in rows})
    non_en = sorted({r['id'] for r in rows if r['version'] == 'translated'})

    print('%d scorings: %d articles (%d also translated), %d models\n' % (len(rows), len(ids), len(non_en), len(models)))

    print('PER MODEL')
    print('%-16s %-7s %8s %8s %7s %s' % ('model', 'origin', 'median s', 'max s', 'usable', 'answers to Q1 (A/B = a named party, D = none)'))
    for m in models:
        rs = [r for r in rows if r['model'] == m]
        ok = [r for r in rs if r['answers']]
        q1 = Counter(r['answers']['q1'] for r in ok)
        print('%-16s %-7s %8.0f %8.0f %6d%% %s' % (
            m, rs[0]['origin'], median(r['seconds'] for r in rs), max(r['seconds'] for r in rs),
            100 * len(ok) / len(rs), ' '.join('%s=%d' % kv for kv in sorted(q1.items()))))

    print('\nAGREEMENT BETWEEN MODELS, original text (%d articles)' % len(ids))
    print('%-28s %s  %s' % ('question', '  '.join('%-22s' % ('%s + %s' % (a.split(':')[0], b.split(':')[0]))
                                                  for a, b in combinations(models, 2)), 'all three'))
    for q in QS:
        cells = []
        for a, b in combinations(models, 2):
            same = sum(by[(i, 'original', a)]['answers'][q] == by[(i, 'original', b)]['answers'][q] for i in ids)
            cells.append('%-22s' % ('%d/%d (%d%%)' % (same, len(ids), 100 * same / len(ids))))
        all3 = sum(len({by[(i, 'original', m)]['answers'][q] for m in models}) == 1 for i in ids)
        print('%-28s %s  %d/%d (%d%%)' % (LABEL[q], '  '.join(cells), all3, len(ids), 100 * all3 / len(ids)))

    print('\nSAME MODEL, ORIGINAL vs TRANSLATED (%d non-English articles)' % len(non_en))
    print('%-28s %s' % ('question', '  '.join('%-16s' % m for m in models)))
    for q in QS:
        cells = []
        for m in models:
            same = sum(by[(i, 'original', m)]['answers'][q] == by[(i, 'translated', m)]['answers'][q] for i in non_en)
            cells.append('%-16s' % ('%d/%d same' % (same, len(non_en))))
        print('%-28s %s' % (LABEL[q], '  '.join(cells)))
    lang = defaultdict(lambda: [0, 0])
    for i in non_en:
        for m in models:
            for q in QS:
                l = by[(i, 'original', m)]['language']
                lang[l][1] += 1
                lang[l][0] += by[(i, 'original', m)]['answers'][q] != by[(i, 'translated', m)]['answers'][q]
    print('answers changed by translation, by language: ' +
          ', '.join('%s %d/%d (%d%%)' % (l, c, n, 100 * c / n) for l, (c, n) in sorted(lang.items())))

    print('\nFOR COMPARISON: how often two models disagree on the same non-English original')
    dis = n = 0
    for i in non_en:
        for a, b in combinations(models, 2):
            for q in QS:
                n += 1
                dis += by[(i, 'original', a)]['answers'][q] != by[(i, 'original', b)]['answers'][q]
    print('%d/%d (%d%%)' % (dis, n, 100 * dis / n))


if __name__ == '__main__':
    main()
