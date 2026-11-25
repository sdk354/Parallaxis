/* Decides where the events come from, then starts the app.

   Opened as a file, the prototype runs on the fixtures in data.js, as it always
   has. Served by the API (src/api.py), it asks for the curated events and their
   measured coverage and hands those to the app in the same shape, so app.js
   does not need to know which it got. If the API has no events, or cannot be
   reached, it falls back to the fixtures.                                     */

(function () {
  'use strict';

  var DAYS = 30;                                    // coverage window
  var ORDER = ['western', 'russian', 'chinese', 'indian', 'arabic'];   // others follow

  function start() {
    var s = document.createElement('script');
    s.src = 'js/app.js';
    document.body.appendChild(s);
  }

  if (!/^https?:$/.test(location.protocol)) return start();

  function json(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    });
  }

  var names = {};
  window.PX_GEO.countries.features.forEach(function (f) { names[f.properties.iso] = f.properties.n; });

  function coords(lat, lon) {
    return Math.abs(lat).toFixed(1) + '°' + (lat < 0 ? 'S' : 'N') + ' ' +
           Math.abs(lon).toFixed(1) + '°' + (lon < 0 ? 'W' : 'E');
  }

  Promise.all([json('/api/events?days=' + DAYS), json('/api/stats'), json('/api/outlets')]).then(function (res) {
    var data = res[0], stats = res[1], outlets = res[2].outlets;
    var events = data.events.filter(function (e) { return e.lon != null && e.lat != null; });
    if (!events.length) { window.PX_SAMPLE = true; return start(); }

    var rank = function (p) { var i = ORDER.indexOf(p.id); return i === -1 ? ORDER.length : i; };
    var persp = data.perspectives.slice().sort(function (a, b) { return rank(a) - rank(b); });
    var liveTotal = persp.reduce(function (n, p) { return n + p.live_count; }, 0);

    window.PX_PERSPECTIVES = persp.map(function (p) {
      return { id: p.id, name: p.name, live: p.live_count, count: p.outlet_count,
               outlets: p.outlets.map(function (o) { return o.name + (o.live ? '' : ' (not collecting)'); }).join(', ') };
    });

    // Attention runs from a fraction of a percent to about a fifth of an outlet's
    // output. A square-root scale against the largest value seen keeps a small
    // event's marker readable beside a war's.
    var maxAtt = 0, maxArticles = 0;
    events.forEach(function (e) {
      maxArticles = Math.max(maxArticles, e.articles);
      for (var k in e.groups) maxAtt = Math.max(maxAtt, e.groups[k].attention || 0);
    });

    window.PX_EVENTS = events.map(function (e) {
      var covering = 0, att = {}, level = {};
      for (var k in e.groups) {
        covering += e.groups[k].covering;
        att[k] = e.groups[k].attention;             // percent of output, or null
        level[k] = maxAtt ? Math.sqrt((att[k] || 0) / maxAtt) : 0;
      }
      var where = e.countries.map(function (c) { return names[c] || c; });
      return {
        id: e.id, name: e.name, iso: e.countries, lon: e.lon, lat: e.lat,
        where: where.length ? where.slice(0, 4).join(' · ') : 'Multilateral',
        coords: coords(e.lat, e.lon),
        sev: null,                                  // no severity model yet
        cov: level,                                 // 0-1, what the marker draws
        att: att, groups: e.groups, blind: e.blindspots,
        volume: maxArticles ? Math.sqrt(e.articles / maxArticles) : 0,
        total: e.articles,
        summary: e.articles + ' matching ' + (e.articles === 1 ? 'article' : 'articles') + ' from ' +
                 covering + ' of ' + liveTotal + ' collecting outlets in the last ' + DAYS + ' days.',
        frame: null,                                // no framing analysis yet
        articles: null, detail: null                // fetched when the event is opened
      };
    });

    window.PX_LIVE = {
      days: DAYS,
      rules: data.rules,
      maxAtt: maxAtt,
      outlets: outlets,
      lastIngest: stats.last_ingest,
      headlines: function (ev, done) {
        json('/api/events/' + encodeURIComponent(ev.id) + '?days=' + DAYS).then(function (d) {
          ev.detail = { groups: d.groups, timeline: d.timeline };
          ev.articles = d.headlines.slice(0, 40).map(function (h) {
            return { h: h.title, o: h.outlet, p: h.perspective_id, url: h.url,
                     d: (h.published_at || '').slice(0, 10) };
          });
        }).catch(function () { ev.articles = []; }).then(done);
      }
    };
    start();
  }).catch(function () {
    // Served by the API but it could not answer (the database is down, say).
    // The fixtures still load, and the app says plainly that they are not real.
    window.PX_SAMPLE = true;
    start();
  });
})();
