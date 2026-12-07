#!/usr/bin/env python3
"""
Validates and upgrades Croatian Adriatic coastlines, islands, eastern mainland closure,
EMODnet 2022 bathymetry, and Copernicus DEM + ESA WorldCover real data grids across
the entire Croatian Adriatic (Istria -> Kvarner -> Zadar -> Kornati -> Sibenik -> Split -> Dubrovnik).

Outputs updated:
  - src/world/croatiaCoastData.js (21 county features + ADRIATIC_NEIGHBOR_POLYGONS)
  - src/world/croatiaBathymetryData.js (EMODnet Mean 2022 600x420 across full Adriatic)
  - src/world/dalmatiaRealData.js (expanded 680x420 Copernicus DEM + WorldCover + preserved 180x108 Sibenik-Zirje inset)
"""

import base64
import json
import math
import os
import struct
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict, deque

sys.path.insert(0, "scripts")
from build_dalmatia_pack import RemoteCogReader

COAST_JS_PATH = "src/world/croatiaCoastData.js"
BATHY_JS_PATH = "src/world/croatiaBathymetryData.js"
REAL_JS_PATH = "src/world/dalmatiaRealData.js"

# Minimum island area (km^2) for general Adriatic skerries/islets.
# Eliminates noisy <0.035 km^2 (~200m) angular blobs while preserving all inhabited/named islands.
MIN_ISLAND_AREA_KM2 = 0.035

# Explicit allowlist for small famous maritime/landmark islets (fortress / offshore lighthouses)
NAMED_LANDMARK_ISLETS = [
    ("St. Nicholas Fortress", 15.8548, 43.7211, 0.002),
    ("Blitvenica Lighthouse", 15.5740, 43.6250, 0.002),
    ("Mulo Lighthouse", 15.9195, 43.5142, 0.006),
    ("Jabuka", 15.4600, 43.0910, 0.006),
    ("Palagruza", 16.2560, 42.3920, 0.008),
    ("Galijula", 16.3360, 42.3780, 0.005),
    ("Babinac / Korcula rock", 17.1630, 42.9550, 0.015),
    ("Lokrum", 18.1200, 42.6260, 0.025),
    ("Susac", 16.5000, 42.7650, 0.025),
]

# Narrow bridge / causeway channel cuts so islands do not fuse to mainland or each other
BRIDGE_CUTS = [
    # (lon_min, lon_max, lat_min, lat_max)
    (14.5630, 14.5735, 45.2420, 45.2495),  # Krk Bridge
    (14.3910, 14.3955, 44.6925, 44.6975),  # Osor Bridge (Cres-Losinj)
    (15.2520, 15.2630, 44.3210, 44.3280),  # Paski Most (Pag Bridge)
    (15.0910, 15.0985, 44.2845, 44.2905),  # Vir Bridge
    (15.3475, 15.3545, 44.0125, 44.0185),  # Zdrelac Bridge (Ugljan-Pasman)
    (15.6380, 15.6445, 43.7965, 43.8025),  # Tisno Bridge (Murter-Mainland)
    (15.9595, 15.9665, 43.5255, 43.5305),  # Rogoznica Causeway
    (16.2480, 16.2545, 43.5140, 43.5190),  # Trogir Old Bridge
    (16.2610, 16.2680, 43.5120, 43.5175),  # Ciovo New Bridge
    (15.8538, 15.8575, 43.7191, 43.7204),  # St. Nicholas Causeway
    (15.8472, 15.8505, 43.7662, 43.7686),  # Sibenik Bridge channel clearance
    (15.9145, 15.9175, 43.8080, 43.8098),  # A1 Motorway Skradin Bridge clearance across Krka
]


def signed_area_deg(ring):
    a = 0.0
    for i in range(len(ring) - 1):
        a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return 0.5 * a


def ring_area_km2(ring):
    if len(ring) < 3:
        return 0.0
    lat_avg = sum(p[1] for p in ring) / len(ring)
    clat = math.cos(math.radians(lat_avg))
    a = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i][0] * 111.12 * clat, ring[i][1] * 111.12
        x2, y2 = ring[i + 1][0] * 111.12 * clat, ring[i + 1][1] * 111.12
        a += x1 * y2 - x2 * y1
    return abs(a) * 0.5


def chaikin_smooth_closed(ring, iterations=2):
    pts = list(ring)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 4:
        return ring
    for _ in range(iterations):
        nxt = []
        n = len(pts)
        for i in range(n):
            p0 = pts[i]
            p1 = pts[(i + 1) % n]
            nxt.append((0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]))
            nxt.append((0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]))
        pts = nxt
    pts.append(pts[0])
    return pts


def chaikin_smooth_open(pts, iterations=2):
    if len(pts) < 4:
        return list(pts)
    cur = list(pts)
    for _ in range(iterations):
        nxt = [cur[0]]
        for i in range(len(cur) - 1):
            p0 = cur[i]
            p1 = cur[i + 1]
            if i > 0:
                nxt.append((0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]))
            if i < len(cur) - 2:
                nxt.append((0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]))
        nxt.append(cur[-1])
        cur = nxt
    return cur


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

    stack = [(0, len(pts) - 1)]
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    while stack:
        lo, hi = stack.pop()
        if hi - lo <= 1:
            continue
        dmax = 0.0
        idx = lo
        a = pts[lo]
        b = pts[hi]
        for i in range(lo + 1, hi):
            d = perp_dist(pts[i], a, b)
            if d > dmax:
                dmax = d
                idx = i
        if dmax > eps:
            keep[idx] = True
            stack.append((lo, idx))
            stack.append((idx, hi))
    return [pts[i] for i in range(len(pts)) if keep[i]]


def simplify_closed_ring(pts, eps):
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


def round_ring(ring):
    out = [[round(p[0], 5), round(p[1], 5)] for p in ring]
    if len(out) > 1 and out[0] != out[-1]:
        out.append(list(out[0]))
    # Deduplicate consecutive identical points
    cleaned = [out[0]]
    for pt in out[1:]:
        if pt[0] != cleaned[-1][0] or pt[1] != cleaned[-1][1]:
            cleaned.append(pt)
    if len(cleaned) >= 2 and cleaned[0] != cleaned[-1]:
        cleaned.append(list(cleaned[0]))
    return cleaned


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
                        lon0 + (minc - 1 + p[0] * 0.5) * dx,
                        lat0 + (minr - 1 + p[1] * 0.5) * dy,
                    )
                    for p in ring
                ]
                loops.append(pts)
    return loops


