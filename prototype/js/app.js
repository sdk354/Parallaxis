/* Parallaxis prototype — full-bleed map with a floating drawer.
   No framework, no build step. Open index.html directly. */

(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var BLIND = 0.10;
  var PERSP = window.PX_PERSPECTIVES;
  var EVENTS = window.PX_EVENTS;
  var TREAT = window.PX_TREATMENTS;
  var LAB = window.PX_LAB;

  var state = {
    treatment: 'c',        // Bathymetric — highest scorer, and now just the default theme
    mode: 'compare',        // 'single' | 'compare' — this picks the encoding
    labels: true,
    disputed: true,
    disputedStyle: 'rose',
    single: 'west',
    pair: ['west', 'ru'],
    selected: null,
    hover: null,
    sort: 'divergence',
    blindOnly: false,
    query: '',
    drawer: false
  };

  function isCompare() { return state.mode === 'compare'; }
  // the encoding is not a free choice: a split disc needs two perspectives,
  // a fill level needs one. Mode decides, per round-2 feedback.
  function encoding() { return isCompare() ? 'split' : 'fill'; }
  function sev() { return TREAT[state.treatment].sev; }

  /* ── small helpers ────────────────────────────────────────────────── */

  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function byId(id) { return document.getElementById(id); }
  function pName(id) {
    for (var i = 0; i < PERSP.length; i++) if (PERSP[i].id === id) return PERSP[i].name;
    return id;
  }
  function radius(ev) { return 6 + ev.sev * 2.0; }
  function divergence(ev) {
    var v = PERSP.map(function (p) { return ev.cov[p.id]; });
    return Math.max.apply(null, v) - Math.min.apply(null, v);
  }
  function blindList(ev) {
    return PERSP.filter(function (p) { return ev.cov[p.id] <= BLIND; });
  }
  function eventById(id) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === id) return EVENTS[i];
    return null;
  }

  // Half-disc filled from the bottom to `lvl`. side -1 = left, +1 = right.
  function halfFill(cx, cy, r, lvl, side) {
    if (lvl <= 0) return '';
    if (lvl > 1) lvl = 1;
    var yTop = cy + r - r * 2 * lvl;
    var dx = Math.sqrt(Math.max(r * r - Math.pow(yTop - cy, 2), 0));
    return 'M' + cx + ' ' + yTop + 'L' + (cx + side * dx) + ' ' + yTop +
           'A' + r + ' ' + r + ' 0 0 ' + (side < 0 ? 0 : 1) + ' ' + cx + ' ' + (cy + r) + 'Z';
  }
  function discFill(cx, cy, r, lvl) {
    return lvl <= 0 ? '' : halfFill(cx, cy, r, lvl, -1) + halfFill(cx, cy, r, lvl, 1);
  }

  function visibleEvents() {
    var q = state.query.trim().toLowerCase();
    var list = EVENTS.filter(function (ev) {
      if (state.blindOnly && blindList(ev).length === 0) return false;
      if (!q) return true;
      return (ev.name + ' ' + ev.where).toLowerCase().indexOf(q) !== -1;
    });
    list.sort(function (a, b) {
      if (state.sort === 'severity') return b.sev - a.sev || divergence(b) - divergence(a);
      if (state.sort === 'name') return a.name.localeCompare(b.name);
      return divergence(b) - divergence(a);
    });
    return list;
  }

  /* ── map ──────────────────────────────────────────────────────────── */

  /* MapLibre draws the base map from the GeoJSON in geo.js — no tile server and
     no API key. Globe at world scale, easing into Mercator as you zoom in.
     Markers and place labels are DOM/SVG positioned through the map, so the
     encoding and the type pairings stay ours instead of the renderer's. */

  var mapEl = byId('map');
  var map, gLabels;
  var marks = {};                       // event id → { marker, g }
  var START = window.PX_START_VIEW;
  // The globe's diameter on screen is 512·2^zoom / π. World view sizes it to 84%
  // of the stage's shorter side, and that is also as far out as you can zoom —
  // any smaller and the globe is a dot in empty space.
  function worldZoom() {
    var side = Math.min(mapEl.clientWidth, mapEl.clientHeight) || 800;
    return Math.log2(0.84 * side * Math.PI / 512);
  }
  var WORLD = { center: [20, 18], zoom: worldZoom() };
  var N_BATHY = window.PX_GEO.bathymetry.length;

  function buildStyle() {
    var GEO = window.PX_GEO, DIS = window.PX_DISPUTED;
    var sources = {
      countries: { type: 'geojson', data: GEO.countries },
      borders:   { type: 'geojson', data: GEO.borders },
      lakes:     { type: 'geojson', data: GEO.lakes },
      lakeLines: { type: 'geojson', data: GEO.lakeLines },
      rivers:    { type: 'geojson', data: GEO.rivers },
      disputed:  { type: 'geojson', data: DIS.disputed },
      control:   { type: 'geojson', data: DIS.control },
      areas:     { type: 'geojson', data: DIS.areas },
      areaLines: { type: 'geojson', data: DIS.areaLines }
    };
    var layers = [{ id: 'ocean', type: 'background', paint: { 'background-color': '#11293B' } }];

    // Depth bands nest: each one is drawn over the shallower one before it.
    GEO.bathymetry.forEach(function (band, i) {
      sources['bathy' + i] = { type: 'geojson', data: band.fc };
      layers.push({ id: 'bathy-fill-' + i, type: 'fill', source: 'bathy' + i,
                    paint: { 'fill-antialias': false } });
    });
    GEO.bathymetry.forEach(function (band, i) {
      layers.push({ id: 'bathy-line-' + i, type: 'line', source: 'bathy' + i });
    });

    layers.push(
      { id: 'land', type: 'fill', source: 'countries' },
      { id: 'land-lit', type: 'fill', source: 'countries', filter: ['in', ['get', 'iso'], ['literal', []]] },
      // Contested territories under the borders, by kind. Occupied land is
      // hatched so it never reads as the occupier's or as a plain claim;
      // breakaway areas get a flat tint; claims the faintest one. A partially
      // recognised state gets a lighter tint and a dashed border.
      { id: 'bd-area', type: 'fill', source: 'areas', filter: ['!=', ['get', 'k'], 'occupied'],
        paint: { 'fill-antialias': false,
                 'fill-opacity': ['match', ['get', 'k'], 'breakaway', 0.38, 'state', 0.2, 'unclaimed', 0.16, 0.08] } },
      { id: 'bd-area-occupied', type: 'fill', source: 'areas', filter: ['==', ['get', 'k'], 'occupied'],
        paint: { 'fill-antialias': false, 'fill-color': 'rgba(0,0,0,0)' } },
      { id: 'border', type: 'line', source: 'borders', layout: { 'line-join': 'round' } },
      { id: 'lakes', type: 'fill', source: 'lakes' },
      { id: 'lakes-line', type: 'line', source: 'lakeLines' },
      { id: 'rivers', type: 'line', source: 'rivers', layout: { 'line-cap': 'round', 'line-join': 'round' } },
      // Contested boundaries sit above the settled ones, dashed or dotted so they
      // never read as equivalent to an agreed border.
      { id: 'bd-control', type: 'line', source: 'control', layout: { 'line-cap': 'round' },
        paint: { 'line-dasharray': [0.1, 2.8] } },
      { id: 'bd-line-claim', type: 'line', source: 'areaLines', filter: ['==', ['get', 'k'], 'claim'],
        paint: { 'line-dasharray': [1.2, 2.4] } },
      { id: 'bd-line-unclaimed', type: 'line', source: 'areaLines', filter: ['==', ['get', 'k'], 'unclaimed'],
        layout: { 'line-cap': 'round' }, paint: { 'line-dasharray': [0.1, 2.4] } },
      { id: 'bd-line-breakaway', type: 'line', source: 'areaLines', filter: ['==', ['get', 'k'], 'breakaway'],
        paint: { 'line-dasharray': [3.6, 2.7] } },
      { id: 'bd-line-state', type: 'line', source: 'areaLines', filter: ['==', ['get', 'k'], 'state'],
        paint: { 'line-dasharray': [3.6, 2.7] } },
      { id: 'bd-line-occupied', type: 'line', source: 'areaLines', filter: ['==', ['get', 'k'], 'occupied'],
        paint: { 'line-dasharray': [7, 2] } },
      { id: 'bd-disputed', type: 'line', source: 'disputed',
        paint: { 'line-dasharray': [3.6, 2.7] } }
    );

    return { version: 8, projection: { type: 'globe' }, sources: sources, layers: layers };
  }

  function buildMap() {
    map = new maplibregl.Map({
      container: mapEl,
      style: buildStyle(),
      center: START.center, zoom: START.zoom,
      minZoom: worldZoom(), maxZoom: 6.5,          // 50m geometry does not hold up past this
      dragRotate: false, pitchWithRotate: false, touchPitch: false,
      attributionControl: false
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();

    // Labels live inside the map's own container, under the markers.
    gLabels = document.createElementNS(NS, 'svg');
    gLabels.setAttribute('id', 'labels');
    gLabels.setAttribute('aria-hidden', 'true');
    map.getCanvasContainer().appendChild(gLabels);

    EVENTS.forEach(function (ev) {
      var wrap = document.createElement('div');
      wrap.className = 'mk-wrap';
      var s = document.createElementNS(NS, 'svg');
      s.setAttribute('viewBox', '-60 -60 120 120');
      s.setAttribute('width', '120'); s.setAttribute('height', '120');
      var g = el('g', { class: 'mk' }, s);
      g.dataset.id = ev.id;
      wrap.appendChild(s);
      // we hide far-side markers ourselves (see cullMarkers), so no half-fade
      var marker = new maplibregl.Marker({ element: wrap, opacityWhenCovered: '0' })
        .setLngLat([ev.lon, ev.lat]).addTo(map);
      marks[ev.id] = { marker: marker, g: g, wrap: wrap, ev: ev };
    });

    var queued = false;
    map.on('move', function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; cullMarkers(); drawLabels(); });
    });
    map.on('moveend', updateViewButton);
    addEventListener('resize', function () {
      // after MapLibre has resized itself; changing limits inside its own
      // resize event hung the page
      setTimeout(function () {
        WORLD.zoom = worldZoom();
        map.setMinZoom(WORLD.zoom);
        updateViewButton();
      }, 0);
    });
  }

  function paint(id, prop, v) { map.setPaintProperty(id, prop, v); }

  // Diagonal hatch for occupied territory. The colour is baked into the image,
  // so it is redrawn whenever the theme or the disputed style changes.
  function setHatch(color) {
    var n = 16, c = document.createElement('canvas');
    c.width = c.height = n;
    var x = c.getContext('2d');
    x.strokeStyle = color; x.lineWidth = 2.2; x.lineCap = 'square';
    [-n, 0, n].forEach(function (o) {
      x.beginPath(); x.moveTo(o, n); x.lineTo(o + n, 0); x.stroke();
    });
    var img = x.getImageData(0, 0, n, n);
    if (map.hasImage('px-hatch')) map.updateImage('px-hatch', img);
    else map.addImage('px-hatch', img, { pixelRatio: 2 });
    paint('bd-area-occupied', 'fill-pattern', 'px-hatch');
  }
  function show(id, on) { map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }

  /* ── treatment ────────────────────────────────────────────────────── */

  function applyTreatment(key, initial) {
    // A removed lab axis returns undefined from LAB.get; falling back beats
    // throwing here, because this runs during boot and takes everything with it.
    if (!TREAT[key]) key = 'c';
    state.treatment = key;
    var t = TREAT[key], L = t.layers;
    var r = document.documentElement.style;
    r.setProperty('--map-ocean', t.ocean);
    r.setProperty('--map-ink', t.ink);
    r.setProperty('--map-ink-muted', t.inkMuted);
    for (var i = 1; i <= 5; i++) r.setProperty('--sev-' + i, t.sev[i]);
    document.documentElement.setAttribute('data-ground', t.ground);
    // the space around the globe takes the deepest band, so it reads as depth
    r.setProperty('--map-void', L.bathyFill ? L.bathyFill[L.bathyFill.length - 1] : t.ocean);

    paint('ocean', 'background-color', t.ocean);

    for (var b = 0; b < N_BATHY; b++) {
      var asFill = !!L.bathyFill;
      var asLine = !!L.bathyLine && (!L.bathyLineAt || L.bathyLineAt.indexOf(b) !== -1);
      show('bathy-fill-' + b, asFill);
      show('bathy-line-' + b, asLine);
      if (asFill) paint('bathy-fill-' + b, 'fill-color', L.bathyFill[b]);
      if (asLine) {
        paint('bathy-line-' + b, 'line-color', L.bathyLine);
        paint('bathy-line-' + b, 'line-width', (L.bathyLineWidth || 0.35) * 2);
        paint('bathy-line-' + b, 'line-opacity', L.bathyLineOpacity || 0.8);
      }
    }

    show('land', L.landFill);
    if (L.landFill) paint('land', 'fill-color', t.land);
    paint('land-lit', 'fill-color', t.landLit);
    paint('border', 'line-color', t.border);
    paint('border', 'line-width', L.landFill ? 0.7 : 1);

    var lakeFill = L.lakeFill && L.lakeFill !== 'none';
    show('lakes', lakeFill);
    if (lakeFill) paint('lakes', 'fill-color', L.lakeFill);
    paint('lakes-line', 'line-color', L.lakeStroke);
    paint('lakes-line', 'line-width', 0.6);

    show('rivers', !!L.rivers);
    if (L.rivers) {
      paint('rivers', 'line-color', L.rivers);
      paint('rivers', 'line-width', (L.riverWidth || 0.4) * 2);
      // Rivers stay out of the world and region views, where a thin blue-grey
      // line reads as a border, and fade in dimmer than borders once zoomed in.
      paint('rivers', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 4.1, 0, 5, 0.55]);
    }

    showDisputed();
    applyDisputedStyle(state.disputedStyle);

    if (initial) map.jumpTo({ center: START.center, zoom: START.zoom });
    buildLegend();
    drawMarkers();
    cullMarkers();
    drawLabels();
  }

  /* ── markers ──────────────────────────────────────────────────────── */

  /* Each marker is drawn around its own origin and pinned to lon/lat by MapLibre,
     so it keeps a constant size on screen and fades when the globe turns it away. */
  function drawMarkers() {
    if (!map) return;
    var S = sev();
    var vis = {}; visibleEvents().forEach(function (e) { vis[e.id] = true; });

    EVENTS.forEach(function (ev) {
      var r = radius(ev), col = S[ev.sev];
      var g = marks[ev.id].g;
      g.textContent = '';
      g.classList.toggle('dim', !vis[ev.id]);
      g.classList.toggle('is-selected', state.selected === ev.id);
      g.classList.toggle('is-hover', state.hover === ev.id);

      el('circle', { class: 'sel', cx: 0, cy: 0, r: r + 7, 'stroke-width': 1.6 }, g);

      var unreported = null;
      var L = ev.cov[state.pair[0]], R = ev.cov[state.pair[1]];

      if (encoding() === 'fill') {
        var cov = ev.cov[state.single];
        el('circle', { cx: 0, cy: 0, r: r, fill: col, 'fill-opacity': .12,
                       stroke: col, 'stroke-width': 1.4, 'stroke-opacity': .75,
                       'stroke-dasharray': cov <= 0.005 ? '2.5 2.5' : 'none' }, g);
        if (cov > 0.005) el('path', { d: discFill(0, 0, r, cov), fill: col }, g);
        if (cov <= BLIND) unreported = pName(state.single) + ': none';

      } else {
        el('circle', { cx: 0, cy: 0, r: r, fill: col, 'fill-opacity': .12,
                       stroke: col, 'stroke-width': 1.4, 'stroke-opacity': .75 }, g);
        if (L > 0.005) el('path', { d: halfFill(0, 0, r, L, -1), fill: col }, g);
        if (R > 0.005) el('path', { d: halfFill(0, 0, r, R, 1), fill: col }, g);
        el('line', { x1: 0, y1: -r, x2: 0, y2: r,
                     stroke: TREAT[state.treatment].ocean, 'stroke-width': 1.4, 'stroke-opacity': .9 }, g);
        if (Math.abs(L - R) > 0.25) {
          el('circle', { class: 'halo', cx: 0, cy: 0, r: r + 4.5,
                         'stroke-width': 1, 'stroke-dasharray': '2 3' }, g);
        }
        if (L <= BLIND || R <= BLIND) unreported = pName(state.pair[L <= BLIND ? 0 : 1]) + ': none';
      }

      var hit = el('circle', { class: 'hit', cx: 0, cy: 0, r: Math.max(r + 10, 17) }, g);
      hit.setAttribute('tabindex', '0');
      hit.setAttribute('role', 'button');
      hit.setAttribute('aria-label', ev.name + ', ' + ev.where + ', severity ' + ev.sev + ' of 5');

      el('text', { class: 'name', x: 0, y: -r - 10, 'text-anchor': 'middle' }, g).textContent = ev.name;
      if (unreported) {
        el('text', { class: 'tag', x: 0, y: r + 14, 'text-anchor': 'middle' }, g).textContent = unreported;
      }
    });

    litCountries();
  }

  // A marker on the far side of the globe must not be visible, clickable or
  // reachable by Tab; MapLibre's own fade leaves it interactive.
  function cullMarkers() {
    for (var k in marks) {
      var m = marks[k];
      m.wrap.style.visibility = facing(m.ev.lon, m.ev.lat) ? '' : 'hidden';
    }
  }

  function litCountries() {
    var s = state.selected && eventById(state.selected);
    map.setFilter('land-lit', ['in', ['get', 'iso'], ['literal', s ? s.iso : []]]);
  }

  /* ── place labels ─────────────────────────────────────────────────── */

  // false when the globe has turned this point to the far side
  function facing(lon, lat) {
    var t = map.transform;
    return !(t && t.isLocationOccluded && t.isLocationOccluded(new maplibregl.LngLat(lon, lat)));
  }

  /* Greedy placement in screen pixels: walk candidates in priority order and drop
     any whose box overlaps one already placed. Cheap, stable, and good enough at
     this density. Recomputed on every map move because what fits depends on the
     zoom, and because the overlay is not transformed with the map. */
  function drawLabels() {
    if (!gLabels) return;
    gLabels.textContent = '';
    if (!state.labels) return;
    var L = window.PX_LABELS;
    var W = mapEl.clientWidth, H = mapEl.clientHeight;
    // Zoom factor on the old flat-plate scale — 1 when the whole world spans the
    // stage — so the label thresholds and area priorities in labels.js still
    // apply. A globe shows 180° across a diameter of worldWidth/π, so the
    // equivalent flat world is 2/π as wide as MapLibre's.
    var z = 512 * Math.pow(2, map.getZoom()) / W * (2 / Math.PI);
    var placed = [];

    function fits(x, y, w, h) {
      for (var i = 0; i < placed.length; i++) {
        var p = placed[i];
        if (x - w / 2 < p.x + p.w / 2 && x + w / 2 > p.x - p.w / 2 &&
            y - h / 2 < p.y + p.h / 2 && y + h / 2 > p.y - p.h / 2) return false;
      }
      return true;
    }
    function at(lon, lat, pad) {
      if (!facing(lon, lat)) return null;
      var p = map.project([lon, lat]);
      return (p.x > -pad && p.x < W + pad && p.y > -pad && p.y < H + pad) ? p : null;
    }

    // tracked events claim their space first — nothing may cover a marker, and a
    // selected or hovered event also shows its own name, which needs the room
    EVENTS.forEach(function (ev) {
      var p = at(ev.lon, ev.lat, 60);
      if (!p) return;
      var r = radius(ev);
      var named = ev.id === state.selected || ev.id === state.hover;
      var w = named ? Math.max(r * 2.6, ev.name.length * 11 * 0.6) : r * 2.6;
      placed.push({ x: p.x, y: p.y - (named ? r * 0.9 : 0), w: w, h: r * (named ? 5.2 : 3.4) });
    });

    // `adv` is average advance per character as a fraction of font size, including
    // letter-spacing. Country labels are tracked out 0.16em, so a naive 0.52
    // underestimates their width badly and lets neighbours overlap.
    function add(text, lon, lat, size, cls, dot, adv) {
      var w = text.length * size * adv, h = size * 1.3;
      var p = at(lon, lat, w);
      if (!p || !fits(p.x, p.y, w, h)) return;
      placed.push({ x: p.x, y: p.y, w: w + size * 0.5, h: h + size * 0.4 });
      var t = el('text', { class: cls, x: p.x, y: p.y + (dot ? size * 1.15 : size * 0.34),
                           'text-anchor': 'middle' }, gLabels);
      t.style.fontSize = size + 'px';
      t.style.strokeWidth = (size * 0.28) + 'px';
      t.textContent = text;
      if (dot === 'claim') {
        var d = size * 0.42;
        el('path', { class: 'claim-pt', d: 'M' + p.x + ' ' + (p.y - d) + 'l' + d + ' ' + d +
                     'l' + -d + ' ' + d + 'l' + -d + ' ' + -d + 'Z' }, gLabels);
      } else if (dot) el('circle', { class: 'city-dot', cx: p.x, cy: p.y, r: size * 0.22 }, gLabels);
    }

    // countries first: bigger polygon wins the space
    if (z >= 1.35) {
      var cSize = Math.max(6.5, Math.min(11, 5.5 + z * 0.55));
      L.countries.forEach(function (c) {
        if (c.a < 120 / (z * z)) return;        // small countries only once zoomed in
        // short form while space is tight; the full name once there is room for it
        var text = (c.s && z < 4.2) ? c.s : c.n;
        add(text.toUpperCase(), c.lon, c.lat, cSize, 'lbl-country', false, 0.74);
      });
    }
    // disputed and breakaway territories, named once there is room to tell them
    // apart from the states around them
    var dSize = Math.max(6, Math.min(9.5, 4.8 + z * 0.4));
    if (state.disputed && z >= 3.4) {
      window.PX_DISPUTED.areaLabels.forEach(function (a) {
        // occupied land says so in its name; the hatch alone needs the key
        add(a.k === 'occupied' || a.k === 'unclaimed' ? a.n + ' (' + a.k + ')' : a.n, a.lon, a.lat, dSize,
            'lbl-disputed', false, 0.6);
      });
    }
    // island disputes too small to draw as land: an open diamond and a name
    if (state.disputed && z >= 2.2) {
      window.PX_DISPUTED.islands.forEach(function (a) {
        add(a.n, a.lon, a.lat, dSize, 'lbl-disputed', 'claim', 0.6);
      });
    }
    // then cities, capitals and high-rank first
    if (z >= 2.6) {
      var kSize = Math.max(5.5, Math.min(9, 4.5 + z * 0.4));
      L.cities.forEach(function (c) {
        if (c.r > (c.c ? 6 : 3) + z * 0.5) return;
        add(c.n, c.lon, c.lat, kSize, c.c ? 'lbl-capital' : 'lbl-city', true, 0.58);
      });
    }
  }

  /* ── fly ──────────────────────────────────────────────────────────── */

  // MapLibre skips the animation itself under prefers-reduced-motion.
  function frameEvent(ev) {
    // offset left so the drawer does not cover the event
    map.flyTo({ center: [ev.lon, ev.lat], zoom: 3.6, duration: 700,
                offset: [-byId('drawer').offsetWidth / 2, 0] });
  }

  function isWorldView() { return map.getZoom() < WORLD.zoom + 0.35; }
  function updateViewButton() {
    byId('reset-view').textContent = isWorldView() ? 'Back to region' : 'World view';
  }
  byId('reset-view').addEventListener('click', function () {
    map.flyTo(isWorldView()
      ? { center: START.center, zoom: START.zoom, duration: 700 }
      : { center: WORLD.center, zoom: WORLD.zoom, duration: 700 });
  });

  /* ── tooltip ──────────────────────────────────────────────────────── */

  var tip = byId('tip');
  function showTip(ev, clientX, clientY) {
    var S = sev();
    tip.textContent = '';
    tip.appendChild(h('div', 'tip-name', ev.name));
    tip.appendChild(h('div', 'tip-where', ev.where + ' · severity ' + ev.sev + '/5'));
    var rows = h('div', 'tip-rows');
    PERSP.forEach(function (p) {
      var v = ev.cov[p.id];
      var row = h('div', 'tip-row' + (v <= BLIND ? ' is-blind' : ''));
      row.appendChild(h('span', 'tip-p', p.name));
      var bar = h('span', 'tip-bar');
      var f = h('i');
      f.style.width = Math.max(v * 100, v > 0 ? 2 : 0) + '%';
      f.style.background = v <= BLIND ? S[4] : S[ev.sev];
      bar.appendChild(f);
      row.appendChild(bar);
      row.appendChild(h('span', 'tip-val', Math.round(v * 100) + ''));
      rows.appendChild(row);
    });
    tip.appendChild(rows);
    tip.classList.add('on');

    var st = byId('stage').getBoundingClientRect();
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = clientX - st.left + 16, y = clientY - st.top + 16;
    if (x + tw > st.width - 8) x = clientX - st.left - tw - 16;
    if (y + th > st.height - 8) y = clientY - st.top - th - 16;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { tip.classList.remove('on'); }

  /* ── drawer ───────────────────────────────────────────────────────── */

  var drawer = byId('drawer');
  var dHead = byId('drawer-head');
  var dBody = byId('drawer-body');

  function openDrawer(on) {
    state.drawer = on;
    drawer.classList.toggle('open', on);
    drawer.setAttribute('aria-hidden', String(!on));
    byId('toggle-events').setAttribute('aria-pressed', String(on));
  }

  function renderDrawer() {
    if (state.selected) renderDossier(); else renderList();
  }

  function drawerHead(eyebrow, title) {
    dHead.textContent = '';
    var bar = h('div', 'drawer-bar');
    bar.appendChild(h('span', 'eyebrow', eyebrow));
    var close = h('button', 'icon-btn', '✕');
    close.setAttribute('aria-label', 'Close panel');
    close.addEventListener('click', function () { openDrawer(false); });
    bar.appendChild(close);
    dHead.appendChild(bar);
    if (title) dHead.appendChild(h('h2', 'drawer-title', title));
    return dHead;
  }

  function renderList() {
    var list = visibleEvents();
    drawerHead('Tracked events', 'Where perspectives disagree');

    var search = h('input', 'search');
    search.type = 'search';
    search.placeholder = 'Search events or places';
    search.value = state.query;
    search.setAttribute('aria-label', 'Search events');
    search.addEventListener('input', function () {
      state.query = this.value;
      var atEnd = this.selectionStart === this.value.length;
      drawMarkers(); renderList();
      var s = dHead.querySelector('.search');
      if (s) { s.focus(); if (atEnd) s.setSelectionRange(s.value.length, s.value.length); }
    });
    dHead.appendChild(search);

    var sorts = h('div', 'sorts');
    [['divergence', 'Divergence'], ['severity', 'Severity'], ['name', 'A–Z']].forEach(function (s) {
      var b = h('button', 'sort', s[1]);
      b.setAttribute('aria-pressed', String(state.sort === s[0]));
      b.addEventListener('click', function () { state.sort = s[0]; renderList(); });
      sorts.appendChild(b);
    });
    dHead.appendChild(sorts);

    dBody.textContent = '';
    if (!list.length) {
      dBody.appendChild(h('p', 'empty', state.blindOnly
        ? 'Every tracked event is being reported by all five perspectives in view.'
        : 'No event matches that search.'));
      return;
    }

    var S = sev();
    list.forEach(function (ev) {
      var row = h('button', 'row');
      row.dataset.id = ev.id;

      var sw = document.createElementNS(NS, 'svg');
      sw.setAttribute('viewBox', '0 0 26 26');
      sw.setAttribute('width', '26'); sw.setAttribute('height', '26');
      sw.setAttribute('aria-hidden', 'true');
      var col = S[ev.sev];
      el('circle', { cx: 13, cy: 13, r: 10, fill: col, 'fill-opacity': .14, stroke: col, 'stroke-width': 1.1 }, sw);
      if (encoding() === 'fill') {
        var c = ev.cov[state.single];
        if (c > 0.005) el('path', { d: discFill(13, 13, 10, c), fill: col }, sw);
      } else {
        var L = ev.cov[state.pair[0]], R = ev.cov[state.pair[1]];
        if (L > 0.005) el('path', { d: halfFill(13, 13, 10, L, -1), fill: col }, sw);
        if (R > 0.005) el('path', { d: halfFill(13, 13, 10, R, 1), fill: col }, sw);
      }
      row.appendChild(sw);

      var mid = h('div', 'row-mid');
      mid.appendChild(h('span', 'row-name', ev.name));
      mid.appendChild(h('span', 'row-where', ev.where));
      var bl = blindList(ev);
      if (bl.length) {
        mid.appendChild(h('span', 'row-blind',
          bl.length + (bl.length > 1 ? ' blindspots' : ' blindspot')));
      }
      row.appendChild(mid);

      var metric = h('span', 'row-metric');
      if (state.sort === 'severity') {
        metric.appendChild(document.createTextNode(ev.sev + '/5'));
        metric.appendChild(h('small', null, 'severity'));
      } else {
        metric.appendChild(document.createTextNode(String(Math.round(divergence(ev) * 100))));
        metric.appendChild(h('small', null, 'gap'));
      }
      row.appendChild(metric);

      row.addEventListener('click', function () { select(ev.id); });
      row.addEventListener('mouseenter', function () { setHover(ev.id); });
      row.addEventListener('mouseleave', function () { setHover(null); });
      dBody.appendChild(row);
    });

    dBody.appendChild(h('p', 'note',
      'Gap is the widest difference in coverage between any two perspectives. ' +
      'All figures here are prototype fixtures, not measured data.'));
  }

  function renderDossier() {
    var ev = eventById(state.selected);
    if (!ev) { state.selected = null; return renderList(); }
    var S = sev();

    drawerHead('Event dossier', null);
    var back = h('button', 'sort', '← All events');
    back.addEventListener('click', function () { select(null); });
    dHead.appendChild(back);

    dBody.textContent = '';

    var s1 = h('div', 'sect');
    s1.appendChild(h('h2', 'drawer-title', ev.name));
    var meta = h('p', 'dossier-meta', ev.where + '  ·  ' + ev.coords);
    meta.style.marginTop = '5px';
    s1.appendChild(meta);
    s1.appendChild(h('p', 'summary', ev.summary));
    var sv = h('div', 'sev-line');
    var dot = h('span', 'sev-dot'); dot.style.background = S[ev.sev];
    sv.appendChild(dot);
    sv.appendChild(h('span', 'sev-text', 'Severity ' + ev.sev + ' of 5'));
    var m = h('a', 'method', 'How this is scored'); m.href = '#';
    m.addEventListener('click', function (e) { e.preventDefault(); });
    sv.appendChild(m);
    s1.appendChild(sv);
    dBody.appendChild(s1);

    var s2 = h('div', 'sect');
    s2.appendChild(h('h3', null, 'Coverage by perspective'));
    var bars = h('div', 'bars');
    PERSP.forEach(function (p) {
      var v = ev.cov[p.id];
      var row = h('div', 'bar-row' + (v <= BLIND ? ' is-blind' : ''));
      row.appendChild(h('span', 'bar-name', p.name));
      var tr = h('span', 'bar-track'), f = h('span', 'bar-fill');
      f.style.width = Math.max(v * 100, v > 0 ? 1.5 : 0) + '%';
      tr.appendChild(f); row.appendChild(tr);
      row.appendChild(h('span', 'bar-val', Math.round(v * 100) + '%'));
      bars.appendChild(row);
    });
    s2.appendChild(bars);
    var bl = blindList(ev);
    if (bl.length) {
      var box = h('div', 'blindspot');
      box.appendChild(h('b', null, 'Blindspot. '));
      box.appendChild(document.createTextNode(
        'A severity ' + ev.sev + ' event that ' + bl.map(function (p) { return p.name; }).join(', ') +
        (bl.length > 1 ? ' media are' : ' media is') +
        ' effectively not reporting. Absence of coverage is a finding, not missing data.'));
      s2.appendChild(box);
    }
    dBody.appendChild(s2);

    var s3 = h('div', 'sect');
    s3.appendChild(h('h3', null, 'How each perspective frames it'));
    var fr = h('div', 'frames');
    PERSP.forEach(function (p) {
      var it = h('div', 'frame-item' + (ev.cov[p.id] <= BLIND ? ' is-blind' : ''));
      it.appendChild(h('span', 'frame-name', p.name));
      it.appendChild(h('span', 'frame-text', ev.frame[p.id]));
      fr.appendChild(it);
    });
    s3.appendChild(fr);
    dBody.appendChild(s3);

    var s4 = h('div', 'sect');
    s4.appendChild(h('h3', null, 'Recent coverage'));
    var arts = h('div', 'arts');
    ev.articles.forEach(function (a) {
      var art = h('div', 'art');
      art.appendChild(h('div', 'art-h', a.h));
      var mm = h('div', 'art-m');
      mm.appendChild(h('span', null, a.o));
      mm.appendChild(h('span', null, pName(a.p)));
      mm.appendChild(h('span', null, a.d));
      art.appendChild(mm);
      arts.appendChild(art);
    });
    s4.appendChild(arts);
    dBody.appendChild(s4);

    dBody.appendChild(h('p', 'note',
      'Framing summaries and coverage figures are prototype fixtures. In the built ' +
      'system each would carry a confidence value and a link to its sources.'));
  }

  /* ── selection + hover ────────────────────────────────────────────── */

  function select(id, fly) {
    state.selected = id;
    drawMarkers();
    if (id) { openDrawer(true); if (fly !== false) frameEvent(eventById(id)); }
    renderDrawer();
    updateStatus();
  }
  function setHover(id) {
    var was = state.hover;
    state.hover = id;
    if (was !== id) drawLabels();
    for (var k in marks) marks[k].g.classList.toggle('is-hover', k === id);
    Array.prototype.forEach.call(dBody.querySelectorAll('.row'), function (r) {
      r.classList.toggle('is-hover', r.dataset.id === id);
    });
  }

  mapEl.addEventListener('click', function (e) {
    var g = e.target.closest('.mk');
    if (!g) return;
    select(g.dataset.id === state.selected ? null : g.dataset.id, true);
  });
  mapEl.addEventListener('mousemove', function (e) {
    var g = e.target.closest('.mk');
    if (g) {
      if (state.hover !== g.dataset.id) setHover(g.dataset.id);
      showTip(eventById(g.dataset.id), e.clientX, e.clientY);
    } else if (state.hover) { setHover(null); hideTip(); }
  });
  mapEl.addEventListener('mouseleave', function () { setHover(null); hideTip(); });
  mapEl.addEventListener('focusin', function (e) {
    var g = e.target.closest('.mk');
    if (!g) return;
    setHover(g.dataset.id);
    var b = e.target.getBoundingClientRect();
    showTip(eventById(g.dataset.id), b.left + b.width / 2, b.top + b.height / 2);
  });
  mapEl.addEventListener('focusout', function () { hideTip(); });
  mapEl.addEventListener('keydown', function (e) {
    var g = e.target.closest('.mk');
    if (g && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      select(g.dataset.id === state.selected ? null : g.dataset.id, true);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (byId('lab').classList.contains('open')) return toggleLab(false);
    if (state.selected) return select(null);
    if (state.drawer) openDrawer(false);
  });

  /* ── HUD: perspectives, legend, status ────────────────────────────── */

  var perspList = byId('persp-list');
  var perspSummary = byId('persp-summary');

  function renderPersp() {
    byId('persp-text').textContent = isCompare()
      ? pName(state.pair[0]) + ' vs ' + pName(state.pair[1])
      : pName(state.single);
    byId('persp-label').textContent = isCompare() ? 'Comparing' : 'Viewing through';

    perspList.textContent = '';
    PERSP.forEach(function (p) {
      var on = isCompare() ? state.pair.indexOf(p.id) !== -1 : state.single === p.id;
      var b = h('button', 'chip', p.name);
      b.setAttribute('aria-pressed', String(on));
      b.title = p.outlets;
      if (isCompare() && on) b.appendChild(h('span', 'side', state.pair[0] === p.id ? 'LEFT' : 'RIGHT'));
      b.addEventListener('click', function () {
        if (!isCompare()) state.single = p.id;
        else {
          var i = state.pair.indexOf(p.id);
          if (i === -1) state.pair = [state.pair[1], p.id];
          else state.pair = [state.pair[1 - i], state.pair[i]];
        }
        renderPersp(); buildLegend(); drawMarkers(); renderDrawer(); updateStatus();
      });
      perspList.appendChild(b);
    });
  }
  perspSummary.addEventListener('click', function () {
    var open = perspList.classList.toggle('open');
    perspSummary.setAttribute('aria-expanded', String(open));
  });

  function buildLegend() {
    var ramp = byId('sev-ramp');
    ramp.textContent = '';
    var S = sev();
    for (var i = 1; i <= 5; i++) {
      var b = h('i'); b.style.background = S[i]; b.title = 'Severity ' + i;
      ramp.appendChild(b);
    }
    var ex = byId('legend-example');
    ex.textContent = '';
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 40 40'); s.setAttribute('width', '40'); s.setAttribute('height', '40');
    var col = S[4];
    el('circle', { cx: 20, cy: 20, r: 15, fill: col, 'fill-opacity': .14, stroke: col, 'stroke-width': 1.3 }, s);
    if (encoding() === 'fill') {
      el('path', { d: discFill(20, 20, 15, 0.7), fill: col }, s);
    } else {
      el('path', { d: halfFill(20, 20, 15, 0.75, -1), fill: col }, s);
      el('path', { d: halfFill(20, 20, 15, 0.2, 1), fill: col }, s);
      el('line', { x1: 20, y1: 5, x2: 20, y2: 35, stroke: TREAT[state.treatment].ocean, 'stroke-width': 1.3 }, s);
    }
    ex.appendChild(s);
    var cap = h('figcaption');
    var LN = pName(state.pair[0]), RN = pName(state.pair[1]);
    var head = encoding() === 'fill'
      ? 'Fuller disc = more coverage'
      : 'Left ' + LN + '  ·  right ' + RN;
    var body = encoding() === 'fill'
      ? 'The disc fills from the bottom with the share of ' + pName(state.single) +
        ' outlets covering that event. A full disc is saturation coverage; an empty ' +
        'dashed ring means it is not being reported at all.'
      : 'Each half fills from the bottom with the share of that side\u2019s outlets ' +
        'covering the event. The example is heavily covered on the left and barely on ' +
        'the right \u2014 a coverage dispute. A disc filled level across both halves ' +
        'means the two agree.';
    cap.appendChild(h('b', null, head));
    cap.appendChild(document.createTextNode(body));
    ex.appendChild(cap);
  }

  byId('legend-toggle').addEventListener('click', function () {
    var open = byId('legend-more').classList.toggle('open');
    this.setAttribute('aria-expanded', String(open));
    this.textContent = open ? 'Hide key' : 'What am I looking at?';
  });

  function updateStatus() {
    var list = visibleEvents();
    var blind = list.filter(function (e) { return blindList(e).length; }).length;
    byId('status').textContent = list.length + ' events · ' + blind + ' with a blindspot';
    byId('toggle-events').textContent = 'Events (' + list.length + ')';
  }

  byId('toggle-events').addEventListener('click', function () {
    if (state.drawer && !state.selected) openDrawer(false);
    else { state.selected = null; renderDrawer(); openDrawer(true); drawMarkers(); }
  });
  document.querySelectorAll('#mode button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.mode = b.dataset.mode;
      document.querySelectorAll('#mode button').forEach(function (o) {
        o.setAttribute('aria-pressed', String(o === b));
      });
      renderPersp(); buildLegend(); drawMarkers(); renderDrawer(); updateStatus();
    });
  });

  byId('toggle-disputed').addEventListener('click', function () {
    state.disputed = !state.disputed;
    this.setAttribute('aria-pressed', String(state.disputed));
    showDisputed();
    drawLabels();
  });

  byId('toggle-labels').addEventListener('click', function () {
    state.labels = !state.labels;
    this.setAttribute('aria-pressed', String(state.labels));
    drawLabels();
  });

  var displayPanel = byId('display-panel');
  byId('toggle-display').addEventListener('click', function () {
    var open = displayPanel.hasAttribute('hidden');
    if (open) displayPanel.removeAttribute('hidden'); else displayPanel.setAttribute('hidden', '');
    this.setAttribute('aria-expanded', String(open));
  });

  // type and density are user settings, not decisions to close — both scored 90
  // and round 2 asked for type to be switchable too
  var AREA_LINES = ['bd-line-unclaimed', 'bd-line-claim', 'bd-line-breakaway', 'bd-line-state', 'bd-line-occupied'];
  function showDisputed() {
    ['bd-disputed', 'bd-control', 'bd-area', 'bd-area-occupied'].concat(AREA_LINES).forEach(function (id) {
      show(id, state.disputed);
    });
    byId('legend-disputed').hidden = !state.disputed;
  }

  function applyDisputedStyle(key) {
    state.disputedStyle = key;
    var t = TREAT[state.treatment];
    var neutral = key === 'neutral', strong = key === 'strong';
    paint('bd-disputed', 'line-color', neutral ? t.ink : t.disputed);
    var areaInk = neutral ? t.ink : t.disputed;
    // land nobody claims is not in dispute, so it stays out of the dispute colour
    paint('bd-area', 'fill-color', ['match', ['get', 'k'], 'unclaimed', t.inkMuted, areaInk]);
    setHatch(areaInk);
    paint('bd-area-occupied', 'fill-opacity', strong ? 0.75 : neutral ? 0.4 : 0.55);
    AREA_LINES.forEach(function (id) {
      paint(id, 'line-color', id === 'bd-line-unclaimed' ? t.inkMuted : areaInk);
      paint(id, 'line-width', (strong ? 1.4 : 0.9) * (id === 'bd-line-occupied' ? 1.25 : 1));
      paint(id, 'line-opacity', strong ? 1 : neutral ? 0.7 : 0.9);
    });
    document.documentElement.style.setProperty('--map-disputed', areaInk);
    paint('bd-control', 'line-color', neutral ? t.inkMuted : t.control);
    paint('bd-disputed', 'line-width', strong ? 1.7 : 1.1);
    paint('bd-control', 'line-width', strong ? 1.6 : 1.1);
    paint('bd-disputed', 'line-opacity', strong ? 1 : neutral ? 0.7 : 0.9);
    paint('bd-control', 'line-opacity', strong ? 0.95 : neutral ? 0.55 : 0.75);
  }

  function buildDisplay() {
    var themes = byId('pick-theme');
    themes.textContent = '';
    Object.keys(TREAT).forEach(function (k) {
      var b = h('button', null, TREAT[k].name);
      b.setAttribute('aria-pressed', String(state.treatment === k));
      b.title = TREAT[k].note;
      b.addEventListener('click', function () {
        applyTreatment(k, false);
        Array.prototype.forEach.call(themes.children, function (c) {
          c.setAttribute('aria-pressed', String(c === b));
        });
        drawMarkers(); drawLabels(); renderDrawer();
      });
      themes.appendChild(b);
    });

    [['pick-type', 'data-type', [['a', 'Cartographic'], ['b', 'Editorial'], ['c', 'Technical']]],
     ['pick-density', 'data-density', [['comfortable', 'Comfortable'], ['compact', 'Compact']]]
    ].forEach(function (cfg) {
      var wrap = byId(cfg[0]); wrap.textContent = '';
      cfg[2].forEach(function (o) {
        var b = h('button', null, o[1]);
        b.setAttribute('aria-pressed',
          String(document.documentElement.getAttribute(cfg[1]) === o[0]));
        b.addEventListener('click', function () {
          document.documentElement.setAttribute(cfg[1], o[0]);
          Array.prototype.forEach.call(wrap.children, function (c) {
            c.setAttribute('aria-pressed', String(c === b));
          });
          drawMarkers();
        });
        wrap.appendChild(b);
      });
    });
  }

  byId('blind-only').addEventListener('click', function () {
    state.blindOnly = !state.blindOnly;
    this.setAttribute('aria-pressed', String(state.blindOnly));
    drawMarkers(); renderDrawer(); updateStatus();
  });

  /* ── design lab ───────────────────────────────────────────────────── */

  function toggleLab(on) {
    var lab = byId('lab');
    var open = on == null ? !lab.classList.contains('open') : on;
    lab.classList.toggle('open', open);
    lab.setAttribute('aria-hidden', String(!open));
    byId('open-lab').setAttribute('aria-expanded', String(open));
  }
  byId('open-lab').addEventListener('click', function () { toggleLab(); });
  byId('lab-close').addEventListener('click', function () { toggleLab(false); });

  function applyOption(axis, key) {
    if (axis === 'map') applyTreatment(key, true);
    if (axis === 'type') document.documentElement.setAttribute('data-type', key);
    if (axis === 'density') document.documentElement.setAttribute('data-density', key);
    if (axis === 'type' || axis === 'density') buildDisplay();
    if (axis === 'disputed') applyDisputedStyle(key);
    drawMarkers(); renderDrawer(); updateStatus();
  }

  /* ── boot ─────────────────────────────────────────────────────────── */

  buildMap();
  // Layers cannot be painted until the style has loaded.
  map.on('load', function () {
    if (LAB.get('type')) document.documentElement.setAttribute('data-type', LAB.get('type'));
    if (LAB.get('disputed')) state.disputedStyle = LAB.get('disputed');
    applyTreatment(state.treatment, true);
    buildDisplay();
    renderPersp();
    renderDrawer();
    updateStatus();
    updateViewButton();
    LAB.mount(byId('lab'), byId('toast'), applyOption);
  });
})();
