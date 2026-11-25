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
    land: 'flat',           // 'flat' | 'tonal'
    relief: 'off',          // 'off' | 'shade' | 'natural'
    view: 'events',         // what the drawer lists: 'events' | 'sources'
    single: PERSP[0].id,
    pair: [PERSP[0].id, PERSP[1].id],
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
  // Live events carry no severity yet: the composite score is not built. They
  // are drawn in map ink at one size, so nothing reads as a severity it isn't.
  var LIVE = window.PX_LIVE || null;
  function scored(ev) { return ev.sev != null; }
  function sevCol(ev) { return scored(ev) ? sev()[ev.sev] : TREAT[state.treatment].ink; }
  function sevText(ev, short) {
    if (!scored(ev)) return short ? 'not scored' : 'severity not scored yet';
    return short ? ev.sev + '/5' : 'severity ' + ev.sev + ' of 5';
  }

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
  // Unscored live events are sized by how much is being written about them at
  // all, which is a fact the marker can honestly carry until severity exists.
  function radius(ev) { return scored(ev) ? 6 + ev.sev * 2.0 : 7 + 9 * (ev.volume || 0); }

  /* Live figures are attention: an outlet's articles on the event as a percent of
     everything it published in the window, averaged over a perspective's outlets.
     `ev.att` holds that percent, null where a perspective has no collecting outlet. */
  function pct(v) { return v == null ? '\u2013' : (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + '%'; }

  // How two perspectives compare on a live event, by the stated rules: a
  // difference is only called one when it is large in both ratio and points.
  function compare(ev, a, b) {
    var x = ev.att[a], y = ev.att[b];
    if (x == null || y == null) return { kind: 'unknown' };
    if (!x && !y) return { kind: 'neither' };
    // two or three articles cannot carry a claim about a whole media environment
    if (ev.groups[a].articles + ev.groups[b].articles < LIVE.rules.compare_min_articles) return { kind: 'thin' };
    var more = x >= y ? a : b, hi = Math.max(x, y), lo = Math.min(x, y);
    if (!lo) return { kind: 'only', more: more, hi: hi };
    var notable = hi / lo >= LIVE.rules.notable_ratio && hi - lo >= LIVE.rules.notable_min_gap_points;
    return { kind: notable ? 'notable' : 'similar', more: more, ratio: hi / lo, hi: hi, lo: lo };
  }

  // sort key: how far apart the perspectives in view are
  function divergence(ev) {
    if (!LIVE) {
      var v = PERSP.map(function (p) { return ev.cov[p.id]; });
      return Math.max.apply(null, v) - Math.min.apply(null, v);
    }
    if (!isCompare()) return ev.att[state.single] || 0;
    var c = compare(ev, state.pair[0], state.pair[1]);
    if (c.kind === 'only') return 1000 + c.hi;
    return c.kind === 'notable' ? 100 + c.ratio : c.kind === 'similar' ? c.ratio : 0;
  }
  // A perspective that carried nothing, where saying so is justified.
  function silent(ev, id) {
    if (!LIVE) return ev.cov[id] <= BLIND;
    var g = ev.groups[id];
    return !!g && g.live > 0 && g.covering === 0;
  }
  function blindList(ev) {
    if (!LIVE) return PERSP.filter(function (p) { return ev.cov[p.id] <= BLIND; });
    return PERSP.filter(function (p) { return ev.blind.indexOf(p.id) !== -1; });
  }
  /* Two different claims, kept apart. "Unreported" is a plain fact: a perspective
     in view has outlets collecting and none of them ran the event. "Blindspot" is
     the stronger claim, made only when enough outlets are collecting for the
     silence to mean something. The filter, the status line and the list use the
     first; the dossier says which of the two applies. */
  function inView() { return isCompare() ? state.pair : [state.single]; }
  function quietList(ev) {
    if (!LIVE) return blindList(ev);
    return PERSP.filter(function (p) { return inView().indexOf(p.id) !== -1 && silent(ev, p.id); });
  }
  function names(list) { return list.map(function (p) { return p.name; }).join(' and '); }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function shortDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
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
      if (state.blindOnly && quietList(ev).length === 0) return false;
      if (!q) return true;
      return (ev.name + ' ' + ev.where).toLowerCase().indexOf(q) !== -1;
    });
    list.sort(function (a, b) {
      if (state.sort === 'severity') return (b.sev || 0) - (a.sev || 0) || divergence(b) - divergence(a);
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
      center: WORLD.center, zoom: WORLD.zoom,       // opens on the whole globe, turning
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

    // MapLibre fires `move` inside the frame it is about to draw, so labels moved
    // here land in the same frame as the map. Deferring to the next frame, as
    // this once did, left every name trailing the land by a frame while panning.
    // Moving the labels already placed is cheap; deciding which labels fit is
    // not, so that is redone only every so often, or as soon as the zoom shifts.
    map.on('move', function () {
      cullMarkers();
      // While the map is gliding to an event, do the least possible per frame:
      // carry the existing labels along and leave everything that rebuilds DOM
      // (label placement, marker spreading) until it lands. Rebuilding a
      // hundred outlined labels on each frame of a zoom is what made it choppy.
      if (gliding) return moveLabels();
      if (spinning) {
        // markers come round the limb as the globe turns, so spread them now and then
        if (performance.now() - lastSpread > 500) { lastSpread = performance.now(); layoutMarkers(); }
        if (performance.now() - lastPlaced > 200) drawLabels(); else moveLabels();
        return;
      }
      var zoomed = Math.abs(map.getZoom() - placedZoom) > 0.06;
      // re-spreading markers rebuilds them; doing it on every frame of a zoom
      // makes the move stutter, so it is rationed while the map is in motion
      if (zoomed && performance.now() - lastSpread > 220) { lastSpread = performance.now(); layoutMarkers(); }
      if (zoomed || performance.now() - lastPlaced > 160) drawLabels();
      else moveLabels();
    });
    map.on('moveend', function () {
      // each step of the idle spin ends a move; the move handler already keeps
      // labels in step, so do none of the settling work sixty times a second
      if (spinning) return;
      gliding = false; layoutMarkers(); drawLabels(); updateViewButton();
      // Arriving back at the whole-globe view sets it turning again. Only on
      // arrival: staying there and dragging the globe about must not fight you.
      var world = isWorldView();
      if (world && !wasWorld && !state.selected) spin();
      wasWorld = world;
    });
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
    applyLand(state.land);
    applyRelief(state.relief);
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

    if (initial === 'boot') map.jumpTo({ center: WORLD.center, zoom: WORLD.zoom });
    buildLegend();
    drawMarkers();
    layoutMarkers();
    cullMarkers();
    drawLabels();
  }

  /* ── land: tone and terrain (lab options) ─────────────────────────── */

  function mix(a, b, t) {
    var out = '#';
    for (var i = 1; i < 7; i += 2) {
      var v = Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t);
      out += (v < 16 ? '0' : '') + v.toString(16);
    }
    return out;
  }

  // Tonal: seven shades of the theme's land colour, keyed to Natural Earth's
  // 7-colour assignment, in which no two neighbours share a number. Lightness
  // only; hue stays reserved for severity and contested areas.
  var TONE_STEPS = [-0.20, -0.13, -0.065, 0, 0.055, 0.11, 0.165];
  function applyLand(key) {
    state.land = key === 'tonal' ? 'tonal' : 'flat';
    var t = TREAT[state.treatment];
    if (!t.layers.landFill) return;               // line-only theme has no land fill
    if (state.land === 'flat') return paint('land', 'fill-color', t.land);
    var away = t.ground === 'dark' ? '#000000' : '#ffffff';
    var expr = ['match', ['get', 'mc']];
    TONE_STEPS.forEach(function (s, i) {
      expr.push(i + 1, s < 0 ? mix(t.land, away, -s) : mix(t.land, t.ink, s));
    });
    expr.push(t.land);
    paint('land', 'fill-color', expr);
  }

  // The relief images are about 6 MB and two large textures. They are loaded
  // only when terrain is first switched on, and each image only when its own
  // style is chosen, so a map with terrain off pays nothing for the option.
  var reliefLoading = false;
  function loadRelief(then) {
    if (window.PX_RELIEF) return then();
    if (reliefLoading) return;
    reliefLoading = true;
    var s = document.createElement('script');
    s.src = 'js/relief.js';
    s.onload = then;
    s.onerror = function () { reliefLoading = false; state.relief = 'off'; buildDisplay(); };
    document.head.appendChild(s);
  }

  function applyRelief(key) {
    state.relief = key === 'shade' || key === 'natural' ? key : 'off';
    var on = state.relief !== 'off';
    // the selected country's highlight must not blank out the terrain under it
    paint('land-lit', 'fill-opacity', on ? 0.4 : 1);
    ['shade', 'natural'].forEach(function (k) {
      if (map.getLayer('relief-' + k)) show('relief-' + k, state.relief === k);
    });
    if (!on) return;
    if (!window.PX_RELIEF) return loadRelief(function () { applyRelief(state.relief); });

    var id = 'relief-' + state.relief;
    if (!map.getLayer(id)) {
      map.addSource(id, { type: 'image', url: window.PX_RELIEF[state.relief],
                          coordinates: window.PX_RELIEF.coordinates });
      map.addLayer({ id: id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0 } }, 'land-lit');
    }
    var dark = TREAT[state.treatment].ground === 'dark';
    if (state.relief === 'shade') paint(id, 'raster-opacity', dark ? 0.6 : 0.5);
    else {
      // on a dark ground full daylight colour would outshine the markers
      paint(id, 'raster-brightness-max', dark ? 0.62 : 1);
      paint(id, 'raster-saturation', dark ? -0.3 : -0.1);
    }
  }

  /* ── markers ──────────────────────────────────────────────────────── */

  /* Each marker is drawn around its own origin and pinned to lon/lat by MapLibre,
     so it keeps a constant size on screen and fades when the globe turns it away. */
  function drawMarkers() {
    if (!map) return;
    var S = sev();
    var vis = {}; visibleEvents().forEach(function (e) { vis[e.id] = true; });

    EVENTS.forEach(function (ev) {
      var r = radius(ev), col = sevCol(ev);
      var g = marks[ev.id].g;
      g.textContent = '';
      g.classList.toggle('dim', !vis[ev.id]);
      g.classList.toggle('is-selected', state.selected === ev.id);
      g.classList.toggle('is-hover', state.hover === ev.id);

      // moved off its true position to clear a neighbour: tie it back with a line
      var off = marks[ev.id].off;
      if (off && (off[0] || off[1])) {
        el('line', { class: 'leader', x1: -off[0], y1: -off[1], x2: 0, y2: 0 }, g);
        el('circle', { class: 'anchor', cx: -off[0], cy: -off[1], r: 1.8 }, g);
      }
      el('circle', { class: 'sel', cx: 0, cy: 0, r: r + 7, 'stroke-width': 1.6 }, g);

      var unreported = null;
      var L = ev.cov[state.pair[0]], R = ev.cov[state.pair[1]];

      if (encoding() === 'fill') {
        var cov = ev.cov[state.single];
        el('circle', { cx: 0, cy: 0, r: r, fill: col, 'fill-opacity': .12,
                       stroke: col, 'stroke-width': 1.4, 'stroke-opacity': .75,
                       'stroke-dasharray': cov <= 0.005 ? '2.5 2.5' : 'none' }, g);
        if (cov > 0.005) el('path', { d: discFill(0, 0, r, cov), fill: col }, g);
        if (silent(ev, state.single)) unreported = pName(state.single) + ': none';

      } else {
        el('circle', { cx: 0, cy: 0, r: r, fill: col, 'fill-opacity': .12,
                       stroke: col, 'stroke-width': 1.4, 'stroke-opacity': .75 }, g);
        if (L > 0.005) el('path', { d: halfFill(0, 0, r, L, -1), fill: col }, g);
        if (R > 0.005) el('path', { d: halfFill(0, 0, r, R, 1), fill: col }, g);
        el('line', { x1: 0, y1: -r, x2: 0, y2: r,
                     stroke: TREAT[state.treatment].ocean, 'stroke-width': 1.4, 'stroke-opacity': .9 }, g);
        var apart = LIVE ? /notable|only/.test(compare(ev, state.pair[0], state.pair[1]).kind)
                         : Math.abs(L - R) > 0.25;
        if (apart) {
          el('circle', { class: 'halo', cx: 0, cy: 0, r: r + 4.5,
                         'stroke-width': 1, 'stroke-dasharray': '2 3' }, g);
        }
        var quiet = silent(ev, state.pair[0]) ? 0 : silent(ev, state.pair[1]) ? 1 : -1;
        if (quiet !== -1) unreported = pName(state.pair[quiet]) + ': none';
      }

      var hit = el('circle', { class: 'hit', cx: 0, cy: 0, r: Math.max(r + 10, 17) }, g);
      hit.setAttribute('tabindex', '0');
      hit.setAttribute('role', 'button');
      hit.setAttribute('aria-label', ev.name + ', ' + ev.where + ', ' + sevText(ev));

      el('text', { class: 'name', x: 0, y: -r - 10, 'text-anchor': 'middle' }, g).textContent = ev.name;
      if (unreported) {
        el('text', { class: 'tag', x: 0, y: r + 14, 'text-anchor': 'middle' }, g).textContent = unreported;
      }
    });

    litCountries();
    cullMarkers();
  }

  /* Events that share a place (three on Ukraine, two on Israel) would sit on top
     of each other. Markers that overlap on screen are fanned out on a small ring
     around their common centre, each tied to its true position by a leader line.
     Overlap depends on zoom, so this is redone whenever the zoom changes. */
  function layoutMarkers() {
    var pts = [];
    EVENTS.forEach(function (ev) {
      if (!facing(ev.lon, ev.lat)) return;
      var p = map.project([ev.lon, ev.lat]);
      pts.push({ ev: ev, x: p.x, y: p.y, r: radius(ev) + 3, c: null });
    });
    // group anything that touches, transitively
    var clusters = [];
    pts.forEach(function (a) {
      var mine = null;
      pts.forEach(function (b) {
        if (b === a || !b.c) return;
        if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r) {
          if (!mine) { mine = b.c; mine.push(a); a.c = mine; }
          else if (b.c !== mine) {                       // a bridges two groups
            var other = b.c;
            other.forEach(function (o) { o.c = mine; mine.push(o); });
            clusters.splice(clusters.indexOf(other), 1);
          }
        }
      });
      if (!mine) { a.c = [a]; clusters.push(a.c); }
    });
    var changed = false;
    function set(ev, x, y) {
      var m = marks[ev.id], o = m.off || [0, 0];
      if (Math.abs(o[0] - x) < 0.5 && Math.abs(o[1] - y) < 0.5) return;
      m.off = [x, y]; m.marker.setOffset([x, y]); changed = true;
    }
    var seen = {};
    clusters.forEach(function (c) {
      if (c.length === 1) { seen[c[0].ev.id] = 1; return set(c[0].ev, 0, 0); }
      var cx = 0, cy = 0, girth = 0;
      c.forEach(function (p) { cx += p.x / c.length; cy += p.y / c.length; girth += p.r * 2; });
      var ring = Math.max(girth / (2 * Math.PI), 14);
      // keep each marker on the side of the ring nearest its true position
      c.sort(function (a, b) {
        return (Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)) || (a.ev.id < b.ev.id ? -1 : 1);
      });
      var start = Math.atan2(c[0].y - cy, c[0].x - cx);
      c.forEach(function (p, i) {
        var t = start + i * 2 * Math.PI / c.length;
        seen[p.ev.id] = 1;
        set(p.ev, cx + ring * Math.cos(t) - p.x, cy + ring * Math.sin(t) - p.y);
      });
    });
    EVENTS.forEach(function (ev) { if (!seen[ev.id]) set(ev, 0, 0); });
    if (changed) drawMarkers();
  }

  // A marker on the far side of the globe must not be visible, clickable or
  // reachable by Tab; MapLibre's own fade leaves it interactive.
  function cullMarkers() {
    var W = mapEl.clientWidth, H = mapEl.clientHeight;
    for (var k in marks) {
      var m = marks[k], on = facing(m.ev.lon, m.ev.lat);
      m.wrap.style.visibility = on ? '' : 'hidden';
      // and Tab must not land on a marker that is outside the window
      var hit = m.g.querySelector('.hit');
      if (hit) {
        var p = on ? map.project([m.ev.lon, m.ev.lat]) : null;
        hit.setAttribute('tabindex', p && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H ? '0' : '-1');
      }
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
  var lastSpread = 0;
  var live = [];                        // labels on screen: { g, lon, lat }
  var lastPlaced = 0, placedZoom = 0;

  // Carry the placed labels along with the map, without re-deciding which fit.
  function moveLabels() {
    var W = mapEl.clientWidth, H = mapEl.clientHeight;
    for (var i = 0; i < live.length; i++) {
      var l = live[i], p = facing(l.lon, l.lat) ? map.project([l.lon, l.lat]) : null;
      var on = p && p.x > -80 && p.x < W + 80 && p.y > -40 && p.y < H + 40;
      l.g.style.display = on ? '' : 'none';
      if (on) l.g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
    }
  }

  function drawLabels() {
    if (!gLabels) return;
    gLabels.textContent = '';
    live = [];
    lastPlaced = performance.now();
    placedZoom = map.getZoom();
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
      var off = marks[ev.id].off || [0, 0];
      p = { x: p.x + off[0], y: p.y + off[1] };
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
      // drawn around its own origin and positioned by the group, so moveLabels
      // can carry it with the map by changing one attribute
      var g = el('g', { transform: 'translate(' + p.x + ' ' + p.y + ')' }, gLabels);
      live.push({ g: g, lon: lon, lat: lat });
      var t = el('text', { class: cls, x: 0, y: dot ? size * 1.15 : size * 0.34,
                           'text-anchor': 'middle' }, g);
      t.style.fontSize = size + 'px';
      t.style.strokeWidth = (size * 0.28) + 'px';
      t.textContent = text;
      if (dot === 'claim') {
        var d = size * 0.42;
        el('path', { class: 'claim-pt', d: 'M0 ' + -d + 'l' + d + ' ' + d +
                     'l' + -d + ' ' + d + 'l' + -d + ' ' + -d + 'Z' }, g);
      } else if (dot) el('circle', { class: 'city-dot', cx: 0, cy: 0, r: size * 0.22 }, g);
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

  /* One eased move for every programmatic change of view. flyTo was replaced: it
     zooms out and back in on the way, which reads as a lurch over short hops.

     MapLibre turns any animation into an instant jump when the system asks for
     reduced motion, unless the move is marked essential. A jump is worse here:
     the reader loses track of where the map went. So the move always runs, and
     under reduced motion it is kept short. */
  var gliding = false;
  function glide(opts) {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // longer for a bigger change of scale or a longer trip, so the speed on
    // screen stays about the same instead of a far hop being a blur
    var to = map.project(opts.center), c = map.project(map.getCenter());
    var far = Math.hypot(to.x - c.x, to.y - c.y), dz = Math.abs((opts.zoom == null ? map.getZoom() : opts.zoom) - map.getZoom());
    var ms = Math.max(650, Math.min(1500, 500 + far * 0.45 + dz * 320));
    gliding = true;
    map.easeTo(Object.assign({
      duration: reduce ? Math.min(ms, 450) : ms,
      essential: true,
      easing: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    }, opts));
  }

  /* Framing an event: show the place it is about, not just the dot.

     The frame is the countries the event names, with four conditions, because
     "the whole of every named country" is often the wrong picture:

     1. Mainland only. A country is taken as the one piece of it nearest the
        event, so France does not drag the frame to French Guiana, nor the
        United States to Hawaii.
     2. Participants are not places. A named country whose land is far from the
        event (the United States in talks held in Abu Dhabi) is left out of the
        frame. It stays highlighted; it just does not set the view.
     3. A giant next to a small neighbour contributes only its near side. For
        Estonia and Russia the story is the border, so Russia is cut down to a
        window around the event sized by Estonia, not shown to Vladivostok.
        A country on its own is shown whole unless it is truly vast (Russia,
        Canada), in which case it gets a window around the event too.
     4. The dot is always inside the frame, and the zoom is held between a
        floor and a ceiling so a tiny country is not magnified into blur and a
        vast one does not shrink the map to a globe.

     An event that names no country is framed on its dot, as before. */
  var FAR_KM = 2500;          // beyond this, a named country is a participant
  var WIDE_DEG = 40;          // wider than this beside a neighbour, a country is cut to a window
  var VAST_DEG = 60;          // wider than this, it is cut even when it is the only one
  var boxesByIso = null;

  function countryBoxes(iso) {
    if (!boxesByIso) {
      boxesByIso = {};
      window.PX_GEO.countries.features.forEach(function (f) {
        var g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        boxesByIso[f.properties.iso] = polys.map(function (poly) {
          var b = [180, 90, -180, -90];
          poly[0].forEach(function (c) {
            if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1];
            if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1];
          });
          return b;                                   // [west, south, east, north]
        });
      });
    }
    return boxesByIso[iso] || [];
  }
  function kmFrom(ev, b) {                            // event to the nearest edge of a box
    var lon = Math.max(b[0], Math.min(b[2], ev.lon)), lat = Math.max(b[1], Math.min(b[3], ev.lat));
    var dx = (lon - ev.lon) * Math.cos(ev.lat * Math.PI / 180), dy = lat - ev.lat;
    return Math.hypot(dx, dy) * 111;
  }
  function spanOf(b) {                                // on-the-ground extent, in degrees
    return Math.max((b[2] - b[0]) * Math.cos((b[1] + b[3]) / 2 * Math.PI / 180), b[3] - b[1]);
  }

  function focusBox(ev) {
    var parts = [];
    (ev.iso || []).forEach(function (iso) {
      var best = null;                                // condition 1: the nearest piece
      countryBoxes(iso).forEach(function (b) {
        var d = kmFrom(ev, b);
        if (!best || d < best.km - 1 || (Math.abs(d - best.km) <= 1 && spanOf(b) > spanOf(best.box))) {
          best = { box: b, km: d };
        }
      });
      if (best) parts.push(best);
    });
    if (!parts.length) return null;
    var near = parts.filter(function (p) { return p.km <= FAR_KM; });       // condition 2
    if (!near.length) near = [parts.reduce(function (a, b) { return a.km < b.km ? a : b; })];

    // condition 3: how much of a giant to show is set by its smaller neighbours
    var small = near.filter(function (p) { return spanOf(p.box) <= WIDE_DEG; });
    var reach = 4;
    small.forEach(function (p) { reach = Math.max(reach, spanOf(p.box) * 0.9); });
    if (!small.length) reach = 22;
    var k = Math.cos(ev.lat * Math.PI / 180) || 1;
    var win = [ev.lon - reach / k, ev.lat - reach, ev.lon + reach / k, ev.lat + reach];

    var out = [ev.lon - 1, ev.lat - 1, ev.lon + 1, ev.lat + 1];             // condition 4: the dot
    near.forEach(function (p) {
      var b = p.box;
      var wide = spanOf(b) > (near.length > 1 ? WIDE_DEG : VAST_DEG) ||
                 small.some(function (s) { return spanOf(b) > 3 * spanOf(s.box) && spanOf(b) > 20; });
      if (wide) b = [Math.max(b[0], win[0]), Math.max(b[1], win[1]), Math.min(b[2], win[2]), Math.min(b[3], win[3])];
      if (b[0] >= b[2] || b[1] >= b[3]) return;
      out = [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])];
    });
    return out;
  }

  function frameEvent(ev) {
    var drawerW = byId('drawer').offsetWidth, box = focusBox(ev);
    if (!box) {
      // offset left so the drawer does not cover the event; never zoom back out
      // of a view the reader has already zoomed into
      return glide({ center: [ev.lon, ev.lat], zoom: Math.max(map.getZoom(), 3.6), offset: [-drawerW / 2, 0] });
    }
    // fit the box into what is left of the stage beside the drawer and under the toolbar
    var pad = { top: 70, bottom: 96, left: 40, right: drawerW + 40 };
    var cam = map.cameraForBounds([[box[0], box[1]], [box[2], box[3]]], { padding: pad });
    var zoom = Math.max(Math.max(WORLD.zoom + 0.6, 2.4), Math.min(5.4, cam ? cam.zoom : 3.6));
    glide({ center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], zoom: zoom,
            offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2] });
  }

  /* The whole-globe view turns slowly: on load, and again whenever the reader
     zooms back out to it. Anything the reader does stops it at once (a click,
     a scroll, a key, a touch), and it does not restart until they leave that
     view and come back, so it never moves under someone who is reading it. */
  var spinning = false, wasWorld = true;
  function spin() {
    if (spinning) return;
    var DEG_PER_SEC = 1.5, last = performance.now();
    spinning = true;
    function stop() {
      if (!spinning) return;
      spinning = false;
      wasWorld = isWorldView();
      setTimeout(function () { layoutMarkers(); drawLabels(); updateViewButton(); }, 0);
      ['pointerdown', 'wheel', 'keydown', 'touchstart'].forEach(function (t) {
        document.removeEventListener(t, stop, true);
      });
    }
    ['pointerdown', 'wheel', 'keydown', 'touchstart'].forEach(function (t) {
      document.addEventListener(t, stop, { capture: true, passive: true });
    });
    (function turn(now) {
      if (!spinning) return;
      var c = map.getCenter();
      // a long pause (tab in the background) must not become one big lurch
      map.jumpTo({ center: [c.lng + DEG_PER_SEC * Math.min(now - last, 100) / 1000, c.lat] });
      last = now;
      requestAnimationFrame(turn);
    })(last);
  }

  function isWorldView() { return map.getZoom() < WORLD.zoom + 0.35; }
  function updateViewButton() {
    byId('reset-view').textContent = isWorldView() ? 'Region view' : 'World view';
  }
  // Zoom buttons: for trackpads without a scroll gesture, and for anyone who
  // would rather click. Zooming out as far as it goes lands on the world view.
  function zoomBy(d) {
    var z = Math.max(WORLD.zoom, Math.min(6.5, map.getZoom() + d));
    if (z <= WORLD.zoom + 0.4) return glide({ center: map.getCenter(), zoom: WORLD.zoom });
    glide({ center: map.getCenter(), zoom: z });
  }
  byId('zoom-in').addEventListener('click', function () { zoomBy(1); });
  byId('zoom-out').addEventListener('click', function () { zoomBy(-1); });

  byId('reset-view').addEventListener('click', function () {
    glide(isWorldView() ? { center: START.center, zoom: START.zoom }
                        : { center: WORLD.center, zoom: WORLD.zoom });
  });

  /* ── tooltip ──────────────────────────────────────────────────────── */

  var tip = byId('tip');
  function showTip(ev, clientX, clientY) {
    var S = sev();
    tip.textContent = '';
    tip.appendChild(h('div', 'tip-name', ev.name));
    tip.appendChild(h('div', 'tip-where', ev.where + (scored(ev) ? ' · severity ' + ev.sev + '/5' : '')));
    var rows = h('div', 'tip-rows');
    PERSP.forEach(function (p) {
      var v = ev.cov[p.id], quiet = silent(ev, p.id);
      var row = h('div', 'tip-row' + (quiet ? ' is-blind' : ''));
      row.appendChild(h('span', 'tip-p', p.name));
      var bar = h('span', 'tip-bar');
      var f = h('i');
      f.style.width = Math.max(v * 100, v > 0 ? 2 : 0) + '%';
      f.style.background = quiet ? S[4] : sevCol(ev);
      bar.appendChild(f);
      row.appendChild(bar);
      row.appendChild(h('span', 'tip-val', LIVE ? pct(ev.att[p.id]) : Math.round(v * 100) + ''));
      rows.appendChild(row);
    });
    tip.appendChild(rows);
    if (LIVE) tip.appendChild(h('div', 'tip-note', 'share of each perspective\u2019s output, last ' + LIVE.days + ' days'));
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

  // Contested areas name themselves on hover; a tint alone asks the reader to
  // match a swatch in the key by eye.
  var KIND = { occupied: 'Occupied or annexed', state: 'Partially recognised state',
               breakaway: 'Breakaway', claim: 'Disputed claim', unclaimed: 'Unclaimed' };
  function areaTips() {
    ['bd-area', 'bd-area-occupied'].forEach(function (id) {
      map.on('mousemove', id, function (e) {
        if (!state.disputed || state.hover || !e.features.length) return;
        var p = e.features[0].properties;
        tip.textContent = '';
        tip.appendChild(h('div', 'tip-name', p.n));
        tip.appendChild(h('div', 'tip-where', KIND[p.k] || 'Contested'));
        if (p.note && p.note !== 'null') tip.appendChild(h('div', 'tip-note', p.note));
        tip.classList.add('on');
        var st = byId('stage').getBoundingClientRect(), o = e.originalEvent;
        var x = o.clientX - st.left + 16, y = o.clientY - st.top + 16;
        if (x + tip.offsetWidth > st.width - 8) x = o.clientX - st.left - tip.offsetWidth - 16;
        if (y + tip.offsetHeight > st.height - 8) y = o.clientY - st.top - tip.offsetHeight - 16;
        tip.style.left = Math.max(8, x) + 'px'; tip.style.top = Math.max(8, y) + 'px';
      });
      map.on('mouseleave', id, function () { if (!state.hover) hideTip(); });
    });
  }

  /* ── drawer ───────────────────────────────────────────────────────── */

  var drawer = byId('drawer');
  var dHead = byId('drawer-head');
  var dBody = byId('drawer-body');

  // Where keyboard focus came from when an event was opened by key, so closing
  // puts it back there instead of dropping it at the top of the page.
  var viaKey = false, cameFrom = null, holdFocus = false;
  // The drawer slides in and the dossier is rebuilt when its headlines land, so a
  // single focus() call is lost. Keep trying briefly until it sticks.
  function focusDossier() {
    var tries = 0;
    (function go() {
      var back = dHead.querySelector('button.sort');
      if (!holdFocus || !state.selected) return;
      if (back) { back.focus(); if (document.activeElement === back) return; }
      if (++tries < 10) setTimeout(go, 90);
    })();
  }
  function focusBack() {
    var c = cameFrom; cameFrom = null;
    if (!c) return;
    var el = c.from === 'map' ? marks[c.id] && marks[c.id].g.querySelector('.hit')
                              : dBody.querySelector('.row[data-id="' + c.id + '"]');
    if (el) el.focus();
  }

  function openDrawer(on) {
    if (!on) { holdFocus = false; setTimeout(focusBack, 0); }
    state.drawer = on;
    drawer.classList.toggle('open', on);
    drawer.setAttribute('aria-hidden', String(!on));
    byId('toggle-events').setAttribute('aria-pressed', String(on));
  }

  function renderDrawer() {
    if (state.selected) renderDossier();
    else if (state.view === 'sources') renderSources();
    else renderList();
  }

  // Who is behind the figures: every outlet by perspective, and what has been
  // collected from it. A figure is only as good as the outlets under it.
  function renderSources() {
    drawerHead('Sources', 'The outlets behind the figures');
    dBody.textContent = '';
    PERSP.forEach(function (p) {
      var sect = h('div', 'sect');
      sect.appendChild(h('h3', null, p.name));
      if (!LIVE) { sect.appendChild(h('p', 'src-note', p.outlets)); dBody.appendChild(sect); return; }
      var mine = LIVE.outlets.filter(function (o) { return o.perspective_id === p.id; });
      var list = h('div', 'src');
      mine.forEach(function (o) {
        // nothing published inside the window means the feed is stale or gone
        var stale = !o.newest_article || Date.now() - new Date(o.newest_article) > LIVE.days * 864e5;
        var row = h('div', 'src-row' + (stale ? ' is-zero' : ''));
        var name = h('div', 'src-name', o.name);
        name.appendChild(h('small', null, o.country + ' · ' + (o.funding || 'funding unknown')));
        if (stale) name.appendChild(h('small', 'src-flag', 'not collecting: no article in the last ' + LIVE.days + ' days'));
        row.appendChild(name);
        var n = h('div', 'src-n', String(o.articles));
        n.appendChild(h('small', null, o.articles ? 'articles' : 'none collected'));
        row.appendChild(n);
        var when = o.newest_article
          ? new Date(o.newest_article).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
          : '\u2013';
        var d = h('div', 'src-n', when);
        d.appendChild(h('small', null, 'newest article'));
        row.appendChild(d);
        list.appendChild(row);
      });
      sect.appendChild(list);
      if (mine.length < 3) sect.appendChild(h('p', 'src-note', mine.length + (mine.length === 1 ? ' outlet' : ' outlets') +
        '. Too few to call an absence a blindspot; figures for this perspective rest on ' +
        (mine.length === 1 ? 'a single voice.' : 'two voices.')));
      dBody.appendChild(sect);
    });
    dBody.appendChild(h('p', 'note', LIVE
      ? 'Counts are all articles collected, not only those matched to an event. An outlet whose newest ' +
        'article is old is no longer being collected: its feed is stale or gone.'
      : 'These are the fixture outlet lists. Open the app through the API to see what is actually collected.'));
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
    drawerHead('Tracked events', LIVE ? 'Where attention differs' : 'Where perspectives disagree');

    var search = h('input', 'search');
    search.type = 'search';
    search.placeholder = 'Search events or places';
    search.value = state.query;
    search.setAttribute('aria-label', 'Search events');
    search.addEventListener('input', function () {
      state.query = this.value;
      var atEnd = this.selectionStart === this.value.length;
      drawMarkers(); renderList(); updateStatus();
      var s = dHead.querySelector('.search');
      if (s) { s.focus(); if (atEnd) s.setSelectionRange(s.value.length, s.value.length); }
    });
    dHead.appendChild(search);

    var sorts = h('div', 'sorts');
    [['divergence', LIVE ? (isCompare() ? 'Difference' : 'Attention') : 'Divergence'], ['severity', 'Severity'], ['name', 'A–Z']].forEach(function (s) {
      var b = h('button', 'sort', s[1]);
      b.setAttribute('aria-pressed', String(state.sort === s[0]));
      b.addEventListener('click', function () { state.sort = s[0]; renderList(); });
      sorts.appendChild(b);
    });
    dHead.appendChild(sorts);

    dBody.textContent = '';
    if (!list.length) {
      dBody.appendChild(h('p', 'empty', !state.blindOnly ? 'No event matches that search.'
        : LIVE ? 'No tracked event went unreported by ' +
                 names(PERSP.filter(function (p) { return inView().indexOf(p.id) !== -1; })) + ' outlets.'
               : 'Every tracked event is being reported by every perspective.'));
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
      // map ink is near-white; on the pale drawer an unscored swatch takes the text colour
      var col = scored(ev) ? sevCol(ev) : 'currentColor';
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
      var bl = quietList(ev);
      if (bl.length) {
        mid.appendChild(h('span', 'row-blind', LIVE ? 'unreported: ' + names(bl)
          : bl.length + (bl.length > 1 ? ' blindspots' : ' blindspot')));
      }
      row.appendChild(mid);

      var metric = h('span', 'row-metric');
      if (state.sort === 'severity') {
        metric.appendChild(document.createTextNode(scored(ev) ? ev.sev + '/5' : '–'));
        metric.appendChild(h('small', null, 'severity'));
      } else {
        var m = rowMetric(ev);
        metric.appendChild(document.createTextNode(m[0]));
        metric.appendChild(h('small', null, m[1]));
      }
      row.appendChild(metric);

      // a click with no pointer detail came from the keyboard
      row.addEventListener('click', function (e) { viaKey = e.detail === 0; select(ev.id); });
      row.addEventListener('mouseenter', function () { setHover(ev.id); });
      row.addEventListener('mouseleave', function () { setHover(null); });
      dBody.appendChild(row);
    });

    dBody.appendChild(h('p', 'note',
      'Gap is the widest difference in coverage between any two perspectives. ' +
      (LIVE ? 'Attention is the share of a perspective\u2019s output given to an event in the last ' + LIVE.days +
              ' days. \u201c2.6\u00d7 more Western\u201d means Western outlets gave it 2.6 times the attention. ' +
              'Articles are matched by keyword, so some are false hits.'
            : 'All figures here are prototype fixtures, not measured data.')));
  }

  // The list's right-hand figure. In compare mode it says how the two
  // perspectives in view differ; in single mode, how much attention the one got.
  function rowMetric(ev) {
    if (!LIVE) return [String(Math.round(divergence(ev) * 100)), 'gap'];
    if (!isCompare()) return [pct(ev.att[state.single]), 'of output'];
    var c = compare(ev, state.pair[0], state.pair[1]);
    if (c.kind === 'unknown') return ['\u2013', 'no data'];
    if (c.kind === 'neither') return ['\u2013', 'neither'];
    if (c.kind === 'thin') return ['\u2013', 'too few'];
    if (c.kind === 'only') return ['only', pName(c.more)];
    if (c.kind === 'similar') return ['\u2248', 'similar'];
    return [c.ratio.toFixed(1) + '\u00d7', 'more ' + pName(c.more)];
  }

  // One plain sentence on what the two perspectives in view did with the event.
  function verdict(ev) {
    var a = state.pair[0], b = state.pair[1], c = compare(ev, a, b);
    var A = pName(a), B = pName(b);
    if (c.kind === 'unknown') return 'One of ' + A + ' and ' + B + ' has no collecting outlet, so they cannot be compared.';
    if (c.kind === 'neither') return 'Neither ' + A + ' nor ' + B + ' outlets carried this.';
    if (c.kind === 'thin') return 'Too few articles from ' + A + ' and ' + B + ' outlets to compare them: ' +
      (ev.groups[a].articles + ev.groups[b].articles) + ' between them.';
    var more = pName(c.more), less = c.more === a ? B : A;
    if (c.kind === 'only') return 'Of ' + A + ' and ' + B + ' outlets, only ' + more + ' ones carried this (' + pct(c.hi) + ' of their output).';
    if (c.kind === 'similar') return A + ' and ' + B + ' outlets gave this similar attention (' + pct(ev.att[a]) + ' and ' + pct(ev.att[b]) + ' of their output).';
    return more + ' outlets gave this ' + c.ratio.toFixed(1) + ' times the attention ' + less + ' outlets did (' +
           pct(c.hi) + ' of their output against ' + pct(c.lo) + ').';
  }

  // Attention per perspective: the figure, the outlets behind it by name, and
  // when the articles ran. Outlet detail and the timeline arrive with the
  // headlines, the first time the event is opened.
  function attentionSection(sect, ev) {
    sect.appendChild(h('h3', null, 'Attention by perspective'));
    if (isCompare()) sect.appendChild(h('p', 'verdict', verdict(ev)));
    var top = 0;
    PERSP.forEach(function (p) { top = Math.max(top, ev.att[p.id] || 0); });
    var groups = (ev.detail || ev).groups, tl = ev.detail && ev.detail.timeline;
    var peak = 1;
    if (tl) for (var k in tl.series) peak = Math.max(peak, Math.max.apply(null, tl.series[k]));

    var wrap = h('div', 'att');
    PERSP.forEach(function (p) {
      var g = groups[p.id], v = ev.att[p.id];
      var inView = isCompare() ? state.pair.indexOf(p.id) !== -1 : state.single === p.id;
      var row = h('div', 'att-row' + (silent(ev, p.id) ? ' is-quiet' : '') + (inView ? ' in-view' : ''));

      var head = h('div', 'att-head');
      head.appendChild(h('span', 'att-name', p.name));
      head.appendChild(h('span', 'att-count', g.live ? g.covering + ' of ' + g.live + ' outlets' : 'not collecting'));
      head.appendChild(h('span', 'att-val', pct(v)));
      row.appendChild(head);

      var tr = h('span', 'bar-track'), f = h('span', 'bar-fill');
      f.style.width = (top && v ? Math.max(v / top * 100, 1.5) : 0) + '%';
      tr.appendChild(f); row.appendChild(tr);

      if (g.outlets) {
        var outs = h('div', 'att-outlets');
        g.outlets.forEach(function (o) {
          var chip = h('span', 'att-outlet' + (o.articles ? '' : ' is-zero'),
                       o.name + (o.live ? ' ' + o.articles : ''));
          chip.title = o.live ? o.articles + ' of ' + o.of + ' articles (' + pct(o.share) + ' of its output)'
                              : 'No articles collected from this outlet in the window';
          if (!o.live) chip.appendChild(h('small', null, ' not collecting'));
          outs.appendChild(chip);
        });
        row.appendChild(outs);
      }
      if (tl) {
        var s = document.createElementNS(NS, 'svg'), n = tl.days.length, series = tl.series[p.id] || [];
        s.setAttribute('class', 'att-spark'); s.setAttribute('viewBox', '0 0 ' + n * 4 + ' 16');
        s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true');
        series.forEach(function (c, i) {
          if (c) el('rect', { x: i * 4, y: 16 - Math.max(c / peak * 16, 1.5), width: 3,
                              height: Math.max(c / peak * 16, 1.5) }, s);
        });
        row.appendChild(s);
      }
      wrap.appendChild(row);
    });
    sect.appendChild(wrap);
    if (tl) {
      var ax = h('div', 'att-axis');
      var d = function (iso) { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
      ax.appendChild(h('span', null, d(tl.days[0])));
      ax.appendChild(h('span', null, 'articles per day'));
      ax.appendChild(h('span', null, d(tl.days[tl.days.length - 1])));
      sect.appendChild(ax);
    }
    sect.appendChild(h('p', 'att-note', 'Attention is an outlet\u2019s articles on this event as a share of everything it ' +
      'published in the last ' + LIVE.days + ' days, averaged across a perspective\u2019s outlets. A difference is called ' +
      'one only at ' + LIVE.rules.notable_ratio + ' times or more.'));
  }

  function renderDossier() {
    var ev = eventById(state.selected);
    if (!ev) { state.selected = null; return renderList(); }
    // the dossier is rebuilt when its headlines arrive; keep the reader's place
    if (drawer.contains(document.activeElement)) holdFocus = true;
    if (holdFocus) setTimeout(focusDossier, 0);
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
    if (LIVE) {
      var src = h('button', 'linklike', 'Which outlets are collected?');
      src.addEventListener('click', function () { state.selected = null; state.view = null; showView('sources'); });
      s1.appendChild(src);
    }
    var sv = h('div', 'sev-line');
    var dot = h('span', 'sev-dot'); dot.style.background = sevCol(ev);
    if (scored(ev)) sv.appendChild(dot);
    sv.appendChild(h('span', 'sev-text', scored(ev) ? 'Severity ' + ev.sev + ' of 5' : 'Severity not scored yet'));
    if (scored(ev)) {                      // nothing to explain until there is a score
      var m = h('a', 'method', 'How this is scored'); m.href = '#';
      m.addEventListener('click', function (e) { e.preventDefault(); });
      sv.appendChild(m);
    }
    s1.appendChild(sv);
    dBody.appendChild(s1);

    var s2 = h('div', 'sect');
    if (LIVE) attentionSection(s2, ev); else {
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
    }
    var bl = blindList(ev);
    if (bl.length) {
      var box = h('div', 'blindspot');
      box.appendChild(h('b', null, 'Blindspot. '));
      var who = bl.map(function (p) { return p.name; }).join(', ');
      box.appendChild(document.createTextNode(LIVE
        ? 'No ' + who + ' outlet carried this, though ' +
          bl.map(function (p) { return ev.groups[p.id].live + ' are collecting'; }).join(' and ') +
          ' and outlets in ' + PERSP.filter(function (p) { return ev.groups[p.id].covering; }).length +
          ' other perspectives did. Absence of coverage is a finding, not missing data.'
        : (scored(ev) ? 'A severity ' + ev.sev + ' event' : 'An event') + ' that ' + who +
          (bl.length > 1 ? ' media are' : ' media is') +
          ' effectively not reporting. Absence of coverage is a finding, not missing data.'));
      s2.appendChild(box);
    }
    if (LIVE) {
      quietList(ev).filter(function (p) { return bl.indexOf(p) === -1; }).forEach(function (p) {
        var n = ev.groups[p.id].live;
        s2.appendChild(h('p', 'att-note', 'No ' + p.name + ' outlet carried this. With ' + plural(n, 'outlet') +
          ' collecting, that is a fact about ' + (n === 1 ? 'that outlet' : 'those outlets') +
          ', and too few to call a blindspot.'));
      });
    }
    dBody.appendChild(s2);

    var s3 = h('div', 'sect');
    s3.appendChild(h('h3', null, 'How each perspective frames it'));
    if (ev.frame) {
      var fr = h('div', 'frames');
      PERSP.forEach(function (p) {
        var it = h('div', 'frame-item' + (ev.cov[p.id] <= BLIND ? ' is-blind' : ''));
        it.appendChild(h('span', 'frame-name', p.name));
        it.appendChild(h('span', 'frame-text', ev.frame[p.id]));
        fr.appendChild(it);
      });
      s3.appendChild(fr);
    } else {
      s3.appendChild(h('p', 'empty', 'Framing analysis is not built yet. This section will compare how each ' +
        'perspective\u2019s articles describe the event, scored by the model council.'));
    }
    dBody.appendChild(s3);

    var s4 = h('div', 'sect');
    s4.appendChild(h('h3', null, 'Recent coverage'));
    var arts = h('div', 'arts');
    if (!ev.articles) {
      // live events fetch their headlines the first time they are opened
      arts.appendChild(h('p', 'empty', 'Loading headlines\u2026'));
      // the headlines usually arrive mid-glide; rebuilding the dossier then
      // would stutter the map, so wait for it to land
      LIVE.headlines(ev, function () {
        var show = function () { if (state.selected === ev.id) renderDossier(); };
        if (map.isMoving()) map.once('moveend', show); else show();
      });
    } else if (!ev.articles.length) {
      arts.appendChild(h('p', 'empty', 'No matching articles in the last ' + LIVE.days + ' days.'));
    }
    (ev.articles || []).forEach(function (a) {
      var art = h('div', 'art');
      if (a.url) {
        var link = h('a', 'art-h', a.h);
        link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        art.appendChild(link);
      } else art.appendChild(h('div', 'art-h', a.h));
      var mm = h('div', 'art-m');
      mm.appendChild(h('span', null, a.o));
      mm.appendChild(h('span', null, pName(a.p)));
      mm.appendChild(h('span', null, LIVE ? shortDate(a.d) : a.d));
      art.appendChild(mm);
      arts.appendChild(art);
    });
    s4.appendChild(arts);
    dBody.appendChild(s4);

    dBody.appendChild(h('p', 'note',
      LIVE ? 'Headlines link to the outlet\u2019s own page. Attention is measured from collected articles; ' +
             'matching is by keyword and includes some false hits.'
           : 'Framing summaries and coverage figures are prototype fixtures. In the built ' +
             'system each would carry a confidence value and a link to its sources.'));
  }

  /* ── selection + hover ────────────────────────────────────────────── */

  function select(id, fly) {
    var was = state.selected, fromList = !was && state.drawer && state.view === 'events';
    state.selected = id;
    if (id) state.view = 'events';
    drawMarkers();
    if (id) openDrawer(true);
    renderDrawer();
    updateStatus();
    if (id && viaKey) {
      cameFrom = { id: id, from: fromList ? 'list' : 'map' };
      holdFocus = true;
      focusDossier();
    } else if (!id) {
      holdFocus = false;
      setHover(null); hideTip();              // no name left hanging over a closed event
      focusBack();
    }
    viaKey = false;
    // Start the move only once the drawer has been built and painted. Doing
    // both in the same frame made the animation drop its first frames.
    if (id && fly !== false) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { if (state.selected === id) frameEvent(eventById(id)); });
      });
    }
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
      viaKey = true;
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
      b.title = p.outlets + (isCompare() ? (on ? '\nClick to swap sides.' : '\nClick to put this on the right.') : '');
      if (isCompare() && on) b.appendChild(h('span', 'side', state.pair[0] === p.id ? 'LEFT' : 'RIGHT'));
      b.addEventListener('click', function () {
        if (!isCompare()) state.single = p.id;
        else {
          var i = state.pair.indexOf(p.id);
          if (i === -1) state.pair = [state.pair[0], p.id];
          else state.pair = [state.pair[1], state.pair[0]];     // either chosen side swaps them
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
    var anyScored = EVENTS.some(scored);
    byId('sev-key').hidden = !anyScored;
    byId('sev-none').hidden = anyScored;
    for (var i = 1; i <= 5; i++) {
      var b = h('i'); b.style.background = S[i]; b.title = 'Severity ' + i;
      ramp.appendChild(b);
    }
    var ex = byId('legend-example');
    ex.textContent = '';
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 40 40'); s.setAttribute('width', '40'); s.setAttribute('height', '40');
    var col = anyScored ? S[4] : TREAT[state.treatment].ink;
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
      ? (LIVE ? 'Fuller disc = more attention' : 'Fuller disc = more coverage')
      : 'Left ' + LN + '  ·  right ' + RN;
    var body = LIVE ? (encoding() === 'fill'
      ? 'Fill: share of ' + pName(state.single) + ' output on the event; full is ' + pct(LIVE.maxAtt) +
        '. Size: articles overall.'
      : 'Each half: that side\u2019s share of output on the event; a full half is ' + pct(LIVE.maxAtt) +
        ', the most any side gave any event. Dashed ring: ' + LIVE.rules.notable_ratio +
        '\u00d7 apart or more. Size: articles overall.')
      : encoding() === 'fill'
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
    var blind = list.filter(function (e) { return quietList(e).length; }).length;
    var when = LIVE && LIVE.lastIngest
      ? ' · collected ' + new Date(LIVE.lastIngest).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
      : '';
    byId('status').textContent = plural(list.length, 'event') + ' · ' + blind +
      (LIVE ? ' unreported by a side in view' : ' with a blindspot') + when +
      (window.PX_SAMPLE ? ' · SAMPLE DATA: the live data could not be loaded' : '');
    byId('toggle-events').textContent = 'Events (' + list.length + ')';
    // a filter that is still on after the panel closes must say so on the map
    var q = state.query.trim(), clear = byId('clear-filter');
    clear.hidden = !q && !state.blindOnly;
    clear.textContent = 'Showing ' + [q ? '\u201c' + q + '\u201d' : '', state.blindOnly ? 'unreported only' : '']
      .filter(Boolean).join(', ') + '  \u2715';
  }

  function showView(view) {
    if (state.drawer && !state.selected && state.view === view) return openDrawer(false);
    state.view = view; state.selected = null;
    renderDrawer(); openDrawer(true); drawMarkers();
  }
  byId('toggle-events').addEventListener('click', function () { showView('events'); });
  byId('rail-events').addEventListener('click', function () { showView('events'); });
  byId('rail-sources').addEventListener('click', function () { showView('sources'); });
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

    // land tone and terrain: map settings, kept in state and applied to layers
    [['pick-land', 'land', applyLand, [['flat', 'Flat'], ['tonal', 'Tonal']]],
     ['pick-relief', 'relief', applyRelief, [['off', 'None'], ['shade', 'Shaded'], ['natural', 'Natural colour']]]
    ].forEach(function (cfg) {
      var wrap = byId(cfg[0]); wrap.textContent = '';
      cfg[3].forEach(function (o) {
        var b = h('button', null, o[1]);
        b.setAttribute('aria-pressed', String(state[cfg[1]] === o[0]));
        b.addEventListener('click', function () {
          cfg[2](o[0]);
          Array.prototype.forEach.call(wrap.children, function (c) {
            c.setAttribute('aria-pressed', String(c === b));
          });
        });
        wrap.appendChild(b);
      });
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

  byId('clear-filter').addEventListener('click', function () {
    state.query = ''; state.blindOnly = false;
    byId('blind-only').setAttribute('aria-pressed', 'false');
    drawMarkers(); renderDrawer(); updateStatus();
  });
  if (LIVE) byId('blind-only').textContent = 'Unreported';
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
    if (axis === 'disputed') applyDisputedStyle(key);
    if (axis === 'land') applyLand(key);
    if (axis === 'relief') applyRelief(key);
    if (axis !== 'disputed') buildDisplay();     // keep the Display panel in step
    drawMarkers(); renderDrawer(); updateStatus();
  }

  /* ── boot ─────────────────────────────────────────────────────────── */

  buildMap();
  // Layers cannot be painted until the style has loaded.
  map.on('load', function () {
    if (LAB.get('type')) document.documentElement.setAttribute('data-type', LAB.get('type'));
    if (LAB.get('disputed')) state.disputedStyle = LAB.get('disputed');
    if (LAB.get('land')) state.land = LAB.get('land');
    if (LAB.get('relief')) state.relief = LAB.get('relief');
    applyTreatment(state.treatment, 'boot');
    buildDisplay();
    renderPersp();
    renderDrawer();
    updateStatus();
    updateViewButton();
    LAB.mount(byId('lab'), byId('toast'), applyOption);
    areaTips();
    // The key opens by itself once, on a first visit, because the markers cannot
    // be read without it. After that it stays out of the way until asked for.
    try {
      if (!localStorage.getItem('parallaxis.key.seen')) {
        localStorage.setItem('parallaxis.key.seen', '1');
        byId('legend-toggle').click();
      }
    } catch (e) {}
    spin();
  });
})();
