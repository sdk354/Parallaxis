"""robots.txt check for article fetches.

The decision about which outlets to collect is made by hand
(evidence/outlet-survey-*.csv). This is the safety net under it: before an
article page is fetched, the outlet's current robots.txt is read and the
address tested against it, so a rule that changed since the review, or a
path the review missed, is still obeyed.

Python's urllib.robotparser is not used. It ignores the `*` and `$` wildcards
that most news sites rely on (`Disallow: /*?utm_source=`), and it reads
`Disallow: /?` as a ban on everything.

Matching follows RFC 9309: the group naming our bot applies if there is one,
otherwise the `*` group; within it the longest matching rule wins, and Allow
wins a tie.
"""
import re
import threading
from urllib.parse import urlsplit

import requests

BOT = "parallaxisbot"


def _pattern(path):
    """A robots.txt path as a regex: `*` is any run of characters, a trailing
    `$` anchors the end, everything else is literal and matches as a prefix."""
    end = path.endswith("$")
    body = path[:-1] if end else path
    return re.compile("".join(".*" if c == "*" else re.escape(c) for c in body) + ("$" if end else ""))


def parse(text):
    """robots.txt text -> {agent: {"rules": [(allow, path, regex)], "delay": seconds or None}}."""
    groups, agents, in_rules = {}, [], False
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, value = (s.strip() for s in line.split(":", 1))
        key = key.lower()
        if key == "user-agent":
            if in_rules:                       # a new group starts
                agents, in_rules = [], False
            agents.append(value.lower())
            groups.setdefault(value.lower(), {"rules": [], "delay": None})
        elif key in ("allow", "disallow") and agents:
            in_rules = True
            if value:                          # an empty Disallow allows everything
                for a in agents:
                    groups[a]["rules"].append((key == "allow", value, _pattern(value)))
        elif key == "crawl-delay" and agents:
            in_rules = True
            try:
                for a in agents:
                    groups[a]["delay"] = float(value)
            except ValueError:
                pass
    return groups


def _group(groups):
    for name, g in groups.items():
        if name != "*" and name in BOT:
            return g
    return groups.get("*")


def allowed(groups, url):
    g = _group(groups)
    if not g:
        return True                            # the file names other bots only
    p = urlsplit(url)
    target = (p.path or "/") + ("?" + p.query if p.query else "")
    best = None
    for allow, path, rx in g["rules"]:
        if rx.match(target) and (best is None or len(path) > len(best[1])
                                 or (len(path) == len(best[1]) and allow)):
            best = (allow, path)
    return best is None or best[0]


class Robots:
    """Per-host robots.txt, read once per run.

    A host whose robots.txt cannot be read is treated as closed, per
    data-sources-compliance.md §6: absence is not permission. (RFC 9309 would
    let a crawler proceed on a 404; the project's rule is the stricter one.)
    """

    def __init__(self, net, delay=2.0):
        # `net` makes the requests: it carries the user agent and spaces out
        # requests to any one host (see ingest.Net)
        self.net, self.delay, self.hosts = net, delay, {}
        self.lock, self.loading = threading.Lock(), {}

    def _load(self, host):
        groups, why = None, None
        try:
            r = self.net.get(host + "/robots.txt", timeout=20)
            if r.status_code != 200:
                why = "robots.txt http %d" % r.status_code
            elif "<html" in r.text[:500].lower():
                why = "robots.txt is an HTML page"
            else:
                groups = parse(r.text)
        except requests.RequestException as ex:
            why = "robots.txt " + type(ex).__name__
        return groups, why

    def check(self, url):
        """(ok, reason). reason is None when ok."""
        p = urlsplit(url)
        host = p.scheme + "://" + p.netloc
        with self.lock:                              # one lock per host, made on first sight
            mine = self.loading.setdefault(host, threading.Lock())
        with mine:                                   # two threads must not both fetch the same file
            if host not in self.hosts:
                self.hosts[host] = self._load(host)
        groups, why = self.hosts[host]
        if groups is None:
            return False, why
        return (True, None) if allowed(groups, url) else (False, "disallowed by robots.txt")

    def crawl_delay(self, url):
        p = urlsplit(url)
        groups = self.hosts.get(p.scheme + "://" + p.netloc, (None, None))[0]
        g = _group(groups) if groups else None
        return max(self.delay, (g or {}).get("delay") or 0)
