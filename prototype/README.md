# Parallaxis — interface prototype

A working shell for the map-first interface, with a built-in **design lab** for
comparing and scoring the open design decisions. No framework and no build step.
The map is MapLibre GL JS, vendored in `vendor/`, so there is no CDN, tile server
or API key either.

```
open index.html
```

Or serve it, which you'll want once real data arrives:

```
python3 -m http.server 8000     # then localhost:8000/prototype/
```

## Design lab — score the options

Open it with the flask icon at the bottom of the left rail.

Four axes are still undecided, and each one is switchable. Pick an option to see
it applied live, give it a score out of 100, and add a note. Everything saves to
`localStorage` as you type.

**It runs in rounds.** Round 1 is baked in from the first scoring pass, so the lab
opens on round 2 with every previous score visible. Each option shows a tag —
`R1 75` with a `▲ +13` delta once you score it, or `NEW`, or `R1 60 replaced` —
followed by a line saying exactly what changed since you last looked at it. The
note field shows your previous note as its placeholder.

`‹ ›` moves between rounds. **New round** closes the current one and opens the
next, keeping everything before it. **Copy** exports a Markdown table with every
round side by side and a Δ column.

Deltas only appear where a design was genuinely carried forward and refined. A
score in parentheses belonged to a different option that previously held the
slot, and a dash means the option did not exist that round — so an improvement
is never claimed by comparing two unrelated designs that share a letter.

| Axis | Options |
|---|---|
| Map treatment | A High contrast · B Nautical chart · C Bathymetric · D Survey blueprint |
| Type pairing | A Cartographic · B Editorial · C Technical |
| Contested boundaries | Rose dashed · Neutral dashed · Strong rose |

Marker encoding and density are no longer scored — see the round 2 notes below.
Type is still scored because the question is which should be the *default*; it is
switchable at runtime either way.

### What round 3 changed

- **Graticule removed entirely.** The line through India was a stale constant
  drawing at 20.2°N under an "equator" label, left over from an earlier viewBox.
  Lat/long can return later as a properly projected layer.
- **Map treatment closed as a question.** All four ship as user-selectable themes
  under `Display`, with Bathymetric as the default.
- **Contested boundaries** from Natural Earth's own classification: dashed for
  disputed claims, dotted for lines of control. Deliberately secondary to settled
  borders — drawing a line where one state says there is a border and another
  says there is not is itself a claim.
- **Survey blueprint has no ocean depth at all** and no rivers.

### What round 2 changed

- **Place labels.** Country names appear once zoomed past a threshold, cities and
  capitals deeper in. Long names use a conventional short form at low zoom — UAE,
  DRC, AFGH., BANGL. — and expand to the full name once there is room. Only real
  abbreviations are in the table; inventing one would teach a name that does not
  exist. `Labels` toggles the whole layer.
- Placement is greedy: candidates are walked in priority order (polygon area for
  countries, label rank for cities) and any whose box overlaps one already placed
  is dropped. Tracked events claim their space first, so a label can never cover
  a marker or a selected event's name.

- **Graticule off by default**, with a `Grid` toggle. It was disliked on three of
  the four treatments, so it stopped being scenery and became an option.
- **The bathymetry inconsistency was a real bug.** A whole depth layer was drawn
  as one path with `fill-rule: evenodd`, so overlapping features cancelled each
  other out — the 2000 m layer alone has 202 features and 3839 interior rings.
  It is now one path per sounding, and five depth bands instead of three.
- **Marker encoding is closed as a question.** "Both split and fill could be used,
  for each respective mode" is right: split disc when comparing two perspectives,
  fill level when viewing one. The mode picks it. Concentric fell 50 → 40, cut.
- **Type and density are runtime settings** under `Display`, not lab-only.
- **Nautical chart's ocean pulled right back**, contours cut from five levels to
  three. **Survey blueprint decluttered**: two contours instead of five, rivers
  dropped, coastlines muted.

### What the first scoring round changed

- **Geometry went from 110m to 50m.** "Borders are way too imprecise, same with
  coastlines" was a data problem, not a styling one. Coastlines, lakes and rivers
  now resolve when zoomed, which is most of what made the old map look generic.
