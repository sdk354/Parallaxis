#!/usr/bin/env python3
"""Build js/geo.js and js/disputed.js from Natural Earth.

    python3 tools/build-geo.py            # from prototype/

Downloads the source layers once into tools/.cache/ (git-ignored), simplifies
them with mapshaper (run through npx, so Node is required) and writes plain
GeoJSON wrapped in a window global, so the page still needs no fetch().

Coordinates are lon/lat. MapLibre does the projecting; nothing here is
pre-projected or cropped, so the poles are present for the globe view.
"""
import csv
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / '.cache'
BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'

# depth in metres -> Natural Earth 10m bathymetry layer, shallow to deep
BATHY = [(200, 'K_200'), (1000, 'J_1000'), (2000, 'I_2000'), (3000, 'H_3000'), (4000, 'G_4000')]

DISPUTED = ('Disputed', 'Claim boundary', 'Breakaway', 'Unrecognized')
CONTROL = ('Line of control', 'Reference line', 'Indefinite', 'Indeterminant frontier')


def source(name):
    CACHE.mkdir(exist_ok=True)
    path = CACHE / (name + '.geojson')
    if not path.exists():
        print('  fetching', name)
        urllib.request.urlretrieve(BASE + name + '.geojson', path)
    return path


def shape(name, *commands):
    """Run a layer through mapshaper and return the resulting FeatureCollection."""
    out = CACHE / (name + '.out.json')
    out.unlink(missing_ok=True)
    mapshaper(source(name), *commands, '-o', 'precision=0.01', 'format=geojson', 'force', out)
    # mapshaper writes nothing when a filter leaves a layer empty
    return json.loads(out.read_text()) if out.exists() else {'type': 'FeatureCollection', 'features': []}


def mapshaper(*args):
    subprocess.run(['npx', '--yes', 'mapshaper@0.7.101', *map(str, args)], check=True, capture_output=True)


COUNTRIES = 'ne_50m_admin_0_countries'
AREAS_50M = 'ne_50m_admin_0_breakaway_disputed_areas'
CRIMEA_FIXED = 'countries-crimea-in-ukraine'