class WorldCoverMosaic:
    def __init__(self):
        self.tiles = {
            "N42E012": RemoteCogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E012_Map.tif"),
            "N42E015": RemoteCogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E015_Map.tif"),
            "N42E018": RemoteCogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E018_Map.tif"),
            "N45E012": RemoteCogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N45E012_Map.tif"),
            "N45E015": RemoteCogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N45E015_Map.tif"),
        }

    def reader_for(self, lon, lat):
        lat_k = 45 if lat >= 45.0 else 42
        lon_k = 12 if lon < 15.0 else (15 if lon < 18.0 else 18)
        return self.tiles.get(f"N{lat_k:02d}E{lon_k:03d}")

    def sample_land_grid(self, lon0, lon1, lat0, lat1, dx, dy, fill_east_wall=False, fill_north_wall=False):
        W = int(round((lon1 - lon0) / dx)) + 1
        H = int(round((lat1 - lat0) / dy)) + 1
        land = bytearray(W * H)

        # Precompute lon tile bucket + pixel X coordinate for every grid column
        col_meta = []
        for c in range(W):
            lon = lon0 + c * dx
            lon_k = 12 if lon < 15.0 else (15 if lon < 18.0 else 18)
            col_meta.append((lon, lon_k))

        # Group columns by (lon_k, wtx) tile spans only when reading each COG row
        tile_row_cache = {}
        for r in range(H):
            lat = lat0 + r * dy
            lat_k = 45 if lat >= 45.0 else 42
            row_off = r * W
            cur_key = None
            cur_wc = None
            cur_wy = 0
            cur_wty = 0
            cur_wly_off = 0
            cur_px0 = cur_gx0 = cur_sx = 0.0
            cur_tw = 0
            last_wtx = -1
            cur_wt = None
            for c in range(W):
                lon, lon_k = col_meta[c]
                key = (lat_k, lon_k)
                if key != cur_key:
                    cur_key = key
                    cur_wc = self.tiles.get(f"N{lat_k:02d}E{lon_k:03d}")
                    last_wtx = -1
                    cur_wt = None
                    if cur_wc and cur_wc.available:
                        px0, py0, gx0, gy0 = cur_wc.tie_point
                        sx, sy = cur_wc.pixel_scale
                        cur_wy = int(round(py0 + (gy0 - lat) / sy))
                        cur_wty = cur_wy // cur_wc.tile_h
                        cur_wly_off = (cur_wy % cur_wc.tile_h) * cur_wc.tile_w
                        cur_px0, cur_gx0, cur_sx = px0, gx0, sx
                        cur_tw = cur_wc.tile_w
                if not cur_wc or not cur_wc.available or cur_wy < 0 or cur_wy >= cur_wc.height:
                    continue
                wx = int((cur_px0 + (lon - cur_gx0) / cur_sx) + 0.5)
                if 0 <= wx < cur_wc.width:
                    wtx = wx // cur_tw
                    if wtx != last_wtx:
                        last_wtx = wtx
                        tkey = (key, wtx, cur_wty)
                        cur_wt = tile_row_cache.get(tkey)
                        if cur_wt is None and tkey not in tile_row_cache:
                            cur_wt = cur_wc._get_tile(wtx, cur_wty)
                            if len(tile_row_cache) > 96:
                                tile_row_cache.clear()
                            tile_row_cache[tkey] = cur_wt
                    if cur_wt:
                        v = cur_wt[cur_wly_off + (wx % cur_tw)]
                        if v != 80 and v != 0:
                            land[row_off + c] = 1

        # Apply bridge / causeway channel cuts
        for b_lon0, b_lon1, b_lat0, b_lat1 in BRIDGE_CUTS:
            if b_lon1 < lon0 or b_lon0 > lon1 or b_lat1 < lat0 or b_lat0 > lat1:
                continue
            r0 = max(0, int(math.floor((b_lat0 - lat0) / dy)))
            r1 = min(H - 1, int(math.ceil((b_lat1 - lat0) / dy)))
            c0 = max(0, int(math.floor((b_lon0 - lon0) / dx)))
            c1 = min(W - 1, int(math.ceil((b_lon1 - lon0) / dx)))
            for rr in range(r0, r1 + 1):
                for cc in range(c0, c1 + 1):
                    land[rr * W + cc] = 0

        if fill_east_wall:
            for r in range(H):
                land[r * W + (W - 1)] = 1
        if fill_north_wall:
            for c in range(W):
                land[(H - 1) * W + c] = 1

        return land, W, H

    def extract_zone(
        self,
        name,
        lon0,
        lon1,
        lat0,
        lat1,
        dx,
        dy,
        sea_seeds,
        fill_east_wall=False,
        fill_north_wall=False,
        keep_mainland_arc=None,
        keep_islands_bounds=None,
        smooth_eps_island=0.00020,
        smooth_eps_main=0.00025,
    ):
        print(f"   Extracting zone '{name}' ({lon0:.3f}..{lon1:.3f}, {lat0:.3f}..{lat1:.3f})...")
        land, W, H = self.sample_land_grid(lon0, lon1, lat0, lat1, dx, dy, fill_east_wall, fill_north_wall)

        # Flood-fill sea from guaranteed open-water seeds
        sea = bytearray(W * H)
        q = deque()
        for slon, slat in sea_seeds:
            sc = max(0, min(W - 1, int(round((slon - lon0) / dx))))
            sr = max(0, min(H - 1, int(round((slat - lat0) / dy))))
            # Search tiny 3x3 around seed in case of grid edge
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    rr, cc = sr + dr, sc + dc
                    if 0 <= rr < H and 0 <= cc < W and land[rr * W + cc] == 0 and sea[rr * W + cc] == 0:
                        sea[rr * W + cc] = 1
                        q.append((cc, rr))
        while q:
            cx, cy = q.popleft()
            if cx > 0:
                ni = cy * W + (cx - 1)
                if land[ni] == 0 and sea[ni] == 0:
                    sea[ni] = 1
                    q.append((cx - 1, cy))
            if cx + 1 < W:
                ni = cy * W + (cx + 1)
                if land[ni] == 0 and sea[ni] == 0:
                    sea[ni] = 1
                    q.append((cx + 1, cy))
            if cy > 0:
                ni = (cy - 1) * W + cx
                if land[ni] == 0 and sea[ni] == 0:
                    sea[ni] = 1
                    q.append((cx, cy - 1))
            if cy + 1 < H:
                ni = (cy + 1) * W + cx
                if land[ni] == 0 and sea[ni] == 0:
                    sea[ni] = 1
                    q.append((cx, cy + 1))

        solid = bytearray(0 if s else 1 for s in sea)
        comp = [-1] * (W * H)
        comps = []
        for r in range(H):
            row_off = r * W
            for c in range(W):
                idx = row_off + c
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
                        if x > 0:
                            ni = y * W + (x - 1)
                            if solid[ni] == 1 and comp[ni] == -1:
                                comp[ni] = cid
                                cq.append((x - 1, y))
                        if x + 1 < W:
                            ni = y * W + (x + 1)
                            if solid[ni] == 1 and comp[ni] == -1:
                                comp[ni] = cid
                                cq.append((x + 1, y))
                        if y > 0:
                            ni = (y - 1) * W + x
                            if solid[ni] == 1 and comp[ni] == -1:
                                comp[ni] = cid
                                cq.append((x, y - 1))
                        if y + 1 < H:
                            ni = (y + 1) * W + x
                            if solid[ni] == 1 and comp[ni] == -1:
                                comp[ni] = cid
                                cq.append((x, y + 1))
                    comps.append((cid, cnt, (minc, maxc, minr, maxr)))

        if not comps:
            return None, []

        main_cid = max(comps, key=lambda x: x[1])[0]

        main_arc = None
        if keep_mainland_arc is not None:
            p_start, p_end = keep_mainland_arc
            mloops = trace_component(comp, main_cid, comps[main_cid][2], W, lon0, lat0, dx, dy)
            mouter = max(mloops, key=len)
            # Make open loop without duplicate closing point
            if mouter[0] == mouter[-1]:
                mouter = mouter[:-1]
            # Smooth whole loop slightly before extracting arc so endpoints stay sharp
            i_start = min(range(len(mouter)), key=lambda i: math.hypot(mouter[i][0] - p_start[0], mouter[i][1] - p_start[1]))
            i_end = min(range(len(mouter)), key=lambda i: math.hypot(mouter[i][0] - p_end[0], mouter[i][1] - p_end[1]))
            n = len(mouter)
            # Determine which direction keeps the coastal points inside interior (avoiding east/north wall)
            fwd_len = (i_end - i_start) % n
            bwd_len = (i_start - i_end) % n
            arc_fwd = [mouter[(i_start + k) % n] for k in range(fwd_len + 1)]
            arc_bwd = [mouter[(i_start - k) % n] for k in range(bwd_len + 1)]
            # The genuine coastline stays strictly west/south of the artificial bbox wall!
            score_fwd = sum(1 for p in arc_fwd if p[0] > lon1 - 2.5 * dx or p[1] > lat1 - 2.5 * dy)
            score_bwd = sum(1 for p in arc_bwd if p[0] > lon1 - 2.5 * dx or p[1] > lat1 - 2.5 * dy)
            raw_arc = arc_fwd if score_fwd <= score_bwd else arc_bwd
            smoothed_arc = chaikin_smooth_open(raw_arc, 2)
            simp_arc = douglas_peucker(smoothed_arc, smooth_eps_main)
            main_arc = [[round(p[0], 5), round(p[1], 5)] for p in simp_arc]
            print(f"      mainland arc {len(raw_arc)} -> {len(main_arc)} pts (wall hits fwd={score_fwd}, bwd={score_bwd})")

        islands = []
        cell_km2 = (dx * 111.12 * math.cos(math.radians(0.5 * (lat0 + lat1)))) * (dy * 111.12)
        for cid, cnt, bbox in comps:
            if cid == main_cid and keep_mainland_arc is not None:
                continue
            minc, maxc, minr, maxr = bbox
            # Skip any component touching artificial zone boundary unless it's strictly interior
            if minc <= 0 or maxc >= W - 1 or minr <= 0 or maxr >= H - 1:
                continue
            x_min, x_max = lon0 + minc * dx, lon0 + maxc * dx
            y_min, y_max = lat0 + minr * dy, lat0 + maxr * dy
            cx = 0.5 * (x_min + x_max)
            cy = 0.5 * (y_min + y_max)
            if keep_islands_bounds is not None:
                k_lon0, k_lon1, k_lat0, k_lat1 = keep_islands_bounds
                if not (k_lon0 <= cx <= k_lon1 and k_lat0 <= cy <= k_lat1):
                    continue

            est_km2 = cnt * cell_km2
            min_req_km2 = MIN_ISLAND_AREA_KM2
            is_named_landmark = False
            for _, l_lon, l_lat, l_min_km2 in NAMED_LANDMARK_ISLETS:
                if abs(cx - l_lon) < 0.015 and abs(cy - l_lat) < 0.015:
                    min_req_km2 = min(min_req_km2, l_min_km2)
                    is_named_landmark = True
            min_cnt = 4 if is_named_landmark else 10
            if est_km2 < min_req_km2 or cnt < min_cnt:
                continue

            loops = trace_component(comp, cid, bbox, W, lon0, lat0, dx, dy)
            outer = max(loops, key=len)
            area = ring_area_km2(outer)
            if area < min_req_km2:
                continue
            smoothed = chaikin_smooth_closed(outer, 2)
            eps = smooth_eps_island * (0.75 if area < 0.5 else (1.0 if area < 15.0 else 1.18))
            ring = simplify_closed_ring(smoothed, eps)
            if signed_area_deg(ring) < 0:
                ring = list(reversed(ring))
            ring_r = round_ring(ring)
            if len(ring_r) >= 8:
                islands.append({"ring": ring_r, "area": area, "cx": cx, "cy": cy})

        print(f"      kept {len(islands)} validated islands")
        return main_arc, islands