- **Region-first stopped being an option.** It scored highest (80) but it is a
  behaviour, not a palette — it borrowed treatment A's colours. Every treatment
  now opens zoomed into a region, and `World view` zooms out.
- **That freed the fourth slot** for Survey blueprint, which is the direct answer
  to "generic" appearing twice in the notes.
- **Terrain depth became Bathymetric.** "I like the direction, but not executed
  well" was right: it was fabricated turbulence noise, which washed the land out
  at zoom. It now uses Natural Earth's real 10m bathymetry — three measured depth
  bands stepping off the shelf. Land relief would need raster elevation data and
  is not attempted rather than faked.
- **The marker key is open by default and names the actual perspectives**, after
  "a bit hard to understand what exactly the fill bars mean".
- **Density stays a user setting.** Both options scored 90 with "both are good to
  have", so it is a preference to ship, not a decision to close.

**JSON** downloads the full round history, which is the file to keep if you want
the scoring trail in the dissertation appendix.

The severity ramp changes with the map treatment on purpose: the pale end of the
dark-ground ramp is close to invisible against the Nautical chart's light land.
The palette is not ground-agnostic, and that is worth keeping as a finding.

## What the interface demonstrates

The map is full-bleed and everything else floats over it. Detail arrives as a
drawer that dismisses, so the map is never permanently boxed in.

- **Perspective picker** (top left) — collapsed to a summary; click to expand the
  five perspectives. In compare mode, clicking an already-selected perspective
  swaps which side of the marker it occupies, which is how the interface shows
  that the left/right assignment carries no meaning.
- **Events** (top right) — opens the ranked list. Default sort is how much the
  perspectives disagree, not reverse chronology.
- **Blindspots** — filters to events some perspective is ignoring. First-class
  control, because that is the platform's actual thesis.
- **Hover any marker** for a tooltip with all five coverage figures, so the
  encoding explains itself without consulting the legend.
- **Labels / Disputed** (top right) toggle place names and contested boundaries.
- **Display** (top right) switches type pairing and density at runtime.
- **Marker key** (bottom left) is open by default and names the two perspectives
  currently on the map, with a worked example of the encoding. `Hide key`
  collapses it once you no longer need it.
- **Event dossier** — coverage bars, an explicit blindspot callout, how each
  perspective frames the event, and recent articles with outlet and date.
- Opens zoomed into a region; `World view` pulls back to the whole globe and
  back. Drag to turn the globe, wheel to zoom; the globe eases into Mercator as
  you zoom in. Selecting an event flies to it, lights its country, and biases
  the framing left so the drawer doesn't cover it. Events on the far side of
  the globe are hidden, not faded, so they cannot be clicked through the planet. Tab moves between events, Enter opens, Escape closes.

## Structure

```
index.html              markup and page shell
css/tokens.css          colour, type and space tokens (mirrors ui-design.md)
css/type.css            the three type pairings
css/app.css             layout and components
css/fonts.css           @font-face declarations
fonts/                  self-hosted woff2, latin subset
vendor/                 MapLibre GL JS 5.24.1 (BSD-3-Clause), unmodified
tools/build-geo.py      regenerates geo.js and disputed.js from Natural Earth
tools/build-relief.py   regenerates relief.js from Natural Earth's relief rasters
js/geo.js               Natural Earth as lon/lat GeoJSON, generated: 50m admin-0
                        borders, 50m lakes and rivers, 10m bathymetry in five
                        depth bands
js/labels.js            label anchors (lon/lat), cities, conventional short forms
js/disputed.js          contested boundary segments, classed by Natural Earth
js/relief.js            terrain relief images for the lab's Terrain option (about 6 MB)
js/map-treatments.js    the four map treatments
js/data.js              event fixtures — the only file with invented content
js/lab-rounds.js        round 1 and 2 baselines, kept verbatim
js/lab.js               design lab: options, rounds, scoring, export
js/app.js               rendering and interaction
```

Change a colour or type size in `tokens.css` or `type.css`, not in `app.css`.
Map colours live in `map-treatments.js`; `app.js` applies them as MapLibre paint
properties, plus a few custom properties for the markers and labels.

The base map is MapLibre layers drawn from the GeoJSON in `geo.js`. Markers and
place labels are our own SVG, positioned through the map: MapLibre's native
labels would need the fonts converted to its glyph format and would not follow
the three switchable type pairings.

