#!/usr/bin/env python3
"""
Builds Dalmatia real-data packs for Meridian Passage using pure Python 3 stdlib:
1. Copernicus DEM GLO-30 COG (30m elevation, HTTP Range requests, TIFF Predictor=3 float32)
2. ESA WorldCover 10m v200 COG (CC BY 4.0, HTTP Range requests, land-cover classes)
3. OpenStreetMap Croatia PBF (/tmp/croatia-latest.osm.pbf, ODbL 1.0):
   buildings, piers/quays/breakwaters/marinas, beaches, and lighthouses.

Outputs:
  - src/world/dalmatiaRealData.js
  - src/world/dalmatiaOsmData.js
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
import zlib

LON_MIN = 14.78
LON_MAX = 18.26
LAT_MIN = 42.54
LAT_MAX = 44.24
GRID_W = 560
GRID_H = 320

PBF_PATH = "/tmp/croatia-latest.osm.pbf"
OUT_REAL_JS = "src/world/dalmatiaRealData.js"
OUT_OSM_JS = "src/world/dalmatiaOsmData.js"

# Harbor / coastal town focal centers to prioritize buildings & waterfront infrastructure
HARBOR_FOCI = [
    (15.221, 44.116),  # Zadar
    (15.326, 43.784),  # Kornati
    (15.844, 43.722),  # Sibenik
    (16.251, 43.517),  # Trogir
    (16.439, 43.505),  # Split
    (16.548, 43.382),  # Supetar / Brac
    (16.442, 43.171),  # Hvar
    (16.183, 43.062),  # Vis
    (17.020, 43.296),  # Makarska
    (17.136, 42.961),  # Korcula
    (18.111, 42.640),  # Dubrovnik
    (18.218, 42.581),  # Cavtat
]


class RemoteCogReader:
    """Minimal pure-stdlib HTTP Range GeoTIFF (Classic TIFF & BigTIFF) tile reader."""

    def __init__(self, url: str):
        self.url = url
        self.tile_cache = {}
        self.available = True
        self.width = 0
        self.height = 0
        self.tile_w = 1024
        self.tile_h = 1024
        self.bits = 8
        self.sample_format = 1
        self.compression = 1
        self.predictor = 1
        self.tile_offsets = []
        self.tile_counts = []
        self.tie_point = None  # (pixel_x, pixel_y, geo_x, geo_y)
        self.pixel_scale = None  # (scale_x, scale_y)
        self._load_header()

    _conn_pool = {}

    def _fetch_range(self, start: int, length: int) -> bytes:
        import http.client
        import urllib.parse

        parsed = urllib.parse.urlsplit(self.url)
        host = parsed.netloc
        path = parsed.path + (f"?{parsed.query}" if parsed.query else "")
        headers = {
            "Range": f"bytes={start}-{start + length - 1}",
            "Connection": "keep-alive",
        }
        for attempt in range(3):
            try:
                conn = RemoteCogReader._conn_pool.get(host)
                if conn is None:
                    conn = http.client.HTTPSConnection(host, timeout=30)
                    RemoteCogReader._conn_pool[host] = conn
                conn.request("GET", path, headers=headers)
                resp = conn.getresponse()
                body = resp.read()
                if resp.status == 404:
                    raise FileNotFoundError(self.url)
                if resp.status not in (200, 206):
                    raise RuntimeError(f"HTTP {resp.status} for {self.url}")
                return body
            except FileNotFoundError:
                raise
            except Exception:
                old = RemoteCogReader._conn_pool.pop(host, None)
                if old is not None:
                    try:
                        old.close()
                    except Exception:
                        pass
                if attempt == 2:
                    raise
                time.sleep(0.3 * (attempt + 1))
        return b""

    def _load_header(self):
        try:
            head = self._fetch_range(0, 16384)
        except FileNotFoundError:
            self.available = False
            return

        endian = "<" if head[:2] == b"II" else ">"
        magic = struct.unpack(endian + "H", head[2:4])[0]
        tags = {}

        if magic == 42:
            ifd_offset = struct.unpack(endian + "I", head[4:8])[0]
            if ifd_offset + 6000 > len(head):
                buf = self._fetch_range(ifd_offset, 16384)
                base = ifd_offset
            else:
                buf = head
                base = 0
            pos = ifd_offset - base
            num_entries = struct.unpack(endian + "H", buf[pos : pos + 2])[0]
            pos += 2
            type_sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8}
            type_fmt = {1: "B", 2: "B", 3: "H", 4: "I", 6: "b", 8: "h", 9: "i", 11: "f", 12: "d"}

            def read_vals(dtype, count, val_bytes):
                sz = type_sizes.get(dtype, 1) * count
                if sz <= 4:
                    raw = val_bytes[:sz]
                else:
                    off = struct.unpack(endian + "I", val_bytes)[0]
                    if off >= base and off + sz <= base + len(buf):
                        raw = buf[off - base : off - base + sz]
                    else:
                        raw = self._fetch_range(off, sz)
                if dtype in type_fmt:
                    return list(struct.unpack(endian + f"{count}{type_fmt[dtype]}", raw))
                return raw

            for _ in range(num_entries):
                tag, dtype, count = struct.unpack(endian + "HHI", buf[pos : pos + 8])
                val_bytes = buf[pos + 8 : pos + 12]
                pos += 12
                if tag in (256, 257, 258, 259, 317, 322, 323, 324, 325, 339, 33550, 33922):
                    tags[tag] = read_vals(dtype, count, val_bytes)
        elif magic == 43:
            # BigTIFF
            _, _, ifd_offset = struct.unpack(endian + "HHQ", head[4:16])
            buf = self._fetch_range(ifd_offset, 32768)
            base = ifd_offset
            pos = 0
            num_entries = struct.unpack(endian + "Q", buf[pos : pos + 8])[0]
            pos += 8
            type_sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8}
            type_fmt = {1: "B", 2: "B", 3: "H", 4: "I", 6: "b", 8: "h", 9: "i", 11: "f", 12: "d", 16: "Q", 17: "q", 18: "Q"}

            def read_vals(dtype, count, val_bytes):
                sz = type_sizes.get(dtype, 1) * count
                if sz <= 8:
                    raw = val_bytes[:sz]
                else:
                    off = struct.unpack(endian + "Q", val_bytes)[0]
                    if off >= base and off + sz <= base + len(buf):
                        raw = buf[off - base : off - base + sz]
                    else:
                        raw = self._fetch_range(off, sz)
                if dtype in type_fmt:
                    return list(struct.unpack(endian + f"{count}{type_fmt[dtype]}", raw))
                return raw

            for _ in range(num_entries):
                tag, dtype, count = struct.unpack(endian + "HHQ", buf[pos : pos + 12])
                val_bytes = buf[pos + 12 : pos + 20]
                pos += 20
                if tag in (256, 257, 258, 259, 317, 322, 323, 324, 325, 339, 33550, 33922):
                    tags[tag] = read_vals(dtype, count, val_bytes)
        else:
            raise ValueError(f"Unsupported TIFF magic {magic} for {self.url}")

        self.width = tags[256][0]
        self.height = tags[257][0]
        self.bits = tags[258][0]
        self.compression = tags.get(259, [1])[0]
        self.predictor = tags.get(317, [1])[0]
        self.tile_w = tags[322][0]
        self.tile_h = tags[323][0]
        self.tile_offsets = tags[324]
        self.tile_counts = tags[325]
        self.sample_format = tags.get(339, [1])[0]
        scale = tags[33550]
        tie = tags[33922]
        self.pixel_scale = (scale[0], scale[1])
        self.tie_point = (tie[0], tie[1], tie[3], tie[4])
        self.endian = endian

    def _get_tile(self, tx: int, ty: int):
        if not self.available:
            return None
        key = (tx, ty)
        if key in self.tile_cache:
            # Refresh LRU position
            val = self.tile_cache.pop(key)
            self.tile_cache[key] = val
            return val
        cap = 160 if self.bits == 8 else 24
        while len(self.tile_cache) >= cap:
            self.tile_cache.pop(next(iter(self.tile_cache)))
        tiles_across = (self.width + self.tile_w - 1) // self.tile_w
        tile_idx = ty * tiles_across + tx
        if tile_idx < 0 or tile_idx >= len(self.tile_offsets):
            return None
        off = self.tile_offsets[tile_idx]
        cnt = self.tile_counts[tile_idx]
        if cnt == 0 or off == 0:
            self.tile_cache[key] = None
            return None
        comp_data = self._fetch_range(off, cnt)
        raw = zlib.decompress(comp_data) if self.compression == 8 else comp_data

        if self.bits == 32 and self.sample_format == 3 and self.predictor == 3:
            # Floating-point horizontal differencing + byte transposition
            tw = self.tile_w
            th = self.tile_h
            row_bytes = tw * 4
            out = bytearray(tw * th * 4)
            tw2 = tw * 2
            tw3 = tw * 3
            for r in range(th):
                rstart = r * row_bytes
                row = bytearray(raw[rstart : rstart + row_bytes])
                acc = row[0]
                for i in range(1, row_bytes):
                    acc = (acc + row[i]) & 0xFF
                    row[i] = acc
                dstart = r * row_bytes
                dend = dstart + row_bytes
                out[dstart:dend:4] = row[0:tw]
                out[dstart + 1 : dend : 4] = row[tw:tw2]
                out[dstart + 2 : dend : 4] = row[tw2:tw3]
                out[dstart + 3 : dend : 4] = row[tw3:row_bytes]
            vals = struct.unpack(f">{tw * th}f", out)
            self.tile_cache[key] = vals
            return vals
        elif self.bits == 8:
            if self.predictor == 2:
                arr = bytearray(raw)
                for r in range(self.tile_h):
                    base = r * self.tile_w
                    acc = arr[base]
                    for i in range(1, self.tile_w):
                        acc = (acc + arr[base + i]) & 0xFF
                        arr[base + i] = acc
                vals = bytes(arr)
            else:
                vals = raw
            self.tile_cache[key] = vals
            return vals
        raise ValueError(f"Unsupported sample format bits={self.bits} fmt={self.sample_format} pred={self.predictor}")

    def sample_geo(self, lon: float, lat: float):
        if not self.available or not self.tie_point:
            return None
        px0, py0, gx0, gy0 = self.tie_point
        sx, sy = self.pixel_scale
        px = int(round(px0 + (lon - gx0) / sx))
        py = int(round(py0 + (gy0 - lat) / sy))
        if px < 0 or px >= self.width or py < 0 or py >= self.height:
            return None
        tx = px // self.tile_w
        ty = py // self.tile_h
        tile = self._get_tile(tx, ty)
        if tile is None:
            return None
        lx = px % self.tile_w
        ly = py % self.tile_h
        return tile[ly * self.tile_w + lx]

    def sample_wc_neighborhood(self, lon: float, lat: float):
        """Sample a 5x5 (~50m) patch of ESA WorldCover 10m pixels to get dominant land cover & veg fraction."""
        if not self.available or not self.tie_point:
            return (80, 0)
        px0, py0, gx0, gy0 = self.tie_point
        sx, sy = self.pixel_scale
        cx = int(round(px0 + (lon - gx0) / sx))
        cy = int(round(py0 + (gy0 - lat) / sy))
        if cx < 0 or cx >= self.width or cy < 0 or cy >= self.height:
            return (80, 0)

        counts = {}
        veg_hits = 0
        land_hits = 0
        for dy in (-4, -2, 0, 2, 4):
            py = max(0, min(self.height - 1, cy + dy))
            ty = py // self.tile_h
            ly = py % self.tile_h
            for dx in (-4, -2, 0, 2, 4):
                px = max(0, min(self.width - 1, cx + dx))
                tx = px // self.tile_w
                tile = self._get_tile(tx, ty)
                if tile is None:
                    continue
                cls = tile[ly * self.tile_w + (px % self.tile_w)]
                if cls == 0:
                    continue
                if cls != 80:
                    land_hits += 1
                    counts[cls] = counts.get(cls, 0) + 1
                    if cls in (10, 20, 40):
                        veg_hits += 1
                elif not counts:
                    counts[80] = counts.get(80, 0) + 1

        if land_hits == 0:
            return (80, 0)
        # Remove water if land classes exist
        counts.pop(80, None)
        # Prioritize built-up (50) if at least ~20% of land samples in 50m cell are built-up
        if counts.get(50, 0) >= max(2, land_hits * 0.22):
            dom = 50
        else:
            dom = max(counts.items(), key=lambda kv: kv[1])[0]
        tree_pct = int(round((veg_hits / land_hits) * 100))
        return (dom, tree_pct)


def build_dem_and_worldcover():
    print("[1/3] Fetching Copernicus DEM 30m COG tiles over Dalmatia...")
    dem_readers = {}
    for lat_i in (42, 43, 44):
        for lon_i in (14, 15, 16, 17, 18):
            name = f"Copernicus_DSM_COG_10_N{lat_i:02d}_00_E{lon_i:03d}_00_DEM"
            url = f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"
            dem_readers[(lat_i, lon_i)] = RemoteCogReader(url)

    print("[2/3] Fetching ESA WorldCover 10m v200 COG tiles over Dalmatia...")
    wc_readers = {}
    for lon_i in (12, 15, 18):
        url = f"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E{lon_i:03d}_Map.tif"
        wc_readers[lon_i] = RemoteCogReader(url)

    elev_arr = bytearray(GRID_W * GRID_H * 2)
    lc_arr = bytearray(GRID_W * GRID_H)
    veg_arr = bytearray(GRID_W * GRID_H)

    for iy in range(GRID_H):
        lat = LAT_MIN + (iy / (GRID_H - 1)) * (LAT_MAX - LAT_MIN)
        dem_lat_i = int(math.floor(lat))
        for ix in range(GRID_W):
            lon = LON_MIN + (ix / (GRID_W - 1)) * (LON_MAX - LON_MIN)
            dem_lon_i = int(math.floor(lon))
            dr = dem_readers.get((dem_lat_i, dem_lon_i))
            h = 0.0
            if dr and dr.available:
                val = dr.sample_geo(lon, lat)
                if val is not None and not math.isnan(val) and val > -50 and val < 4000:
                    h = max(0.0, val)
            idx = iy * GRID_W + ix
            struct.pack_into("<h", elev_arr, idx * 2, int(round(h)))

            wc_lon = 12 if lon < 15.0 else (15 if lon < 18.0 else 18)
            wr = wc_readers.get(wc_lon)
            if wr and wr.available:
                dom_cls, veg_pct = wr.sample_wc_neighborhood(lon, lat)
            else:
                dom_cls, veg_pct = (80, 0)
            lc_arr[idx] = dom_cls
            veg_arr[idx] = veg_pct
        if (iy + 1) % 64 == 0:
            print(f"   sampled row {iy + 1}/{GRID_H}")

    return bytes(elev_arr), bytes(lc_arr), bytes(veg_arr)


# ---------------- Pure-Python OSM PBF Decoder ----------------

def _read_varint(buf: bytes, pos: int):
    result = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7


def _zigzag_decode(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def _iter_pb_fields(buf: bytes):
    pos = 0
    n = len(buf)
    while pos < n:
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 7
        if wire_type == 0:
            val, pos = _read_varint(buf, pos)
            yield field_num, 0, val
        elif wire_type == 2:
            length, pos = _read_varint(buf, pos)
            yield field_num, 2, buf[pos : pos + length]
            pos += length
        elif wire_type == 1:
            yield field_num, 1, buf[pos : pos + 8]
            pos += 8
        elif wire_type == 5:
            yield field_num, 5, buf[pos : pos + 4]
            pos += 4
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type}")


def _decode_packed_varints(buf: bytes, signed: bool = False):
    pos = 0
    n = len(buf)
    out = []
    while pos < n:
        v, pos = _read_varint(buf, pos)
        out.append(_zigzag_decode(v) if signed else v)
    return out


def _near_coast_focus(lon: float, lat: float) -> float:
    """Rough priority score (lower = closer to Dalmatian harbors/island archipelagos)."""
    best = 999.0
    for flon, flat in HARBOR_FOCI:
        d = math.hypot((lon - flon) * math.cos(math.radians(lat)), lat - flat)
        if d < best:
            best = d
    # Also keep Split/Sibenik/Zadar/Hvar/Korcula/Dubrovnik coastal band high priority
    return best


def parse_osm_dalmatia(elev_bytes: bytes):
    if not os.path.exists(PBF_PATH):
        raise FileNotFoundError(f"Missing OSM PBF at {PBF_PATH}")

    print(f"[3/3] Streaming OSM PBF {PBF_PATH}...")
    # Pass 1: collect coastal nodes & target ways in Dalmatia bbox
    # Wait: in OSM PBF, all nodes appear BEFORE all ways! So a single sequential pass works if we store
    # quantized coordinates of ALL nodes inside the Dalmatia coastal bbox!
    # Wait: how many nodes are inside lon 14.78..18.26, lat 42.54..44.24 in Croatia PBF?
    # Usually ~3-5 million nodes; storing int32 lat/lon in compact arrays or dict uses ~250MB RAM easily within 64-bit Python.
    # Let's store node_coords only for nodes inside bbox + margin in two parallel dicts or compact list? A dict of 3M ints takes ~200MB.
    # Even tighter: pack (lon, lat) as one 64-bit Python int `(qLon << 32) | qLat`! That saves ~40% RAM!

    node_coords = {}  # nid -> (int(lon*1e6) << 32) | (int(lat*1e6) & 0xffffffff)
    buildings = []    # (priority, lon, lat, widthM, depthM, yawRad, heightCat)
    piers = []        # (lon1, lat1, lon2, lat2, widthM, kind)
    beaches = []      # (lon, lat, lengthM, yawRad)
    lighthouses = []  # (lon, lat, heightM)

    b_min_lon = LON_MIN - 0.03
    b_max_lon = LON_MAX + 0.03
    b_min_lat = LAT_MIN - 0.03
    b_max_lat = LAT_MAX + 0.03

    # Helper to test if a point is near the sea (any DEM cell <= 8m or zero in 4x4km around lon,lat)
    def is_coastal_tile(lon: float, lat: float) -> bool:
        fx = ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * (GRID_W - 1)
        fy = ((lat - LAT_MIN) / (LAT_MAX - LAT_MIN)) * (GRID_H - 1)
        ix = max(0, min(GRID_W - 1, int(round(fx))))
        iy = max(0, min(GRID_H - 1, int(round(fy))))
        # Check 5x5 DEM window (~2.5 km) for sea (elev == 0)
        for dy in range(-5, 6, 2):
            yy = max(0, min(GRID_H - 1, iy + dy))
            for dx in range(-5, 6, 2):
                xx = max(0, min(GRID_W - 1, ix + dx))
                if struct.unpack_from("<h", elev_bytes, (yy * GRID_W + xx) * 2)[0] <= 1:
                    return True
        return False

    cos_mid = math.cos(math.radians(43.4))
    m_per_deg_lat = 111120.0
    m_per_deg_lon = 111120.0 * cos_mid

    def fetch_ring_geom(refs):
        pts = []
        for nid in refs:
            packed = node_coords.get(nid)
            if packed is None:
                return None
            qlon = packed >> 32
            qlat = packed & 0xFFFFFFFF
            if qlat & 0x80000000:
                qlat -= 0x100000000
            if qlon & 0x80000000:
                qlon -= 0x100000000
            pts.append((qlon * 1e-6, qlat * 1e-6))
        return pts

    with open(PBF_PATH, "rb") as f:
        block_count = 0
        while True:
            hdr_len_bytes = f.read(4)
            if not hdr_len_bytes:
                break
            hdr_len = struct.unpack(">I", hdr_len_bytes)[0]
            hdr_buf = f.read(hdr_len)
            btype = ""
            datasize = 0
            for fnum, wtype, val in _iter_pb_fields(hdr_buf):
                if fnum == 1:
                    btype = val.decode("utf-8", errors="ignore")
                elif fnum == 3:
                    datasize = val
            blob_buf = f.read(datasize)
            if btype != "OSMData":
                continue

            raw_block = None
            for fnum, wtype, val in _iter_pb_fields(blob_buf):
                if fnum == 1:
                    raw_block = val
                    break
                elif fnum == 3:
                    raw_block = zlib.decompress(val)
                    break
            if raw_block is None:
                continue

            block_count += 1
            strings = []
            pgroups = []
            granularity = 100
            lat_offset = 0
            lon_offset = 0

            for fnum, wtype, val in _iter_pb_fields(raw_block):
                if fnum == 1:
                    for sf, _, sval in _iter_pb_fields(val):
                        if sf == 1:
                            strings.append(sval.decode("utf-8", errors="replace"))
                elif fnum == 2:
                    pgroups.append(val)
                elif fnum == 17:
                    granularity = val
                elif fnum == 19:
                    lat_offset = val
                elif fnum == 20:
                    lon_offset = val

            for pg in pgroups:
                for pfnum, _, pval in _iter_pb_fields(pg):
                    if pfnum == 1:
                        # Single Node
                        nid = 0
                        nlat = 0
                        nlon = 0
                        k_idxs = []
                        v_idxs = []
                        for nf, _, nval in _iter_pb_fields(pval):
                            if nf == 1:
                                nid = nval
                            elif nf == 2:
                                k_idxs = _decode_packed_varints(nval)
                            elif nf == 3:
                                v_idxs = _decode_packed_varints(nval)
                            elif nf == 8:
                                nlat = _zigzag_decode(nval)
                            elif nf == 9:
                                nlon = _zigzag_decode(nval)
                        lat = 1e-9 * (lat_offset + granularity * nlat)
                        lon = 1e-9 * (lon_offset + granularity * nlon)
                        if b_min_lon <= lon <= b_max_lon and b_min_lat <= lat <= b_max_lat:
                            node_coords[nid] = (int(round(lon * 1e6)) << 32) | (int(round(lat * 1e6)) & 0xFFFFFFFF)
                            if k_idxs:
                                for ki, vi in zip(k_idxs, v_idxs):
                                    if strings[ki] == "man_made" and strings[vi] == "lighthouse":
                                        lighthouses.append((round(lon, 5), round(lat, 5), 24.0))
                    elif pfnum == 2:
                        # DenseNodes
                        d_ids = []
                        d_lats = []
                        d_lons = []
                        d_kvs = []
                        for df, _, dval in _iter_pb_fields(pval):
                            if df == 1:
                                d_ids = _decode_packed_varints(dval, signed=True)
                            elif df == 8:
                                d_lats = _decode_packed_varints(dval, signed=True)
                            elif df == 9:
                                d_lons = _decode_packed_varints(dval, signed=True)
                            elif df == 10:
                                d_kvs = _decode_packed_varints(dval, signed=False)
                        cid = clat = clon = 0
                        kv_pos = 0
                        n_kvs = len(d_kvs)
                        for idx_n in range(len(d_ids)):
                            cid += d_ids[idx_n]
                            clat += d_lats[idx_n]
                            clon += d_lons[idx_n]
                            lat = 1e-9 * (lat_offset + granularity * clat)
                            lon = 1e-9 * (lon_offset + granularity * clon)
                            is_lh = False
                            if kv_pos < n_kvs:
                                while kv_pos < n_kvs and d_kvs[kv_pos] != 0:
                                    k = strings[d_kvs[kv_pos]]
                                    v = strings[d_kvs[kv_pos + 1]] if kv_pos + 1 < n_kvs else ""
                                    if k == "man_made" and v == "lighthouse":
                                        is_lh = True
                                    kv_pos += 2
                                if kv_pos < n_kvs and d_kvs[kv_pos] == 0:
                                    kv_pos += 1
                            if b_min_lon <= lon <= b_max_lon and b_min_lat <= lat <= b_max_lat:
                                node_coords[cid] = (int(round(lon * 1e6)) << 32) | (int(round(lat * 1e6)) & 0xFFFFFFFF)
                                if is_lh:
                                    lighthouses.append((round(lon, 5), round(lat, 5), 24.0))
                    elif pfnum == 3:
                        # Way
                        keys = []
                        vals = []
                        refs = []
                        for wf, _, wval in _iter_pb_fields(pval):
                            if wf == 2:
                                keys = _decode_packed_varints(wval)
                            elif wf == 3:
                                vals = _decode_packed_varints(wval)
                            elif wf == 8:
                                raw_refs = _decode_packed_varints(wval, signed=True)
                                acc = 0
                                for r in raw_refs:
                                    acc += r
                                    refs.append(acc)
                        if not keys or len(refs) < 2:
                            continue
                        tags = {strings[k]: strings[v] for k, v in zip(keys, vals)}
                        mm = tags.get("man_made")
                        nat = tags.get("natural")
                        bld = tags.get("building")
                        lei = tags.get("leisure")

                        if bld:
                            pts = fetch_ring_geom(refs)
                            if not pts or len(pts) < 3:
                                continue
                            lon_c = sum(p[0] for p in pts) / len(pts)
                            lat_c = sum(p[1] for p in pts) / len(pts)
                            if not (LON_MIN <= lon_c <= LON_MAX and LAT_MIN <= lat_c <= LAT_MAX):
                                continue
                            if not is_coastal_tile(lon_c, lat_c):
                                continue
                            # Estimate principal orientation & bounding box from first edge
                            dx0 = (pts[1][0] - pts[0][0]) * m_per_deg_lon
                            dy0 = (pts[1][1] - pts[0][1]) * m_per_deg_lat
                            yaw = math.atan2(dy0, dx0)
                            ca, sa = math.cos(-yaw), math.sin(-yaw)
                            min_u = min_v = 1e9
                            max_u = max_v = -1e9
                            for px, py in pts:
                                rx = (px - lon_c) * m_per_deg_lon
                                ry = (py - lat_c) * m_per_deg_lat
                                u = rx * ca - ry * sa
                                v = rx * sa + ry * ca
                                if u < min_u: min_u = u
                                if u > max_u: max_u = u
                                if v < min_v: min_v = v
                                if v > max_v: max_v = v
                            w_m = max(4.5, min(28.0, max_u - min_u))
                            d_m = max(4.5, min(22.0, max_v - min_v))
                            levels = 2
                            if "building:levels" in tags:
                                try:
                                    levels = max(1, min(6, int(float(tags["building:levels"]))))
                                except Exception:
                                    levels = 2
                            elif bld in ("church", "cathedral", "tower", "public", "hotel"):
                                levels = 3
                            prio = _near_coast_focus(lon_c, lat_c)
                            buildings.append((prio, round(lon_c, 5), round(lat_c, 5), round(w_m, 1), round(d_m, 1), round(yaw, 3), levels))
                        elif mm in ("pier", "quay", "breakwater") or lei == "marina":
                            pts = fetch_ring_geom(refs)
                            if not pts:
                                continue
                            lon_c = sum(p[0] for p in pts) / len(pts)
                            lat_c = sum(p[1] for p in pts) / len(pts)
                            if not (LON_MIN <= lon_c <= LON_MAX and LAT_MIN <= lat_c <= LAT_MAX):
                                continue
                            kind = 0 if mm == "quay" else (1 if mm == "pier" else (2 if mm == "breakwater" else 3))
                            width_m = 6.0 if kind in (0, 2) else 3.2
                            # Emit clean sub-segments (max 24m..120m per polyline)
                            step = max(1, len(pts) // 4)
                            for i in range(0, len(pts) - 1, step):
                                p1 = pts[i]
                                p2 = pts[min(len(pts) - 1, i + step)]
                                seg_len = math.hypot((p2[0] - p1[0]) * m_per_deg_lon, (p2[1] - p1[1]) * m_per_deg_lat)
                                if seg_len >= 8.0 and seg_len <= 420.0:
                                    piers.append((round(p1[0], 5), round(p1[1], 5), round(p2[0], 5), round(p2[1], 5), width_m, kind))
                        elif nat == "beach":
                            pts = fetch_ring_geom(refs)
                            if not pts or len(pts) < 2:
                                continue
                            lon_c = sum(p[0] for p in pts) / len(pts)
                            lat_c = sum(p[1] for p in pts) / len(pts)
                            if not (LON_MIN <= lon_c <= LON_MAX and LAT_MIN <= lat_c <= LAT_MAX):
                                continue
                            p0, p1 = pts[0], pts[len(pts) // 2]
                            dx = (p1[0] - p0[0]) * m_per_deg_lon
                            dy = (p1[1] - p0[1]) * m_per_deg_lat
                            length_m = max(18.0, min(140.0, math.hypot(dx, dy) * 1.4))
                            yaw = math.atan2(dy, dx)
                            beaches.append((round(lon_c, 5), round(lat_c, 5), round(length_m, 1), round(yaw, 3)))
                        elif mm == "lighthouse":
                            pts = fetch_ring_geom(refs)
                            if pts:
                                lon_c = sum(p[0] for p in pts) / len(pts)
                                lat_c = sum(p[1] for p in pts) / len(pts)
                                if LON_MIN <= lon_c <= LON_MAX and LAT_MIN <= lat_c <= LAT_MAX:
                                    lighthouses.append((round(lon_c, 5), round(lat_c, 5), 26.0))

            if block_count % 200 == 0:
                print(f"   PBF blocks: {block_count} (nodes={len(node_coords)}, blds={len(buildings)}, piers={len(piers)})")

    # Prioritize and deduplicate slightly so bundle fits fast & clean
    buildings.sort(key=lambda b: b[0])
    # Also spatially stratify across Dalmatia so outer villages/islands keep representation:
    kept_blds = []
    cell_counts = {}
    for b in buildings:
        _, lon, lat, w_m, d_m, yaw, lv = b
        cell = (int(lon * 20), int(lat * 20))
        cnt = cell_counts.get(cell, 0)
        cap = 160 if _near_coast_focus(lon, lat) < 0.08 else 45
        if cnt < cap:
            cell_counts[cell] = cnt + 1
            kept_blds.append((lon, lat, w_m, d_m, yaw, lv))
        if len(kept_blds) >= 3400:
            break

    # Deduplicate piers & lighthouses
    piers = piers[:480]
    beaches = beaches[:360]

    # Spatial deduplication for lighthouses (within ~120m)
    kept_lh = []
    for lon, lat, hm in lighthouses:
        if all(math.hypot(lon - ox, lat - oy) > 0.0015 for ox, oy, _ in kept_lh):
            kept_lh.append((lon, lat, hm))

    print(f"   Final OSM pack: {len(kept_blds)} buildings, {len(piers)} pier segments, {len(beaches)} beaches, {len(kept_lh)} lighthouses")
    return kept_blds, piers, beaches, kept_lh


def main():
    elev_bytes, lc_bytes, veg_bytes = build_dem_and_worldcover()
    meta = {
        "lonMin": LON_MIN,
        "lonMax": LON_MAX,
        "latMin": LAT_MIN,
        "latMax": LAT_MAX,
        "width": GRID_W,
        "height": GRID_H,
        "unitScaleM": 1,
    }
    real_js = (
        "// Auto-generated from Copernicus DEM GLO-30 COG & ESA WorldCover 10m v200 COG (CC BY 4.0)\n"
        f"export const DALMATIA_REAL_META = {json.dumps(meta)};\n"
        f'export const DALMATIA_ELEV_INT16_B64 = "{base64.b64encode(elev_bytes).decode("ascii")}";\n'
        f'export const DALMATIA_WORLDCOVER_U8_B64 = "{base64.b64encode(lc_bytes).decode("ascii")}";\n'
        f'export const DALMATIA_VEGPCT_U8_B64 = "{base64.b64encode(veg_bytes).decode("ascii")}";\n'
    )
    with open(OUT_REAL_JS, "w", encoding="utf-8") as f:
        f.write(real_js)
    print(f"Wrote {OUT_REAL_JS} ({os.path.getsize(OUT_REAL_JS) // 1024} KB)")

    kept_blds, piers, beaches, kept_lh = parse_osm_dalmatia(elev_bytes)
    flat_blds = [x for row in kept_blds for x in row]
    flat_piers = [x for row in piers for x in row]
    flat_beaches = [x for row in beaches for x in row]
    flat_lh = [x for row in kept_lh for x in row]

    osm_js = (
        "// Auto-generated from OpenStreetMap Croatia PBF (ODbL 1.0)\n"
        f"export const DALMATIA_OSM_BUILDINGS = {json.dumps(flat_blds, separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_PIERS = {json.dumps(flat_piers, separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_BEACHES = {json.dumps(flat_beaches, separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_LIGHTHOUSES = {json.dumps(flat_lh, separators=(',', ':'))};\n"
    )
    with open(OUT_OSM_JS, "w", encoding="utf-8") as f:
        f.write(osm_js)
    print(f"Wrote {OUT_OSM_JS} ({os.path.getsize(OUT_OSM_JS) // 1024} KB)")


if __name__ == "__main__":
    main()