def sample_real_elev(dem_readers, lon, lat):
    lat_i = int(math.floor(lat))
    lon_i = int(math.floor(lon))
    dr = dem_readers.get((lat_i, lon_i))
    if not dr or not dr.available:
        return 0.0
    val = dr.sample_geo(lon, lat)
    if val is None or math.isnan(val) or val < -50 or val > 4000:
        return 0.0
    return max(0.0, float(val))


def build_neighbor_mainland_rings(wc: WorldCoverMosaic):
    """
    Traces real eastern Adriatic neighboring coastlines so Slovenia (Trieste bay),
    Bosnia/Herzegovina (hinterland behind Dalmatia, keeping Neum bay water), and
    Montenegro (Prevlaka -> Herceg Novi -> Boka Kotorska -> Budva/Ulcinj) form a
    continuous eastern land mass instead of falling back to fake open ocean.
    """
    print("[2/5] Tracing Slovenia / Bosnia-Herzegovina / Montenegro mainland closure...")
    # 1. Slovenia / Gulf of Trieste (Savudrija border [13.64282, 45.45945] -> Portoroz -> Piran -> Izola -> Koper -> Trieste)
    # Keep lon >= 13.555 inside bay so Savudrija Croatian tip (already in F[5]) isn't looped backward
    arc_slo, _ = wc.extract_zone(
        "Slovenia-Trieste",
        13.555, 14.28, 45.455, 45.72, 0.00055, 0.00042,
        sea_seeds=[(13.57, 45.64), (13.62, 45.58)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((13.64282, 45.45945), (13.75, 45.70)),
        smooth_eps_main=0.00032,
    )
    slo_ring = round_ring(
        [[13.64282, 45.45945]]
        + arc_slo
        + [
            [13.75, 45.72],
            [14.32, 45.72],
            [14.32, 45.36],
            [14.12, 45.46],
            [13.97189, 45.51423],
            [13.64282, 45.45945],
        ]
    )

    # 2. Montenegro coast from Prevlaka [18.5062, 42.45293] -> Kotor mouth -> Budva -> [19.18, 42.10]
    arc_mne, _ = wc.extract_zone(
        "Montenegro Coast",
        18.45, 19.25, 42.08, 42.54, 0.00065, 0.00050,
        sea_seeds=[(18.48, 42.36), (18.65, 42.12)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((18.5062, 42.45293), (19.18, 42.10)),
        smooth_eps_main=0.00038,
    )
    herzegovina_mne_ring = round_ring(
        [
            [15.294, 44.365],
            [15.546, 44.331],
            [16.20, 44.30],
            [16.85, 44.05],
            [17.45, 43.55],
            [17.75, 43.20],
            [17.90, 42.98],
            [18.25, 42.75],
            [18.52, 42.60],
            [18.53, 42.45],
            [18.5062, 42.45293],
        ]
        + arc_mne[1:-1]
        + [
            [19.18, 42.10],
            [19.40, 42.10],
            [19.40, 44.45],
            [15.294, 44.365],
        ]
    )
    return [[slo_ring], [herzegovina_mne_ring]]


def update_bathymetry_emodnet():
    print("[4/5] Fetching live EMODnet Mean 2022 Bathymetry across full Croatian Adriatic (13.30..18.65, 42.20..45.65)...")
    lon_min, lon_max = 13.30, 18.65
    lat_min, lat_max = 42.20, 45.65
    width, height = 600, 420
    half_w, half_h = width // 2, height // 2
    mid_lon = 0.5 * (lon_min + lon_max)
    mid_lat = 0.5 * (lat_min + lat_max)

    # Fetch 4 quadrants (each ~32MB read on EMODnet server, safely under 97.66MB WCS cap)
    quads = [
        (0, half_h, lon_min, mid_lat, mid_lon, lat_max),      # Top-Left (North-West: Istria/Kvarner)
        (half_w, half_h, mid_lon, mid_lat, lon_max, lat_max), # Top-Right (North-East)
        (0, 0, lon_min, lat_min, mid_lon, mid_lat),           # Bottom-Left (South-West: Vis/Palagruza)
        (half_w, 0, mid_lon, lat_min, lon_max, mid_lat),      # Bottom-Right (South-East: Dubrovnik/Mljet)
    ]

    grid = bytearray(width * height * 2)
    for qx0, qy0, qlon0, qlat0, qlon1, qlat1 in quads:
        url = (
            "https://ows.emodnet-bathymetry.eu/wcs?service=WCS&version=1.0.0&request=GetCoverage"
            f"&coverage=emodnet:mean&crs=EPSG:4326&bbox={qlon0},{qlat0},{qlon1},{qlat1}"
            f"&width={half_w}&height={half_h}&format=GeoTIFF"
        )
        raw = None
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url, timeout=45) as resp:
                    raw = resp.read()
                if raw[:2] in (b"II", b"MM"):
                    break
            except Exception as err:
                if attempt == 2:
                    raise err
                time.sleep(1.0 * (attempt + 1))

        endian = "<" if raw[:2] == b"II" else ">"
        ifd_off = struct.unpack(endian + "I", raw[4:8])[0]
        num_ent = struct.unpack(endian + "H", raw[ifd_off : ifd_off + 2])[0]
        tile_w, tile_h = half_w, half_h
        tile_offsets = []
        tile_counts = []
        strip_offsets = []
        rows_per_strip = half_h
        compression = 1
        for i in range(num_ent):
            eoff = ifd_off + 2 + i * 12
            t, dt, cnt = struct.unpack(endian + "HHI", raw[eoff : eoff + 8])
            def read_vals():
                if dt == 3:  # SHORT
                    if cnt <= 2:
                        return list(struct.unpack(endian + ("H" * cnt), raw[eoff + 8 : eoff + 8 + cnt * 2]))
                    off = struct.unpack(endian + "I", raw[eoff + 8 : eoff + 12])[0]
                    return list(struct.unpack(endian + ("H" * cnt), raw[off : off + cnt * 2]))
                if dt == 4:  # LONG
                    if cnt == 1:
                        return [struct.unpack(endian + "I", raw[eoff + 8 : eoff + 12])[0]]
                    off = struct.unpack(endian + "I", raw[eoff + 8 : eoff + 12])[0]
                    return list(struct.unpack(endian + ("I" * cnt), raw[off : off + cnt * 4]))
                return []

            if t == 259:
                compression = read_vals()[0]
            elif t == 273:
                strip_offsets = read_vals()
            elif t == 278:
                rows_per_strip = read_vals()[0]
            elif t == 322:
                tile_w = read_vals()[0]
            elif t == 323:
                tile_h = read_vals()[0]
            elif t == 324:
                tile_offsets = read_vals()
            elif t == 325:
                tile_counts = read_vals()

        if compression != 1:
            raise RuntimeError(f"Unsupported EMODnet compression={compression}")

        floats_grid = [0.0] * (half_w * half_h)
        if tile_offsets:
            tiles_x = (half_w + tile_w - 1) // tile_w
            tiles_y = (half_h + tile_h - 1) // tile_h
            for ty in range(tiles_y):
                for tx in range(tiles_x):
                    tid = ty * tiles_x + tx
                    off = tile_offsets[tid]
                    byte_len = tile_counts[tid] if tid < len(tile_counts) else tile_w * tile_h * 4
                    tile_floats = struct.unpack(f"{endian}{tile_w * tile_h}f", raw[off : off + byte_len])
                    for tr in range(tile_h):
                        gy = ty * tile_h + tr
                        if gy >= half_h:
                            break
                        for tc in range(tile_w):
                            gx = tx * tile_w + tc
                            if gx >= half_w:
                                break
                            floats_grid[gy * half_w + gx] = tile_floats[tr * tile_w + tc]
        else:
            for si, off in enumerate(strip_offsets):
                r0 = si * rows_per_strip
                r_cnt = min(rows_per_strip, half_h - r0)
                if r_cnt <= 0:
                    break
                strip_floats = struct.unpack(f"{endian}{r_cnt * half_w}f", raw[off : off + r_cnt * half_w * 4])
                floats_grid[r0 * half_w : (r0 + r_cnt) * half_w] = strip_floats

        # EMODnet GeoTIFF rows are Top->Bottom (North->South); our Int16Array is Bottom->Top (South->North)
        for qr in range(half_h):
            dest_y = qy0 + (half_h - 1 - qr)
            src_row = qr * half_w
            dst_row = dest_y * width + qx0
            for qc in range(half_w):
                val = floats_grid[src_row + qc]
                if math.isnan(val):
                    iv = 0
                else:
                    # Positive = depth (m * 10), negative = land elevation (m * 10)
                    iv = max(-32000, min(32000, int(round(-val * 10.0))))
                struct.pack_into("<h", grid, (dst_row + qc) * 2, iv)
        print(f"   fetched EMODnet quadrant ({qlon0:.2f}..{qlon1:.2f}, {qlat0:.2f}..{qlat1:.2f}) [tile {tile_w}x{tile_h}]")

    meta = {
        "lonMin": lon_min,
        "lonMax": lon_max,
        "latMin": lat_min,
        "latMax": lat_max,
        "width": width,
        "height": height,
        "unitScaleM": 0.1,
    }
    b64 = base64.b64encode(bytes(grid)).decode("ascii")
    out = (
        "// Auto-generated from EMODnet Bathymetry Mean 2022 WCS tiles (Lat 42.20..45.65, Lon 13.30..18.65)\n"
        "// Licensed under EMODnet Bathymetry terms with attribution in THIRD_PARTY_NOTICES.md.\n"
        f"export const CROATIA_BATHYMETRY_META = {json.dumps(meta, indent=2)};\n\n"
        f"export const CROATIA_BATHYMETRY_INT16_B64 = '{b64}';\n"
    )
    with open(BATHY_JS_PATH, "w", encoding="utf-8") as f:
        f.write(out)
    print(f"   Wrote {BATHY_JS_PATH} ({len(out) // 1024} KB)")


def rasterize_coast_mask(polys, lon_min, lon_max, lat_min, lat_max, w, h, dilate=2):
    """Fast scanline rasterization of coastal polygons to skip deep open-sea points cleanly."""
    mask = bytearray(w * h)
    dlat = (lat_max - lat_min) / (h - 1)
    dlon = (lon_max - lon_min) / (w - 1)

    poly_boxes = []
    for ring in polys:
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        if max_x < lon_min or min_x > lon_max or max_y < lat_min or min_y > lat_max:
            continue
        poly_boxes.append((ring, min_x, max_x, min_y, max_y))

    for iy in range(h):
        lat = lat_min + iy * dlat
        row_off = iy * w
        for ring, min_x, max_x, min_y, max_y in poly_boxes:
            if lat < min_y or lat > max_y:
                continue
            crossings = []
            for i in range(len(ring) - 1):
                x1, y1 = ring[i]
                x2, y2 = ring[i + 1]
                if (y1 > lat) != (y2 > lat):
                    xc = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
                    crossings.append(xc)
            crossings.sort()
            for k in range(0, len(crossings) - 1, 2):
                x_a = max(lon_min, crossings[k])
                x_b = min(lon_max, crossings[k + 1])
                if x_b < x_a:
                    continue
                c0 = max(0, int(math.floor((x_a - lon_min) / dlon)))
                c1 = min(w - 1, int(math.ceil((x_b - lon_min) / dlon)))
                for ix in range(c0, c1 + 1):
                    mask[row_off + ix] = 1

    if dilate <= 0:
        return mask
    out = bytearray(mask)
    for iy in range(h):
        for ix in range(w):
            if mask[iy * w + ix]:
                for dy in range(-dilate, dilate + 1):
                    ry = iy + dy
                    if 0 <= ry < h:
                        r_off = ry * w
                        for dx in range(-dilate, dilate + 1):
                            cx = ix + dx
                            if 0 <= cx < w:
                                out[r_off + cx] = 1
    return out


def update_real_elevation_and_wc(wc: WorldCoverMosaic, land_rings=None):
    print("[5/5] Updating Copernicus DEM 30m + ESA WorldCover 10m full-Adriatic pack + Sibenik-Krka-Skradin inset...")

    dem_readers = {}
    for lat_i in (42, 43, 44, 45):
        for lon_i in (13, 14, 15, 16, 17, 18):
            name = f"Copernicus_DSM_COG_10_N{lat_i:02d}_00_E{lon_i:03d}_00_DEM"
            url = f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"
            dem_readers[(lat_i, lon_i)] = RemoteCogReader(url)

    lon_min, lon_max = 13.45, 18.62
    lat_min, lat_max = 42.36, 45.55
    w, h = 680, 420
    elev_arr = bytearray(w * h * 2)
    lc_arr = bytearray(w * h)
    veg_arr = bytearray(w * h)
    # Default sea values (lc=80, veg=0, elev=0)
    for idx in range(w * h):
        lc_arr[idx] = 80

    land_mask = (
        rasterize_coast_mask(land_rings, lon_min, lon_max, lat_min, lat_max, w, h, dilate=2)
        if land_rings
        else None
    )

    col_lons = [lon_min + (ix / (w - 1)) * (lon_max - lon_min) for ix in range(w)]

    for iy in range(h):
        lat = lat_min + (iy / (h - 1)) * (lat_max - lat_min)
        lat_i = int(math.floor(lat))
        lat_k = 45 if lat >= 45.0 else 42
        row_off = iy * w

        if land_mask is not None and not any(land_mask[row_off : row_off + w]):
            continue

        dem_row_cache = {}
        wc_row_cache = {}
        for lon_i in (13, 14, 15, 16, 17, 18):
            dr = dem_readers.get((lat_i, lon_i))
            if dr and dr.available:
                px0, py0, gx0, gy0 = dr.tie_point
                sx, sy = dr.pixel_scale
                py = int(round(py0 + (gy0 - lat) / sy))
                if 0 <= py < dr.height:
                    dem_row_cache[lon_i] = (dr, py, py // dr.tile_h, py % dr.tile_h, px0, gx0, sx)

        for lon_k in (12, 15, 18):
            wr = wc.tiles.get(f"N{lat_k:02d}E{lon_k:03d}")
            if wr and wr.available:
                px0, py0, gx0, gy0 = wr.tie_point
                sx, sy = wr.pixel_scale
                cy = int(round(py0 + (gy0 - lat) / sy))
                wc_row_cache[lon_k] = (wr, cy, px0, gx0, sx)

        dem_local = {}
        wc_local = {}
        for ix in range(w):
            idx = row_off + ix
            if land_mask is not None and land_mask[idx] == 0:
                continue
            lon = col_lons[ix]
            lon_i = int(math.floor(lon))
            h_val = 0.0
            dinfo = dem_row_cache.get(lon_i)
            if dinfo:
                dr, py, ty, ly, px0, gx0, sx = dinfo
                px = int(round(px0 + (lon - gx0) / sx))
                if 0 <= px < dr.width:
                    tx = px // dr.tile_w
                    dkey = (lon_i, tx, ty)
                    tile = dem_local.get(dkey)
                    if tile is None and dkey not in dem_local:
                        tile = dr._get_tile(tx, ty)
                        dem_local[dkey] = tile
                    if tile:
                        val = tile[ly * dr.tile_w + (px % dr.tile_w)]
                        if not math.isnan(val) and -50 < val < 4000:
                            h_val = max(0.0, float(val))
            struct.pack_into("<h", elev_arr, idx * 2, int(round(h_val)))

            lon_k = 12 if lon < 15.0 else (15 if lon < 18.0 else 18)
            winfo = wc_row_cache.get(lon_k)
            if winfo:
                wr, cy, px0, gx0, sx = winfo
                cx = int(round(px0 + (lon - gx0) / sx))
                if 0 <= cx < wr.width and 0 <= cy < wr.height:
                    counts = {}
                    veg_hits = 0
                    land_hits = 0
                    w_tw = wr.tile_w
                    w_th = wr.tile_h
                    for dy in (-3, 0, 3):
                        py = max(0, min(wr.height - 1, cy + dy))
                        ty = py // w_th
                        ly_off = (py % w_th) * w_tw
                        for dx in (-3, 0, 3):
                            px = max(0, min(wr.width - 1, cx + dx))
                            tx = px // w_tw
                            wkey = (lon_k, tx, ty)
                            t = wc_local.get(wkey)
                            if t is None and wkey not in wc_local:
                                t = wr._get_tile(tx, ty)
                                wc_local[wkey] = t
                            if not t:
                                continue
                            cls = t[ly_off + (px % w_tw)]
                            if cls == 0:
                                continue
                            if cls != 80:
                                land_hits += 1
                                counts[cls] = counts.get(cls, 0) + 1
                                if cls in (10, 20, 40):
                                    veg_hits += 1
                    if land_hits == 0:
                        dom_cls, veg_pct = 80, 0
                    else:
                        if counts.get(50, 0) >= max(2, land_hits * 0.25):
                            dom_cls = 50
                        else:
                            dom_cls = max(counts.items(), key=lambda kv: kv[1])[0]
                        veg_pct = int(round((veg_hits / land_hits) * 100))
                else:
                    dom_cls, veg_pct = 80, 0
            else:
                dom_cls, veg_pct = 80, 0
            lc_arr[idx] = dom_cls
            veg_arr[idx] = veg_pct

        if (iy + 1) % 70 == 0:
            print(f"   sampled DEM+WC row {iy + 1}/{h}")

    meta = {
        "lonMin": lon_min,
        "lonMax": lon_max,
        "latMin": lat_min,
        "latMax": lat_max,
        "width": w,
        "height": h,
        "unitScaleM": 1,
    }

    # Build extended high-res Sibenik-Zirje + Krka Gorge + Prokljan + Skradin inset (~185m grid)
    sib_lon0, sib_lon1 = 15.56, 15.96
    sib_lat0, sib_lat1 = 43.61, 43.845
    sib_w, sib_h = 200, 136
    sib_elev = bytearray(sib_w * sib_h * 2)
    sib_lc = bytearray(sib_w * sib_h)
    sib_veg = bytearray(sib_w * sib_h)
    for i in range(sib_w * sib_h):
        sib_lc[i] = 80

    dem_sib = dem_readers[(43, 15)]
    wc_sib = wc.tiles["N42E015"]
    if dem_sib.available and wc_sib.available:
        d_px0, d_py0, d_gx0, d_gy0 = dem_sib.tie_point
        d_sx, d_sy = dem_sib.pixel_scale
        w_px0, w_py0, w_gx0, w_gy0 = wc_sib.tie_point
        w_sx, w_sy = wc_sib.pixel_scale
        for iy in range(sib_h):
            lat = sib_lat0 + (iy / (sib_h - 1)) * (sib_lat1 - sib_lat0)
            cy = int(round(d_py0 + (d_gy0 - lat) / d_sy))
            wcy = int(round(w_py0 + (w_gy0 - lat) / w_sy))
            for ix in range(sib_w):
                lon = sib_lon0 + (ix / (sib_w - 1)) * (sib_lon1 - sib_lon0)
                cx = int(round(d_px0 + (lon - d_gx0) / d_sx))
                center_h = 0.0
                max_h = 0.0
                for dy in (-2, 0, 2):
                    py = max(0, min(dem_sib.height - 1, cy + dy))
                    ty, ly = py // dem_sib.tile_h, py % dem_sib.tile_h
                    for dx in (-2, 0, 2):
                        px = max(0, min(dem_sib.width - 1, cx + dx))
                        t = dem_sib._get_tile(px // dem_sib.tile_w, ty)
                        if not t:
                            continue
                        v = t[ly * dem_sib.tile_w + (px % dem_sib.tile_w)]
                        if not math.isnan(v) and -50 < v < 4000:
                            vh = max(0.0, float(v))
                            if dx == 0 and dy == 0:
                                center_h = vh
                            if vh > max_h:
                                max_h = vh
                h_res = center_h * 0.45 + max_h * 0.55 if max_h > 0.5 else center_h
                idx = iy * sib_w + ix
                struct.pack_into("<h", sib_elev, idx * 2, int(round(h_res)))

                wcx = int(round(w_px0 + (lon - w_gx0) / w_sx))
                counts = {}
                veg_hits = 0
                land_hits = 0
                for dy in (-3, 0, 3):
                    py = max(0, min(wc_sib.height - 1, wcy + dy))
                    ty, ly = py // wc_sib.tile_h, py % wc_sib.tile_h
                    for dx in (-3, 0, 3):
                        px = max(0, min(wc_sib.width - 1, wcx + dx))
                        t = wc_sib._get_tile(px // wc_sib.tile_w, ty)
                        if not t:
                            continue
                        cls = t[ly * wc_sib.tile_w + (px % wc_sib.tile_w)]
                        if cls != 0 and cls != 80:
                            land_hits += 1
                            counts[cls] = counts.get(cls, 0) + 1
                            if cls in (10, 20, 40):
                                veg_hits += 1
                if land_hits == 0:
                    sib_lc[idx] = 80
                    sib_veg[idx] = 0
                else:
                    sib_lc[idx] = 50 if counts.get(50, 0) >= max(2, land_hits * 0.25) else max(counts.items(), key=lambda kv: kv[1])[0]
                    sib_veg[idx] = int(round((veg_hits / land_hits) * 100))

    sib_meta = {
        "lonMin": sib_lon0,
        "lonMax": sib_lon1,
        "latMin": sib_lat0,
        "latMax": sib_lat1,
        "width": sib_w,
        "height": sib_h,
        "unitScaleM": 1,
    }

    real_js = (
        "// Auto-generated from Copernicus DEM GLO-30 COG & ESA WorldCover 10m v200 COG (CC BY 4.0)\n"
        f"export const DALMATIA_REAL_META = {json.dumps(meta)};\n"
        f'export const DALMATIA_ELEV_INT16_B64 = "{base64.b64encode(bytes(elev_arr)).decode("ascii")}";\n'
        f'export const DALMATIA_WORLDCOVER_U8_B64 = "{base64.b64encode(bytes(lc_arr)).decode("ascii")}";\n'
        f'export const DALMATIA_VEGPCT_U8_B64 = "{base64.b64encode(bytes(veg_arr)).decode("ascii")}";\n\n'
        "// High-resolution Sibenik-to-Zirje + Krka-Prokljan-Skradin inset (Copernicus DEM GLO-30 + ESA WorldCover 10m v200)\n"
        f"export const DALMATIA_SIBENIK_META = {json.dumps(sib_meta)};\n"
        f'export const DALMATIA_SIBENIK_ELEV_INT16_B64 = "{base64.b64encode(bytes(sib_elev)).decode("ascii")}";\n'
        f'export const DALMATIA_SIBENIK_WORLDCOVER_U8_B64 = "{base64.b64encode(bytes(sib_lc)).decode("ascii")}";\n'
        f'export const DALMATIA_SIBENIK_VEGPCT_U8_B64 = "{base64.b64encode(bytes(sib_veg)).decode("ascii")}";\n'
    )
    with open(REAL_JS_PATH, "w", encoding="utf-8") as f:
        f.write(real_js)
    print(f"   Wrote {REAL_JS_PATH} ({os.path.getsize(REAL_JS_PATH) // 1024} KB)")


def main():
    wc = WorldCoverMosaic()
    if not all(r.available for r in wc.tiles.values()):
        raise RuntimeError("One or more ESA WorldCover 10m COG tiles are unavailable")

    with open(COAST_JS_PATH, "r", encoding="utf-8") as f:
        txt = f.read()
    prefix = "export const CROATIA_COAST_DATA = "
    idx = txt.index(prefix)
    semi = txt.index(";", idx)
    data = json.loads(txt[idx + len(prefix) : semi])

    r18_old = data["features"][18]["geometry"]["coordinates"][0][0]

    print("[1/5] Extracting smooth 10m WorldCover coastlines & islands across all Croatian Adriatic zones...")

    # Zone 1: Istria (F[5]) + Brijuni
    arc_istria, isl_istria = wc.extract_zone(
        "Istria",
        13.46, 14.27, 44.75, 45.52, 0.00055, 0.00042,
        sea_seeds=[(13.48, 45.10), (14.20, 44.78)],
        fill_east_wall=False,
        fill_north_wall=True,
        keep_mainland_arc=((13.64282, 45.459448), (14.234682, 45.154574)),
        keep_islands_bounds=(13.48, 14.15, 44.76, 45.48),
        smooth_eps_island=0.00020,
        smooth_eps_main=0.00028,
    )

    # Zone 2: Primorje-Gorski (F[12]) - Kvarner mainland + Cres/Losinj/Krk/Rab
    arc_pg, isl_pg = wc.extract_zone(
        "Kvarner-Primorje",
        14.14, 15.05, 44.44, 45.38, 0.00052, 0.00038,
        sea_seeds=[(14.16, 44.80), (14.43, 45.31), (14.52, 45.28), (14.70, 45.10)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((14.234682, 45.154574), (14.881343, 45.0356)),
        keep_islands_bounds=(14.15, 14.95, 44.46, 45.34),
        smooth_eps_island=0.00022,
        smooth_eps_main=0.00026,
    )

    # Zone 3: Lika-Senj (F[9]) + Pag Island
    arc_ls, isl_ls = wc.extract_zone(
        "Lika-Senj + Pag",
        14.70, 15.46, 44.24, 45.06, 0.00050, 0.00036,
        sea_seeds=[(14.75, 44.65), (15.10, 44.30), (15.18, 44.45)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((14.881343, 45.0356), (15.293789, 44.364806)),
        keep_islands_bounds=(14.72, 15.26, 44.28, 44.76),
        smooth_eps_island=0.00022,
        smooth_eps_main=0.00026,
    )

    # Zone 4: North Dalmatia / Zadar (F[18] North) + Outer & Inner Zadar islands
    arc_zadar_n, isl_zadar_main = wc.extract_zone(
        "Zadar Archipelago",
        14.56, 15.74, 43.75, 44.46, 0.00048, 0.00036,
        sea_seeds=[(14.60, 44.00), (15.20, 44.08), (15.40, 43.92)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((15.29525, 44.3615), (15.71894, 43.76249)),
        keep_islands_bounds=(14.58, 15.68, 43.87, 44.44),
        smooth_eps_island=0.00020,
        smooth_eps_main=0.00024,
    )
    _, isl_zadar_se = wc.extract_zone(
        "Pasman-Vrgada seam",
        15.26, 15.62, 43.82, 44.00, 0.00035, 0.00026,
        sea_seeds=[(15.28, 43.92)],
        keep_islands_bounds=(15.32, 15.58, 43.84, 43.92),
        smooth_eps_island=0.00018,
    )

    # Zone 5: Kornati + Murter (F[20])
    _, isl_kornati_murter = wc.extract_zone(
        "Kornati-Murter",
        15.16, 15.74, 43.72, 43.92, 0.00032, 0.00024,
        sea_seeds=[(15.18, 43.80), (15.48, 43.75)],
        keep_islands_bounds=(15.18, 15.70, 43.735, 43.905),
        smooth_eps_island=0.00018,
    )

    # Zone 5b: Sibenik-Zirje + Krka Gorge + Lake Prokljan + Skradin Passage (open passage from Kanal sv. Ante to Skradin!)
    arc_sibenik, isl_sibenik_zirje = wc.extract_zone(
        "Sibenik-Krka-Skradin + Zirje",
        15.58, 15.97, 43.61, 43.845, 0.00022, 0.00017,
        sea_seeds=[(15.60, 43.68)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((15.71894, 43.76249), (15.91224, 43.62744)),
        keep_islands_bounds=(15.585, 15.945, 43.615, 43.753),
        smooth_eps_island=0.00017,
        smooth_eps_main=0.00018,
    )

    # Zone 6: Split-Dalmatia Mainland (Primosten [15.91224,43.62744] -> Makarska -> Gradac cape [17.340,43.082])
    # + Split/Trogir/Brac/Hvar/Vis/Solta/Pakleni/Scedro
    arc_split, isl_split = wc.extract_zone(
        "Split-Brac-Hvar-Vis",
        15.88, 17.42, 42.95, 43.65, 0.00046, 0.00034,
        sea_seeds=[(15.90, 43.30), (16.35, 43.40), (16.36, 43.52), (16.65, 43.23)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((15.91224, 43.62744), (17.340, 43.082)),
        keep_islands_bounds=(15.90, 17.24, 42.97, 43.56),
        smooth_eps_island=0.00021,
        smooth_eps_main=0.00024,
    )

    # Zone 7: Remote outer Split-Dalmatia lighthouse islets (Palagruza)
    _, isl_palagruza = wc.extract_zone(
        "Palagruza",
        16.22, 16.37, 42.36, 42.42, 0.00025, 0.00020,
        sea_seeds=[(16.23, 42.37)],
        smooth_eps_island=0.00015,
    )

    # Zone 8: Dubrovnik-Neretva + Peljesac Mainland ([17.340,43.082] -> Prevlaka [18.5062,42.45293])
    # + Korcula, Mljet, Lastovo, Susac, Elaphiti, Lokrum
    arc_dub, isl_dub = wc.extract_zone(
        "Peljesac-Korcula-Mljet-Dubrovnik",
        16.46, 18.55, 42.38, 43.12, 0.00046, 0.00034,
        sea_seeds=[(16.48, 42.85), (17.10, 42.85), (17.44, 43.01), (17.600, 42.920), (17.66, 42.86), (17.95, 42.60)],
        fill_east_wall=True,
        fill_north_wall=True,
        keep_mainland_arc=((17.340, 43.082), (18.5062, 42.45293)),
        keep_islands_bounds=(16.48, 18.40, 42.40, 43.05),
        smooth_eps_island=0.00020,
        smooth_eps_main=0.00024,
    )

    # Assemble updated county coastlines & islands cleanly with cross-zone deduplication
    kept_centroids = []

    def dedup_islands(items):
        out = []
        for it in items:
            cx, cy = it["cx"], it["cy"]
            if all(math.hypot(cx - ox, cy - oy) > 0.012 for ox, oy in kept_centroids):
                kept_centroids.append((cx, cy))
                out.append([it["ring"]])
        return out

    # 1) F[5] Istria
    r5 = data["features"][5]["geometry"]["coordinates"][0][0]
    i5_end = r5.index([14.234682, 45.154574])
    new_r5 = round_ring([[13.64282, 45.459448]] + arc_istria[1:-1] + r5[i5_end:])
    data["features"][5]["geometry"]["coordinates"] = [[new_r5]] + dedup_islands(isl_istria)

    # 2) F[12] Primorje-Gorski
    r12 = data["features"][12]["geometry"]["coordinates"][0][0]
    i12_s = r12.index([14.234682, 45.154574])
    i12_e = r12.index([14.881343, 45.0356])
    new_r12 = round_ring(r12[: i12_s + 1] + arc_pg[1:-1] + r12[i12_e:])
    data["features"][12]["geometry"]["coordinates"] = [[new_r12]] + dedup_islands(isl_pg)

    # 3) F[9] Lika-Senj
    r9 = data["features"][9]["geometry"]["coordinates"][0][0]
    i9_s = r9.index([14.881343, 45.0356])
    new_r9 = round_ring(r9[: i9_s + 1] + arc_ls[1:-1] + [r9[0]])
    data["features"][9]["geometry"]["coordinates"] = [[new_r9]] + dedup_islands(isl_ls)

    # 4) F[18] Zadar-Split-Dubrovnik mainland + Zadar islands (with open Kanal sv. Ante -> Krka -> Prokljan -> Skradin!)
    idx_tail = r18_old.index([18.5062, 42.45293])
    main18 = (
        [[15.29525, 44.3615]]
        + arc_zadar_n[1:-1]
        + arc_sibenik
        + arc_split[1:]
        + arc_dub[1:-1]
        + r18_old[idx_tail:]
    )
    new_r18 = round_ring(main18)
    data["features"][18]["geometry"]["coordinates"] = [[new_r18]] + dedup_islands(isl_zadar_main + isl_zadar_se)

    # 5) F[20] Sibenik-Knin (high-res Sibenik-Zirje islands first + Kornati + Murter)
    sib_polys_dedup = dedup_islands(isl_sibenik_zirje)
    sk_filtered = [c for c in isl_kornati_murter if not (c["cx"] >= 15.58 and c["cy"] <= 43.753)]
    data["features"][20]["geometry"]["coordinates"] = sib_polys_dedup + dedup_islands(sk_filtered)

    # 6) F[14] Split-Dalmatia
    data["features"][14]["geometry"]["coordinates"] = dedup_islands(isl_split + isl_palagruza)

    # 7) F[3] Dubrovnik-Neretva
    data["features"][3]["geometry"]["coordinates"] = dedup_islands(isl_dub)

    neighbor_polys = build_neighbor_mainland_rings(wc)

    print("[3/5] Writing updated croatiaCoastData.js with validated Adriatic coastlines, islands, Skradin passage, and eastern mainland closure...")
    coast_header = txt[:idx]
    coast_out = (
        coast_header
        + "export const CROATIA_COAST_DATA = "
        + json.dumps(data, separators=(",", ":"))
        + ";\n\n"
        + "// Continuous Slovenia/Trieste, Herzegovina/Bosnia, and Montenegro eastern Adriatic closure\n"
        + "export const ADRIATIC_NEIGHBOR_POLYGONS = "
        + json.dumps(neighbor_polys, separators=(",", ":"))
        + ";\n"
    )
    with open(COAST_JS_PATH, "w", encoding="utf-8") as f:
        f.write(coast_out)
    print(f"   Wrote {COAST_JS_PATH} ({len(coast_out) // 1024} KB)")

    all_rings = []
    for feat in data["features"]:
        for poly in feat["geometry"]["coordinates"]:
            if poly:
                all_rings.append(poly[0])
    for poly in neighbor_polys:
        if poly:
            all_rings.append(poly[0])

    if "--only-coast" not in sys.argv:
        update_bathymetry_emodnet()
        update_real_elevation_and_wc(wc, all_rings)
    print("All Adriatic geospatial validation & refinement complete!")


if __name__ == "__main__":
    if "--only-bathymetry" in sys.argv:
        update_bathymetry_emodnet()
    else:
        wc_mosaic = WorldCoverMosaic()
        if "--only-real" in sys.argv:
            with open(COAST_JS_PATH, "r", encoding="utf-8") as f:
                c_txt = f.read()
            p_idx = c_txt.index("export const CROATIA_COAST_DATA = ") + len("export const CROATIA_COAST_DATA = ")
            c_data = json.loads(c_txt[p_idx : c_txt.index(";", p_idx)])
            rings = [poly[0] for feat in c_data["features"] for poly in feat["geometry"]["coordinates"] if poly]
            if "export const ADRIATIC_NEIGHBOR_POLYGONS = " in c_txt:
                n_idx = c_txt.index("export const ADRIATIC_NEIGHBOR_POLYGONS = ") + len("export const ADRIATIC_NEIGHBOR_POLYGONS = ")
                n_data = json.loads(c_txt[n_idx : c_txt.index(";", n_idx)])
                rings.extend(poly[0] for poly in n_data if poly)
            update_real_elevation_and_wc(wc_mosaic, rings)
        elif "--only-neighbors" in sys.argv:
            with open(COAST_JS_PATH, "r", encoding="utf-8") as f:
                txt = f.read()
            nbr_marker = "\n// Continuous Slovenia/Trieste"
            base = txt[: txt.index(nbr_marker)] if nbr_marker in txt else txt
            npolys = build_neighbor_mainland_rings(wc_mosaic)
            with open(COAST_JS_PATH, "w", encoding="utf-8") as f:
                f.write(
                    base.rstrip()
                    + "\n\n// Continuous Slovenia/Trieste, Herzegovina/Bosnia, and Montenegro eastern Adriatic closure\n"
                    + "export const ADRIATIC_NEIGHBOR_POLYGONS = "
                    + json.dumps(npolys, separators=(",", ":"))
                    + ";\n"
                )
            print("Updated neighbor mainland closure cleanly!")
        else:
            main()