def crimea_in_ukraine():
    """Natural Earth draws de facto control, so Crimea sits inside Russia behind a
    solid international border. No international body recognises that; the map
    follows the recognised border and marks Crimea as occupied instead. Cut
    Crimea out of Russia, join it to Ukraine, and save the result as a source
    layer so the country fills and the border linework both come from it."""
    crimea, erased, pair, joined = (CACHE / n for n in (
        'crimea-50m.json', 'countries-less-crimea.json', 'ukraine-crimea.json', 'ukraine-joined.json'))
    mapshaper(source(AREAS_50M), '-filter', 'BRK_NAME == "Crimea"', '-o', 'format=geojson', 'force', crimea)
    mapshaper(source(COUNTRIES), '-erase', crimea, '-o', 'format=geojson', 'force', erased)
    fc = json.loads(erased.read_text())
    ua = next(f for f in fc['features'] if f['properties']['ISO_A2_EH'] == 'UA')
    parts = [ua['geometry'], json.loads(crimea.read_text())['features'][0]['geometry']]
    pair.write_text(json.dumps({'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {}, 'geometry': g} for g in parts]}))
    mapshaper(pair, '-dissolve', '-o', 'format=geojson', 'force', joined)
    out = json.loads(joined.read_text())
    ua['geometry'] = (out.get('geometries') or [f['geometry'] for f in out['features']])[0]
    (CACHE / (CRIMEA_FIXED + '.geojson')).write_text(json.dumps(fc))


def real_edges(fc):
    """Drop the edges Natural Earth adds to close polygons on a flat map: the cut
    along the antimeridian and Antarctica's run along the south pole. Drawn as
    borders they show up as a line through Chukotka and a ring round the pole."""
    def fake(a, b):
        return (abs(a[0]) >= 179.99 and abs(b[0]) >= 179.99) or (a[1] <= -89.9 and b[1] <= -89.9) \
            or (a[1] >= 89.9 and b[1] >= 89.9)
    out = []
    geoms = fc.get('geometries') or [f['geometry'] for f in fc['features']]
    for g in geoms:
        for line in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']):
            run = [line[0]]
            for a, b in zip(line, line[1:]):
                if fake(a, b):
                    if len(run) > 1:
                        out.append(run)
                    run = [b]
                else:
                    run.append(b)
            if len(run) > 1:
                out.append(run)
    return {'type': 'MultiLineString', 'coordinates': out}


# Web Mercator stops at 85.05°. Polygons that run on to ±90° (Antarctica, the
# Arctic depth bands) triangulate badly past that limit and render on the globe
# as pie wedges, so filled layers are cut short of it and each pole is closed
# with one flat band instead. MapLibre stretches that band up to the pole.
#   south — land: everything below 85°S is Antarctic ice sheet.
#   north — the 3000 m tone, which is what most of the ocean at 84.5°N is. The
#           4000 m band is simply cut there. Real detail north of 84.5° (the
#           Lomonosov Ridge) is lost; the renderer cannot draw it.
CLIP_LAND = ('-clip', 'bbox=-180,-85,180,85.05')
CLIP_SEA = ('-clip', 'bbox=-180,-85.05,180,84.5')
NORTH_CAP_TO = 3000


def polar_band(lo, hi):
    return {'type': 'Polygon',
            'coordinates': [[[-180, lo], [180, lo], [180, hi], [-180, hi], [-180, lo]]]}


def review():
    with open(Path(__file__).resolve().parent / 'disputed-areas.csv', encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


# What kind of dispute an area is. Calling all of them "disputed" puts an
# annexation nobody recognises on a level with an ordinary border claim.
#   occupied — held or annexed by force, recognised as another state's territory
#   state    — governs itself and is recognised as a state by 10 or more UN
#              members (the `un_recognitions` column), but not by all
#   breakaway — governs itself, recognised by fewer than 10
#   claim    — administered by one state, formally claimed by another
#   unclaimed — claimed by no state at all (Bir Tawil)
KINDS = ('occupied', 'state', 'breakaway', 'claim', 'unclaimed')


def kinds():
    """Area -> kind, from the `category` column of tools/disputed-areas.csv. Keyed
    by name, and by (name, Natural Earth type) for names that occur twice."""
    out = {}
    for r in review():
        if r['category'].strip() in KINDS:
            out[r['name']] = out[(r['name'], r['natural_earth_type'])] = r['category'].strip()
    return out


# Island disputes too small to exist in the 50m land. They are drawn as a
# point symbol instead of an area. Natural Earth's names, mapped to the label
# shown; where the name is itself contested both are given.
ISLANDS = {'Spratly Is.': 'Spratly Is.', 'Paracel Is.': 'Paracel Is.',
           'Scarborough Reef': 'Scarborough Shoal', 'Pinnacle Is.': 'Senkaku / Diaoyu Is.',
           'Br. Indian Ocean Ter.': 'Chagos Arch.'}


def dropped_areas():
    """Names ruled out in tools/disputed-areas.csv. `your_decision` wins where it
    is filled in; otherwise the drafted `suggestion` stands. Only "drop" removes
    an area, so anything still marked unsure stays on the map."""
    out = []
    for row in review():
        verdict = (row['your_decision'] or row['suggestion']).strip().lower()
        if verdict == 'drop':
            # a few Natural Earth names carry a stray byte-order mark
            out += [row['name'], '\ufeff' + row['name']]
    return out


def dump(obj):
    return json.dumps(obj, separators=(',', ':'), ensure_ascii=False)


def main():
    print('countries')
    crimea_in_ukraine()
    countries = shape(CRIMEA_FIXED,
                      # mc: Natural Earth's 7-colour map colouring, in which no two
                      # neighbours share a number. Used for the "tonal" land option.
                      '-each', 'iso = ISO_A2_EH == "-99" ? ADM0_A3 : ISO_A2_EH, n = NAME, mc = MAPCOLOR7',
                      '-filter-fields', 'iso,n,mc', *CLIP_LAND)
    countries['features'].append({'type': 'Feature', 'geometry': polar_band(-90, -85),
                                  'properties': {'iso': 'AQ', 'n': 'Antarctica'}})
    # Borders and shorelines as their own line geometry. Outlining the polygons
    # instead draws MapLibre's internal tile edges as straight lines across
    # large countries on the globe, and draws every shared border twice.
    borders = real_edges(shape(CRIMEA_FIXED, '-lines', '-filter-fields', ''))
    lake_lines = real_edges(shape('ne_50m_lakes', '-lines', '-filter-fields', ''))
    print('lakes, rivers')
    lakes = shape('ne_50m_lakes', '-filter-fields', '')
    rivers = shape('ne_50m_rivers_lake_centerlines', '-filter-fields', '')

    bathymetry = []
    for depth, layer in BATHY:
        print('bathymetry', depth)
        fc = shape('ne_10m_bathymetry_' + layer,
                   '-simplify', 'visvalingam', '6%', 'keep-shapes',
                   '-filter-islands', 'min-area=400km2',
                   '-filter-fields', '', *CLIP_SEA)
        if depth <= NORTH_CAP_TO:
            fc['geometries'].append(polar_band(84.5, 90))
        bathymetry.append({'m': depth, 'fc': fc})

    print('contested boundaries')
    lines = shape('ne_50m_admin_0_boundary_lines_land',
                  '-each', 'c = FEATURECLA', '-filter-fields', 'c')

    # Disputed and breakaway territories as areas: a tint, an outline and a name.
    # All of Natural Earth's are kept; choosing which disputes "count" would be
    # an editorial decision the map should not make silently.
    # Geometry comes from the 50m set wherever it has the area, because that is
    # cut from the same linework as the 50m country borders and so lines up with
    # them. The 10m set is the fallback for areas 50m leaves out. Its linework
    # does not match the 50m borders or coast, and a dashed outline wandering
    # off the coastline looks like an error, so fallback areas get no outline:
    # only the tint, cut to the 50m land so its edge is the coast we draw.
    print('disputed areas')
    fields = ('-each', 'n = BRK_NAME || NAME, t = TYPE, note = NOTE_BRK', '-filter-fields', 'n,t,note')
    mid, fine = AREAS_50M, 'ne_10m_admin_0_disputed_areas'
    # Natural Earth still carries the 2014-2022 "People's Republics" on their old
    # contact line. They are replaced below by the four oblasts Russia annexed.
    gone = ["Donetsk People's Republic", "Luhansk People's Republic"] + dropped_areas()
    # Where the two sets disagree on a shape, 10m is the later survey. Artsakh
    # is the case: 50m still shows its pre-2020 extent, 10m the smaller area
    # held after the 2020 ceasefire. It lies inside Azerbaijan, so the 10m
    # outline has no drawn border or coast to clash with and can be kept.
    # Bir Tawil is only in 10m. With no tint to speak of it needs its outline,
    # and it sits on a border the 50m set draws as a straight line anyway.
    newer = ['Artsakh', 'Bir Tawil']
    # 50m draws Western Sahara as one area. 10m splits it along the berm into
    # the part Morocco holds and the part the Polisario Front holds, which are
    # different kinds of thing, so both halves come from 10m.
    split = ['W. Sahara']
    stale = ('-filter', '!%s.includes(BRK_NAME)' % json.dumps(gone + newer + split))
    areas = shape(mid, *stale, *fields, *CLIP_LAND)
    have = json.dumps(sorted({f['properties']['n'] for f in areas['features']} | set(gone)))
    rest = ('-filter', '!%s.includes(BRK_NAME || NAME)' % have, '-simplify', '40%', 'keep-shapes')
    land = ('-clip', str(source(COUNTRIES)))
    areas['features'] += shape(fine, *rest, *fields, *land, *CLIP_LAND)['features']
    points = (shape(mid, *stale, *fields, '-points', 'inner')['features'] +
              shape(fine, *rest[:2], *fields, '-points', 'inner')['features'])
    kind = kinds()
    for f in areas['features'] + points:
        p = f['properties']
        name = p['n'].lstrip('\ufeff')
        p['k'] = kind.get((name, p['t'])) or kind.get(name, 'claim')
        if name == 'W. Sahara' and p['t'] == 'Indeterminate':
            p['n'] = 'Polisario-held zone'
    # Outlines, one set per kind so each can be drawn in its own line style.
    outline = {k: [] for k in KINDS}
    in_mid = {f['properties']['BRK_NAME'] for f in json.loads(source(mid).read_text())['features']}
    for k in KINDS:
        names = [f['properties']['n'] for f in areas['features']
                 if f['properties']['k'] == k and f['properties']['n'] in in_mid]
        if names:
            only = ('-filter', '%s.includes(BRK_NAME)' % json.dumps(names))
            outline[k] += real_edges(shape(mid, *stale, *only, *CLIP_LAND, '-lines', '-filter-fields', ''))['coordinates']
    # A partially recognised state that Natural Earth draws as a country gets its
    # dashed outline from the country shape, so it sits exactly on the border.
    states = json.dumps([f['properties']['n'] for f in areas['features'] if f['properties']['k'] == 'state'])
    outline['state'] += real_edges(shape(CRIMEA_FIXED, '-filter', '%s.includes(NAME)' % states,
                                         '-lines', '-filter-fields', ''))['coordinates']
    # The berm: the line inside Western Sahara between the two halves.
    outline['occupied'] += real_edges(shape(
        fine, '-filter', '%s.includes(BRK_NAME)' % json.dumps(split), '-simplify', '40%', 'keep-shapes',
        '-lines', '-filter', 'TYPE == "inner"', '-filter-fields', ''))['coordinates']
    for n in (n for n in newer if n not in gone):
        outline[kind.get(n, 'claim')] += real_edges(shape(
            fine, '-filter', 'BRK_NAME == %s' % json.dumps(n), '-simplify', '40%',
            'keep-shapes', '-lines', '-filter-fields', ''))['coordinates']
    # The four Ukrainian oblasts Russia declared annexed in September 2022, shown
    # whole: this marks what is claimed, not what is held. The front line moves
    # and Natural Earth does not track it. Province shapes are 10m, so they are
    # cut to the 50m outline of Ukraine to sit exactly on the border we draw.
    print('annexed oblasts')
    ukraine = CACHE / 'ukraine-50m.json'
    ukraine.write_text(json.dumps(shape(COUNTRIES, '-filter', 'ISO_A2_EH == "UA"')))
    oblasts = ('-filter', '["UA-09", "UA-14", "UA-23", "UA-65"].includes(iso_3166_2)',
               '-simplify', '30%', 'keep-shapes', '-clip', str(ukraine),
               '-each', 'n = name_en + " Oblast", t = "Annexed", '
                        'note = "Annexed by Russia in 2022, in part occupied; recognised as Ukrainian"',
               '-filter-fields', 'n,t,note')
    admin1 = 'ne_10m_admin_1_states_provinces'
    annexed = shape(admin1, *oblasts)['features']
    for f in annexed:
        f['properties']['k'] = 'occupied'
    areas['features'] += annexed
    outline['occupied'] += real_edges(shape(admin1, *oblasts, '-lines', '-filter-fields', ''))['coordinates']
    points += shape(admin1, *oblasts, '-points', 'inner')['features']

    # Islets too small to exist in the 50m land vanish in the cut; drop their
    # names too, or a label floats over open sea with nothing under it.
    areas['features'] = [f for f in areas['features'] if f.get('geometry')]
    drawn = {f['properties']['n'] for f in areas['features']}
    kind_of = {f['properties']['n']: f['properties']['k'] for f in areas['features']}
    area_labels = [dict(f['properties'], k=kind_of[f['properties']['n']],
                        lon=f['geometry']['coordinates'][0], lat=f['geometry']['coordinates'][1])
                   for f in points if f.get('geometry') and f['properties']['n'] in drawn]
    area_lines = {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {'k': k},
         'geometry': {'type': 'MultiLineString', 'coordinates': outline[k]}} for k in KINDS]}

    print('island disputes')
    wanted = [n for n in ISLANDS if n not in gone]
    islands = []
    for f in shape(fine, '-filter', '%s.includes(BRK_NAME || NAME)' % json.dumps(wanted),
                   *fields, '-points', 'inner')['features']:
        p = f['properties']
        islands.append({'n': ISLANDS[p['n']], 'k': kind.get(p['n'], 'claim'), 'note': p.get('note'),
                        'lon': f['geometry']['coordinates'][0], 'lat': f['geometry']['coordinates'][1]})

    def pick(prefixes):
        feats = [dict(f, properties={}) for f in lines['features']
                 if (f['properties'].get('c') or '').startswith(prefixes)]
        return {'type': 'FeatureCollection', 'features': feats}

    geo = {'countries': countries, 'borders': borders, 'lakes': lakes, 'lakeLines': lake_lines,
           'rivers': rivers, 'bathymetry': bathymetry}
    (ROOT / 'js' / 'geo.js').write_text(
        '// Natural Earth as lon/lat GeoJSON: 50m admin-0 countries, 50m lakes and\n'
        '// rivers, 10m bathymetry in five depth bands (simplified).\n'
        '// Generated by tools/build-geo.py — do not hand-edit.\n'
        'window.PX_GEO = ' + dump(geo) + ';\n')

    (ROOT / 'js' / 'disputed.js').write_text(
        '// Contested boundaries, from Natural Earth 50m admin-0 boundary lines.\n'
        '// Natural Earth classifies every boundary segment; these are the ones it does\n'
        '// NOT call a settled international boundary.\n'
        '//   disputed — a contested claim (Disputed, Claim boundary, Breakaway, Unrecognized)\n'
        '//   control  — a de facto line that is not an agreed border\n'
        '//              (Line of control, Reference line, Indefinite, Indeterminant frontier)\n'
        '//   areas    — contested territories (Natural Earth 50m, falling back to 10m), each\n'
        '//              with a kind `k`: occupied, state, breakaway, claim or unclaimed (tools/disputed-areas.csv).\n'
        '//              `areaLines` are their outlines by kind and `areaLabels` a name, kind\n'
        '//              and Natural Earth\'s own note on who administers and who claims each\n'
        '//   islands  — disputes over islands too small to draw as areas, as points\n'
        '// Drawing these is itself a position, so they are styled as secondary to\n'
        '// settled boundaries, never presented as equivalent.\n'
        '// Generated by tools/build-geo.py — do not hand-edit.\n'
        'window.PX_DISPUTED = ' + dump({'disputed': pick(DISPUTED), 'control': pick(CONTROL), 'areas': areas,
                                    'areaLines': area_lines, 'areaLabels': area_labels,
                                    'islands': islands}) + ';\n')

    for f in ('geo.js', 'disputed.js'):
        print('  js/%s  %.2f MB' % (f, (ROOT / 'js' / f).stat().st_size / 1e6))


if __name__ == '__main__':
    sys.exit(main())
