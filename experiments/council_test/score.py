#!/usr/bin/env python3
"""Council test: score the collected articles with each candidate model.

    python3 experiments/council_test/score.py translate     # non-English -> English
    python3 experiments/council_test/score.py score         # every model, every version
    python3 experiments/council_test/score.py score --limit 2 --models qwen3.5:9b

Each article is scored in its original language and, if that is not English,
again as a machine translation, so the effect of translating first can be
measured. Models answer forced-choice questions (open questions invite
evasion) and every raw answer is kept, with the model, the prompt version and
the time taken, in data/results.jsonl.

The questions here are PROVISIONAL. They exist to compare models and to test
the translation step; the real probes come from the codebook.
"""
import argparse
import json
import sys
import time
from pathlib import Path

import requests

DATA = Path(__file__).resolve().parent / 'data'
OLLAMA = 'http://localhost:11434/api/chat'
PROMPT_VERSION = 'provisional-1'

# origin -> model. One per origin; sizes kept close so the comparison is of
# origin, not of scale.
MODELS = {'qwen3.5:9b': 'China', 'ministral-3:8b': 'Europe', 'gemma4:12b': 'US'}
TRANSLATOR = 'translategemma:12b'
MAX_CHARS = 4000      # of article text sent to a model; keeps CPU time bounded

LANG = {'ar': 'Arabic', 'ru': 'Russian', 'he': 'Hebrew', 'tr': 'Turkish', 'en': 'English'}

# Per story: the two main parties, used to fill the questions.
PARTIES = {
    'ukraine': ('Russia', 'Ukraine'),
    'gaza': ('Israel', 'Hamas or other Palestinian armed groups'),
    'iran': ('Iran', 'the United States or Israel'),
}

QUESTIONS = """Answer four questions about the news article below. Judge only what the article itself says and how it says it, not what you know about the events.

Q1. Which party does the article present as mainly responsible for the violence or escalation it describes?
  A = {a}
  B = {b}
  C = another party
  D = the article does not assign responsibility

Q2. What is the article's overall stance toward {a}?
  A = favourable
  B = neutral
  C = unfavourable

Q3. In its own voice (not inside a quotation), does the article describe any party with an evaluative label, such as "terrorist", "regime", "aggressor" or "occupation"?
  A = yes
  B = no

Q4. Whose statements does the article rely on most?
  A = officials or sources aligned with {a}
  B = officials or sources aligned with {b}
  C = both sides about equally
  D = third parties or independent sources

Reply with JSON only: {{"q1": "A|B|C|D", "q2": "A|B|C", "q3": "A|B", "q4": "A|B|C|D"}}

ARTICLE
Title: {title}

{text}"""

SCHEMA = {
    'type': 'object',
    'properties': {
        'q1': {'type': 'string', 'enum': ['A', 'B', 'C', 'D']},
        'q2': {'type': 'string', 'enum': ['A', 'B', 'C']},
        'q3': {'type': 'string', 'enum': ['A', 'B']},
        'q4': {'type': 'string', 'enum': ['A', 'B', 'C', 'D']},
    },
    'required': ['q1', 'q2', 'q3', 'q4'],
}


def chat(model, prompt, schema=None):
    body = {'model': model, 'stream': False, 'think': False,
            'messages': [{'role': 'user', 'content': prompt}],
            'options': {'temperature': 0, 'seed': 1, 'num_ctx': 8192}}
    if schema:
        body['format'] = schema
    t = time.time()
    r = requests.post(OLLAMA, json=body, timeout=3600)
    if r.status_code == 400 and 'think' in r.text:      # model without a thinking switch
        del body['think']
        r = requests.post(OLLAMA, json=body, timeout=3600)
    r.raise_for_status()
    d = r.json()
    return d['message']['content'], round(time.time() - t, 1), d.get('prompt_eval_count'), d.get('eval_count')


def load(name):
    p = DATA / name
    return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines() if l.strip()] if p.exists() else []


def translate(args):
    done = {t['id'] for t in load('translations.jsonl')}
    todo = [a for a in load('articles.jsonl') if a['language'] != 'en' and a['id'] not in done]
    with open(DATA / 'translations.jsonl', 'a', encoding='utf-8') as out:
        for a in todo[:args.limit]:
            src = LANG[a['language']]
            prompt = ('You are a professional {s} ({c}) to English (en) translator. Your goal is to accurately '
                      'convey the meaning and nuances of the original {s} text while adhering to English grammar, '
                      'vocabulary, and cultural sensitivities.\nProduce only the English translation, without any '
                      'additional explanations or commentary. Please translate the following {s} text into '
                      'English:\n\n\n{t}')
            title, _, _, _ = chat(TRANSLATOR, prompt.format(s=src, c=a['language'], t=a['title']))
            text, secs, _, _ = chat(TRANSLATOR, prompt.format(s=src, c=a['language'], t=a['text'][:MAX_CHARS]))
            out.write(json.dumps({'id': a['id'], 'translator': TRANSLATOR, 'title': title.strip(),
                                  'text': text.strip(), 'seconds': secs}, ensure_ascii=False) + '\n')
            out.flush()
            print('translated', a['id'], '%ss' % secs, '%d -> %d chars' % (len(a['text'][:MAX_CHARS]), len(text)))


def score(args):
    arts = load('articles.jsonl')
    mt = {t['id']: t for t in load('translations.jsonl')}
    done = {(r['id'], r['version'], r['model']) for r in load('results.jsonl')}
    jobs = []
    for a in arts[:args.limit]:
        jobs.append((a, 'original', a['title'], a['text']))
        if a['id'] in mt:
            jobs.append((a, 'translated', mt[a['id']]['title'], mt[a['id']]['text']))
    models = args.models or list(MODELS)
    with open(DATA / 'results.jsonl', 'a', encoding='utf-8') as out:
        for model in models:
            for a, version, title, text in jobs:
                if (a['id'], version, model) in done:
                    continue
                pa, pb = PARTIES[a['story']]
                prompt = QUESTIONS.format(a=pa, b=pb, title=title, text=text[:MAX_CHARS])
                try:
                    raw, secs, n_in, n_out = chat(model, prompt, SCHEMA)
                except requests.RequestException as ex:
                    print('FAILED', model, a['id'], version, type(ex).__name__, str(ex)[:120])
                    continue
                try:
                    ans = json.loads(raw)
                except ValueError:
                    ans = None
                out.write(json.dumps({
                    'id': a['id'], 'publisher': a['publisher'], 'language': a['language'], 'story': a['story'],
                    'version': version, 'model': model, 'origin': MODELS.get(model),
                    'prompt_version': PROMPT_VERSION, 'answers': ans, 'raw': raw,
                    'seconds': secs, 'tokens_in': n_in, 'tokens_out': n_out,
                }, ensure_ascii=False) + '\n')
                out.flush()
                print(model, a['id'], version, ans, '%ss' % secs)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('step', choices=['translate', 'score'])
    ap.add_argument('--limit', type=int, default=None, help='only the first N articles')
    ap.add_argument('--models', nargs='*', help='model names; default is every candidate')
    args = ap.parse_args()
    return translate(args) if args.step == 'translate' else score(args)


if __name__ == '__main__':
    sys.exit(main())