To rebuild the geometry (needs Node for mapshaper, fetched through `npx`):

```
python3 tools/build-geo.py
```

MapLibre is pinned to 5.x on purpose. Version 6 ships as ES modules only, which
a browser will not load from `file://`, so opening `index.html` directly would
stop working.

## What is real and what is not

**Real:** map geometry (Natural Earth 50m admin-0 boundaries, 50m lakes and
rivers, 10m bathymetry simplified with mapshaper; unprojected and uncropped, so
the poles are there for the globe), the interaction model, the visual system.

**Invented:** every coverage figure, framing summary and article headline in
`js/data.js`. Hand-written stand-ins shaped like eventual pipeline output.
Nothing is measured, and the UI says so in both drawer states — don't screenshot
it as a result.

## Not built yet

Only the map section works; the rhetoric analyser, verification engine and
trackers are greyed stubs in the rail. There is no backend, no clustering, no
NLP. This is the interface layer, built so the design decisions can be judged
before any pipeline exists.

## Known gaps

- Perspective set is the provisional five from the April planning docs, which the
  scope review flagged as not final.
- Severity is a fixture integer, not the composite score in `../scope-decisions.md`.
- Framing summaries carry no confidence values yet; the design requires them.
- Marker collision is unhandled — events closer than roughly 40px will overlap.
- Contested territories start from Natural Earth's list and are under review in
  `tools/disputed-areas.csv`. Rows marked "drop" are left off the map, and the
  `category` column sorts the rest into five kinds, each drawn differently:
  occupied or annexed (hatched), partially recognised state (light tint; 10 or
  more UN members recognise it), breakaway (stronger tint; fewer than 10),
  disputed claim (faint tint, dotted outline) and unclaimed (grey; Bir Tawil,
  which neither Egypt nor Sudan claims). The recognition counts
  in `un_recognitions` are from memory. The categories
  and reasons in that file are a draft and have not been checked against sources.
- The rule for contested land: follow the UN position where one exists (General
  Assembly or Security Council resolutions, the list of Non-Self-Governing
  Territories), otherwise show effective control. The base map shows status,
  meaning who is recognised and what is claimed. It does not show moving
  lines of military control, so it has no front line in Ukraine, no line for
  the part of eastern Somaliland lost since 2023 (Las Anod and the area
  around it), and no rebel-held zones inside undisputed states such as
  Myanmar or Sudan. No open, current data exists for those lines, and they
  belong to the events layer rather than the base map.
- Areas only in Natural Earth's 10m set get a tint cut to the drawn coastline
  and no outline. Five island disputes too small for the 50m coastline
  (Spratlys, Paracels, Scarborough Shoal, Senkaku / Diaoyu, Chagos) are drawn
  as a diamond and a name; other islets are not drawn.
- Natural Earth draws de facto control, so its Crimea is inside Russia. The
  build moves it inside Ukraine's border and marks it occupied.
- Natural Earth's outdated Donetsk and Luhansk "People's Republics" are replaced
  by the four oblasts Russia declared annexed in 2022, shown whole and labelled
  occupied. That marks the claim, not the front line: parts of Zaporizhzhia and
  Kherson are held by Ukraine. Artsakh, dissolved in 2024, is dropped.
- Rivers are hidden until you zoom in past the region view, because at that
  scale a thin river line reads as a border.
- Country names no longer appear as a hover tooltip on the land itself; the
  label layer is the only place they show.
- The poles are flat fills. MapLibre cannot draw past 85.05° (the Web Mercator
  limit), so land is cut at 85°S and closed with a land band, and ocean depth is
  cut at 84.5°N and closed in the 3000 m tone. Depth detail north of that, such
  as the Lomonosov Ridge, is not shown. See the comments in `tools/build-geo.py`.
- Label anchors were converted from the old projected plate, not recomputed, so
  nothing above 78°N or below 56°S has a label.
- No land relief. Doing it honestly needs raster elevation data; the previous
  procedural-noise version is removed rather than tuned.
- The rail keeps the document theme even under the Nautical chart treatment, so a
  light map can sit beside dark chrome. Deliberate, but worth scoring.
- Survey blueprint has no land fill, so land and sea are told apart only by
  coastline. Authentic to the reference, but scores will show if it costs too
  much legibility.
