#!/usr/bin/env python3
"""
Refines Croatia coastline & real elevation/WorldCover data for the Sibenik-to-Zirje region
(lon 15.56..15.98, lat 43.61..43.79) using ESA WorldCover 10m v200 and Copernicus DEM GLO-30 COG.

Updates:
  1. src/world/croatiaCoastData.js:
     - Splices 10m-WorldCover-derived mainland coast (Tribunj -> Vodice -> Jadrija -> Kanal sv. Ante
       -> Sibenik Bay -> Mandalina -> Brodarica -> Morinje -> Grebastica -> Primosten) into Zadar#0.
     - Replaces coarse Sibenik-Knin island polygons (Zirje, Kakan, Kaprije, Zmajan, Tijat, Prvic,
       Zlarin, Krapanj, Logorun, Obonjan, Lupac, Dvainka, St. Nicholas Fortress, and surrounding islets)
       while preserving Murter and all geometry outside Sibenik-Zirje.
  2. src/world/dalmatiaRealData.js:
     - Adds high-resolution (180x108, ~185m grid) Sibenik-Zirje elevation (peak-preserving 30m DEM),
       ESA WorldCover 10m class, and vegetation fraction layers.
"""

import base64
import json
import math
import re
import struct
import sys
from collections import defaultdict, deque

sys.path.insert(0, "scripts")
from build_dalmatia_pack import RemoteCogReader

COAST_JS_PATH = "src/world/croatiaCoastData.js"
REAL_JS_PATH = "src/world/dalmatiaRealData.js"

# High-res DEM/WC inset grid bounds
SIB_LON_MIN = 15.56
SIB_LON_MAX = 15.96
SIB_LAT_MIN = 43.61
SIB_LAT_MAX = 43.79
SIB_W = 180
SIB_H = 108


def douglas_peucker(pts, eps):
    if len(pts) <= 2:
        return pts

    def perp_dist(p, a, b):
        dx = b[0] - a[0]
        dy = b[1] - a[1]
        l2 = dx * dx + dy * dy
        if l2 == 0.0:
            return math.hypot(p[0] - a[0], p[1] - a[1])
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
        return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))

    dmax = 0.0
    idx = 0
    for i in range(1, len(pts) - 1):
        d = perp_dist(pts[i], pts[0], pts[-1])
        if d > dmax:
            dmax = d
            idx = i
    if dmax > eps:
        left = douglas_peucker(pts[: idx + 1], eps)
        right = douglas_peucker(pts[idx:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def simplify_closed_ring(pts, eps):
    # Ensure open list without duplicate closing endpoint
    ring = list(pts)
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    if len(ring) <= 4:
        return ring + [ring[0]]
    half = len(ring) // 2
    s1 = douglas_peucker(ring[: half + 1], eps)
    s2 = douglas_peucker(ring[half:] + [ring[0]], eps)
    out = s1[:-1] + s2
    if len(out) > 1 and out[0] != out[-1]:
        out.append(out[0])
    return out


def signed_area(ring):
    area = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        area += x1 * y2 - x2 * y1
    return 0.5 * area


def trace_component(comp, cid, bbox, W, lon0, lat0, dx, dy):
    minc, maxc, minr, maxr = bbox
    lw = (maxc - minc + 1) + 2
    lh = (maxr - minr + 1) + 2
    g = bytearray(lw * lh)
    for r in range(minr, maxr + 1):
        row_off = r * W
        l_off = (r - minr + 1) * lw
        for c in range(minc, maxc + 1):
            if comp[row_off + c] == cid:
                g[l_off + (c - minc + 1)] = 1

    adj = defaultdict(list)
    for y in range(lh - 1):
        for x in range(lw - 1):
            code = (
                g[y * lw + x]
                | (g[y * lw + (x + 1)] << 1)
                | (g[(y + 1) * lw + (x + 1)] << 2)
                | (g[(y + 1) * lw + x] << 3)
            )
            if code == 0 or code == 15:
                continue
            bot = (2 * x + 1, 2 * y)
            rgt = (2 * x + 2, 2 * y + 1)
            top = (2 * x + 1, 2 * y + 2)
            lft = (2 * x, 2 * y + 1)
            segs = {
                1: [(lft, bot)],
                2: [(bot, rgt)],
                3: [(lft, rgt)],
                4: [(rgt, top)],
                5: [(lft, top), (rgt, bot)],
                6: [(bot, top)],
                7: [(lft, top)],
                8: [(top, lft)],
                9: [(top, bot)],
                10: [(bot, lft), (top, rgt)],
                11: [(top, rgt)],
                12: [(rgt, lft)],
                13: [(rgt, bot)],
                14: [(bot, lft)],
            }[code]
            for a, b in segs:
                adj[a].append(b)

    loops = []
    used = set()
    for start in list(adj.keys()):
        for nxt in adj[start]:
            if (start, nxt) in used:
                continue
            ring = [start]
            cur = nxt
            used.add((start, nxt))
            while cur != start:
                ring.append(cur)
                cands = [n for n in adj[cur] if (cur, n) not in used]
                if not cands:
                    break
                n = cands[0]
                used.add((cur, n))
                cur = n
            if len(ring) >= 4:
                pts = [
                    (
                        round(lon0 + (minc - 1 + p[0] * 0.5) * dx, 5),
                        round(lat0 + (minr - 1 + p[1] * 0.5) * dy, 5),
                    )
                    for p in ring
                ]
                loops.append(pts)
    return loops


def extract_sibenik_coastlines(wc: RemoteCogReader):
    print("[1/3] Extracting 10m WorldCover coastlines for Sibenik-Zirje...")
    px0, py0, gx0, gy0 = wc.tie_point
    sx, sy = wc.pixel_scale

    lon0, lon1 = 15.580, 15.980
    lat0, lat1 = 43.610, 43.772
    dx, dy = 0.00020, 0.00016
    W = int(round((lon1 - lon0) / dx)) + 1
    H = int(round((lat1 - lat0) / dy)) + 1

    land = bytearray(W * H)
    for r in range(H):
        lat = lat0 + r * dy
        wy = int(round(py0 + (gy0 - lat) / sy))
        wty, wly = wy // wc.tile_h, wy % wc.tile_h
        for c in range(W):
            lon = lon0 + c * dx
            wx = int(round(px0 + (lon - gx0) / sx))
            wt = wc._get_tile(wx // wc.tile_w, wty)
            v = wt[wly * wc.tile_w + (wx % wc.tile_w)] if wt else 80
            land[r * W + c] = 1 if (v != 80 and v != 0) else 0

    # Keep St. Nicholas Fortress islet cleanly separated from its narrow stone causeway
    for r in range(H):
        lat = lat0 + r * dy
        if 43.7191 <= lat <= 43.7204:
            for c in range(W):
                lon = lon0 + c * dx
                if 15.8538 <= lon <= 15.8575:
                    land[r * W + c] = 0
        # Join north & south shores of Krka mouth right at Sibenik Bridge narrows (matching Zadar#0)
        if lat >= 43.7645:
            for c in range(W):
                lon = lon0 + c * dx
                if 15.840 <= lon <= 15.865:
                    land[r * W + c] = 1

    sea = bytearray(W * H)
    q = deque()
    for r in range(H):
        if land[r * W] == 0:
            sea[r * W] = 1
            q.append((0, r))
    for c in range(W):
        if lon0 + c * dx < 15.905 and land[c] == 0 and sea[c] == 0:
            sea[c] = 1
            q.append((c, 0))
    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < W and 0 <= ny < H:
                idx = ny * W + nx
                if land[idx] == 0 and sea[idx] == 0:
                    sea[idx] = 1
                    q.append((nx, ny))

    solid = bytearray(0 if s else 1 for s in sea)
    comp = [-1] * (W * H)
    comps = []
    for r in range(H):
        for c in range(W):
            idx = r * W + c
            if solid[idx] == 1 and comp[idx] == -1:
                cid = len(comps)
                cq = deque([(c, r)])
                comp[idx] = cid
                cnt = 0
                minc = maxc = c
                minr = maxr = r
                while cq:
                    x, y = cq.popleft()
                    cnt += 1
                    if x < minc: minc = x
                    if x > maxc: maxc = x
                    if y < minr: minr = y
                    if y > maxr: maxr = y
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if 0 <= nx < W and 0 <= ny < H:
                            nidx = ny * W + nx
                            if solid[nidx] == 1 and comp[nidx] == -1:
                                comp[nidx] = cid
                                cq.append((nx, ny))
                comps.append((cid, cnt, (minc, maxc, minr, maxr)))

    main_cid = max(comps, key=lambda x: x[1])[0]

    # Trace mainland shore arc from P_north=[15.71894, 43.76249] to P_south=[15.91224, 43.62744]
    mloops = trace_component(comp, main_cid, comps[main_cid][2], W, lon0, lat0, dx, dy)
    mouter = max(mloops, key=len)
    pn = (15.71894, 43.76249)
    ps = (15.91224, 43.62744)
    in_idx = min(range(len(mouter)), key=lambda i: math.hypot(mouter[i][0] - pn[0], mouter[i][1] - pn[1]))
    is_idx = min(range(len(mouter)), key=lambda i: math.hypot(mouter[i][0] - ps[0], mouter[i][1] - ps[1]))
    n = len(mouter)
    mainland_arc = [mouter[(in_idx - k) % n] for k in range((in_idx - is_idx) % n + 1)]
    mainland_arc_simp = douglas_peucker(mainland_arc, 0.00022)
    print(f"   Mainland arc vertices: {len(mainland_arc)} -> {len(mainland_arc_simp)} simplified")

    # Trace islands (keep >= 28 px, plus St. Nicholas Fortress islet >= 15 px inside 15.851..15.859, 43.719..43.724)
    island_polys = []
    for cid, cnt, bbox in comps:
        if cid == main_cid:
            continue
        minc, maxc, minr, maxr = bbox
        x_min, x_max = lon0 + minc * dx, lon0 + maxc * dx
        y_min, y_max = lat0 + minr * dy, lat0 + maxr * dy
        # Skip northern edge Murter cut (Murter is preserved untouched north of 43.753)
        if y_max >= 43.753 and x_min < 15.70:
            continue
        is_st_nikola = 15.851 <= x_min and x_max <= 15.859 and 43.719 <= y_min and y_max <= 43.724
        if cnt < (15 if is_st_nikola else 28):
            continue
        loops = trace_component(comp, cid, bbox, W, lon0, lat0, dx, dy)
        outer = max(loops, key=len)
        eps = 0.00018 if cnt < 2000 else 0.00022
        ring = simplify_closed_ring(outer, eps)
        # Match existing CCW/CW polygon convention cleanly (CCW positive area)
        if signed_area(ring) < 0:
            ring = list(reversed(ring))
        if len(ring) >= 4:
            island_polys.append([ring])

    print(f"   Extracted {len(island_polys)} Sibenik-Zirje island polygons")
    return mainland_arc_simp, island_polys


def update_coast_js(mainland_arc, island_polys):
    print(f"[2/3] Updating {COAST_JS_PATH}...")
    with open(COAST_JS_PATH, "r", encoding="utf-8") as f:
        text = f.read()

    prefix = "export const CROATIA_COAST_DATA = "
    idx = text.find(prefix)
    if idx < 0:
        raise RuntimeError("Could not find CROATIA_COAST_DATA prefix")
    semi = text.rfind(";")
    header = text[: idx + len(prefix)]
    data = json.loads(text[idx + len(prefix) : semi])

    # 1. Splice mainland coast into Zadar#0 [705 .. 939]
    z0 = data["features"][18]["geometry"]["coordinates"][0][0]
    assert z0[705] == [15.71894, 43.76249], f"Unexpected z0[705]: {z0[705]}"
    assert z0[939] == [15.91224, 43.62744], f"Unexpected z0[939]: {z0[939]}"
    new_z0 = z0[:706] + [[p[0], p[1]] for p in mainland_arc[1:-1]] + z0[939:]
    # Check splice didn't invert or break ring
    assert new_z0[0] == new_z0[-1], "Zadar#0 must stay closed"
    data["features"][18]["geometry"]["coordinates"][0][0] = new_z0

    # 2. Replace coarse Sibenik-Knin islands strictly inside the Sibenik-Zirje archipelago box
    #    preserving Murter (maxLat > 43.76) and its adjacent northern islets (minLat > 43.75)
    old_sk = data["features"][20]["geometry"]["coordinates"]
    kept_sk = []
    removed = 0
    for poly in old_sk:
        xs = [p[0] for p in poly[0]]
        ys = [p[1] for p in poly[0]]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        in_sib_box = (
            min_x >= 15.580
            and max_x <= 15.945
            and min_y >= 43.615
            and max_y <= 43.753
        )
        if in_sib_box:
            removed += 1
        else:
            kept_sk.append(poly)

    data["features"][20]["geometry"]["coordinates"] = kept_sk + island_polys
    print(f"   Zadar#0 vertices: {len(z0)} -> {len(new_z0)}")
    print(f"   Sibenik-Knin polygons: {len(old_sk)} -> {len(kept_sk) + len(island_polys)} (replaced {removed} coarse with {len(island_polys)} high-res)")

    new_text = header + json.dumps(data, separators=(",", ":")) + ";\n"
    with open(COAST_JS_PATH, "w", encoding="utf-8") as f:
        f.write(new_text)
    print(f"   Wrote {COAST_JS_PATH} ({len(new_text) // 1024} KB)")


def build_sibenik_real_grid(wc: RemoteCogReader, dem: RemoteCogReader):
    print("[3/3] Building high-res Sibenik-Zirje Copernicus DEM 30m + ESA WorldCover 10m inset...")
    elev_arr = bytearray(SIB_W * SIB_H * 2)
    lc_arr = bytearray(SIB_W * SIB_H)
    veg_arr = bytearray(SIB_W * SIB_H)

    d_px0, d_py0, d_gx0, d_gy0 = dem.tie_point
    d_sx, d_sy = dem.pixel_scale

    for iy in range(SIB_H):
        lat = SIB_LAT_MIN + (iy / (SIB_H - 1)) * (SIB_LAT_MAX - SIB_LAT_MIN)
        cy = int(round(d_py0 + (d_gy0 - lat) / d_sy))
        for ix in range(SIB_W):
            lon = SIB_LON_MIN + (ix / (SIB_W - 1)) * (SIB_LON_MAX - SIB_LON_MIN)
            cx = int(round(d_px0 + (lon - d_gx0) / d_sx))

            # Sample 3x3 (~90m) Copernicus DEM 30m neighborhood to preserve narrow karst ridge crests
            center_h = 0.0
            max_h = 0.0
            for dy in (-2, -1, 0, 1, 2):
                py = max(0, min(dem.height - 1, cy + dy))
                ty = py // dem.tile_h
                ly = py % dem.tile_h
                for dx in (-2, -1, 0, 1, 2):
                    px = max(0, min(dem.width - 1, cx + dx))
                    t = dem._get_tile(px // dem.tile_w, ty)
                    if t is None:
                        continue
                    v = t[ly * dem.tile_w + (px % dem.tile_w)]
                    if not math.isnan(v) and -50 < v < 4000:
                        vh = max(0.0, float(v))
                        if dx == 0 and dy == 0:
                            center_h = vh
                        if vh > max_h:
                            max_h = vh
            h = center_h * 0.45 + max_h * 0.55 if max_h > 0.5 else center_h

            idx = iy * SIB_W + ix
            struct.pack_into("<h", elev_arr, idx * 2, int(round(h)))
            dom_cls, veg_pct = wc.sample_wc_neighborhood(lon, lat)
            lc_arr[idx] = dom_cls
            veg_arr[idx] = veg_pct

    meta = {
        "lonMin": SIB_LON_MIN,
        "lonMax": SIB_LON_MAX,
        "latMin": SIB_LAT_MIN,
        "latMax": SIB_LAT_MAX,
        "width": SIB_W,
        "height": SIB_H,
        "unitScaleM": 1,
    }

    with open(REAL_JS_PATH, "r", encoding="utf-8") as f:
        existing = f.read()

    # Strip any previous SIBENIK export block before re-appending
    marker = "\n// High-resolution Sibenik-to-Zirje inset"
    if marker in existing:
        existing = existing[: existing.index(marker)]

    addon = (
        f"{marker} (Copernicus DEM GLO-30 + ESA WorldCover 10m v200)\n"
        f"export const DALMATIA_SIBENIK_META = {json.dumps(meta)};\n"
        f'export const DALMATIA_SIBENIK_ELEV_INT16_B64 = "{base64.b64encode(elev_arr).decode("ascii")}";\n'
        f'export const DALMATIA_SIBENIK_WORLDCOVER_U8_B64 = "{base64.b64encode(lc_arr).decode("ascii")}";\n'
        f'export const DALMATIA_SIBENIK_VEGPCT_U8_B64 = "{base64.b64encode(veg_arr).decode("ascii")}";\n'
    )
    with open(REAL_JS_PATH, "w", encoding="utf-8") as f:
        f.write(existing.rstrip() + "\n" + addon)
    print(f"   Updated {REAL_JS_PATH} (+{len(addon) // 1024} KB high-res Sibenik-Zirje inset)")


def main():
    wc = RemoteCogReader(
        "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E015_Map.tif"
    )
    dem = RemoteCogReader(
        "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N43_00_E015_00_DEM/Copernicus_DSM_COG_10_N43_00_E015_00_DEM.tif"
    )
    if not wc.available or not dem.available:
        raise RuntimeError("Failed to open remote COG datasets")
    mainland_arc, island_polys = extract_sibenik_coastlines(wc)
    update_coast_js(mainland_arc, island_polys)
    build_sibenik_real_grid(wc, dem)
    print("Done.")


if __name__ == "__main__":
    main()
