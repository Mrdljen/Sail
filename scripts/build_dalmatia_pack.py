#!/usr/bin/env python3
"""
Builds compact real-data geospatial packs for Meridian Passage (Dalmatia corridor):
1. src/world/dalmatiaRealData.js — Copernicus DEM GLO-30 elevation + ESA WorldCover 10m v200 land cover
2. src/world/dalmatiaOsmData.js  — OpenStreetMap coastal buildings, piers/quays/breakwaters, pebble beaches, lighthouses

Uses only Python 3 standard library + HTTP Range COG requests + local /tmp/croatia-latest.osm.pbf.
"""

from __future__ import annotations

import base64
import json
import math
import os
import struct
import sys
import urllib.error
import urllib.request
import zlib
from collections import Counter
from typing import Dict, List, Optional, Tuple

# Dalmatia corridor bounds (covering Zadar -> Kornati -> Sibenik -> Split -> Hvar -> Korcula -> Dubrovnik)
LON_MIN = 14.78
LON_MAX = 18.26
LAT_MIN = 42.54
LAT_MAX = 44.24

GRID_W = 480
GRID_H = 270

OSM_PBF_PATH = "/tmp/croatia-latest.osm.pbf"
OUT_REAL_JS = "src/world/dalmatiaRealData.js"
OUT_OSM_JS = "src/world/dalmatiaOsmData.js"

# Key Dalmatian harbor & scenic focus points for prioritizing OSM building budget
DALMATIA_PORTS = [
    ("Zadar", 15.221, 44.116),
    ("Kornati", 15.326, 43.784),
    ("Sibenik", 15.885, 43.734),
    ("Trogir", 16.251, 43.517),
    ("Split", 16.439, 43.505),
    ("Supetar", 16.554, 43.385),
    ("Makarska", 17.018, 43.297),
    ("Hvar", 16.442, 43.171),
    ("Vis", 16.184, 43.061),
    ("Korcula", 17.136, 42.961),
    ("Dubrovnik", 18.111, 42.640),
    ("Cavtat", 18.218, 42.581),
    ("Primosten", 15.923, 43.586),
    ("Vodice", 15.777, 43.760),
    ("Biograd", 15.443, 43.938),
    ("Bol", 16.655, 43.261),
    ("Milna", 16.449, 43.326),
    ("Stari Grad", 16.597, 43.184),
    ("Vela Luka", 16.718, 42.962),
    ("Orebic", 17.177, 42.976),
    ("Ston", 17.696, 42.838),
]


def http_range_get(url: str, start: int, length: int) -> bytes:
    end = start + length - 1
    req = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


class CogReader:
    """Minimal Cloud-Optimized GeoTIFF reader over HTTP Range requests (classic TIFF v42)."""

    def __init__(self, url: str) -> None:
        self.url = url
        self.tile_cache: Dict[int, bytes] = {}
        self.exists = True

        try:
            head = http_range_get(url, 0, 16384)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                self.exists = False
                return
            raise

        bo = head[0:2]
        if bo == b"II":
            self.endian = "<"
        elif bo == b"MM":
            self.endian = ">"
        else:
            raise ValueError(f"Unknown TIFF byte order {bo!r} for {url}")

        ver = struct.unpack(self.endian + "H", head[2:4])[0]
        if ver != 42:
            raise ValueError(f"Unsupported TIFF version {ver} for {url}")

        ifd0_off = struct.unpack(self.endian + "I", head[4:8])[0]
        # Ensure we have the whole IFD0
        if ifd0_off + 2048 > len(head):
            extra = http_range_get(url, ifd0_off, 8192)
            base_off = ifd0_off
            buf = extra
        else:
            base_off = 0
            buf = head

        n_entries = struct.unpack(self.endian + "H", buf[ifd0_off - base_off : ifd0_off - base_off + 2])[0]
        ifd_needed = ifd0_off - base_off + 2 + n_entries * 12 + 4
        if ifd_needed > len(buf):
            buf = http_range_get(url, ifd0_off, 2 + n_entries * 12 + 4)
            base_off = ifd0_off

        tags: Dict[int, Tuple[int, int, bytes]] = {}
        pos = ifd0_off - base_off + 2
        for _ in range(n_entries):
            tag, ftype, count, val_bytes = struct.unpack(self.endian + "HH4s", buf[pos : pos + 12])
            if ftype == 4 or ftype == 13:
                pass
            tags[tag] = (ftype, count, val_bytes)
            pos += 12

        def read_tag_array(tag: int, expected_fmt: str) -> List:
            if tag not in tags:
                return []
            ftype, count, val_bytes = tags[tag]
            item_size = struct.calcsize(self.endian + expected_fmt)
            total_bytes = count * item_size
            if total_bytes <= 4:
                raw = val_bytes[:total_bytes]
            else:
                off = struct.unpack(self.endian + "I", val_bytes)[0]
                if base_off <= off and off + total_bytes <= base_off + len(buf):
                    raw = buf[off - base_off : off - base_off + total_bytes]
                else:
                    raw = http_range_get(url, off, total_bytes)
            return list(struct.unpack(self.endian + f"{count}{expected_fmt}", raw))

        def read_tag_ints(tag: int) -> List[int]:
            if tag not in tags:
                return []
            ftype, count, _ = tags[tag]
            fmt = {1: "B", 3: "H", 4: "I"}.get(ftype, "I")
            return read_tag_array(tag, fmt)

        self.width = read_tag_ints(256)[0]
        self.height = read_tag_ints(257)[0]
        self.bits_per_sample = read_tag_ints(258)[0]
        self.compression = read_tag_ints(259)[0]
        self.predictor = (read_tag_ints(317) or [1])[0]
        self.tile_w = read_tag_ints(322)[0]
        self.tile_h = read_tag_ints(323)[0]
        self.tile_offsets = read_tag_ints(324)
        self.tile_counts = read_tag_ints(325)
        self.tiles_x = math.ceil(self.width / self.tile_w)
        self.tiles_y = math.ceil(self.height / self.tile_h)

        scale = read_tag_array(33550, "d")
        tie = read_tag_array(33922, "d")
        self.scale_x = scale[0]
        self.scale_y = scale[1]
        self.tie_x = tie[3] - tie[0] * self.scale_x
        self.tie_y = tie[4] + tie[1] * self.scale_y

    def get_tile(self, tx: int, ty: int) -> bytes:
        idx = ty * self.tiles_x + tx
        if idx in self.tile_cache:
            return self.tile_cache[idx]
        off = self.tile_offsets[idx]
        cnt = self.tile_counts[idx]
        if cnt == 0:
            raw = b""
        else:
            comp = http_range_get(self.url, off, cnt)
            if self.compression == 8:
                raw = zlib.decompress(comp)
            elif self.compression == 1:
                raw = comp
            else:
                raise ValueError(f"Unsupported compression {self.compression}")
        # Keep cache reasonable
        if len(self.tile_cache) > 96:
            self.tile_cache.clear()
        self.tile_cache[idx] = raw
        return raw

    def decode_float_tile(self, tx: int, ty: int) -> List[float]:
        raw = self.get_tile(tx, ty)
        if not raw:
            return [0.0] * (self.tile_w * self.tile_h)
        if self.predictor == 3:
            tw = self.tile_w
            th = self.tile_h
            row_stride = tw * 4
            out_floats: List[float] = [0.0] * (tw * th)
            mv = memoryview(raw)
            row_buf = bytearray(row_stride)
            f_bytes = bytearray(row_stride)
            for r in range(th):
                start = r * row_stride
                row_buf[:] = mv[start : start + row_stride]
                for i in range(1, row_stride):
                    row_buf[i] = (row_buf[i] + row_buf[i - 1]) & 0xFF
                # TIFF floating point predictor stores byte planes MSB -> LSB (big-endian float bytes)
                for p in range(4):
                    f_bytes[p::4] = row_buf[p * tw : (p + 1) * tw]
                vals = struct.unpack(f">{tw}f", f_bytes)
                out_floats[r * tw : (r + 1) * tw] = vals
            return out_floats
        return list(struct.unpack(f"{self.endian}{self.tile_w * self.tile_h}f", raw))

    def sample_float(self, lon: float, lat: float) -> float:
        if not self.exists:
            return 0.0
        px = int(round((lon - self.tie_x) / self.scale_x))
        py = int(round((self.tie_y - lat) / self.scale_y))
        px = max(0, min(self.width - 1, px))
        py = max(0, min(self.height - 1, py))
        tx = px // self.tile_w
        ty = py // self.tile_h
        lx = px % self.tile_w
        ly = py % self.tile_h
        key = ("f", tx, ty)
        if key not in self.tile_cache:
            self.tile_cache[key] = self.decode_float_tile(tx, ty)  # type: ignore[assignment]
        vals = self.tile_cache[key]  # type: ignore[index]
        v = vals[ly * self.tile_w + lx]
        if math.isnan(v) or math.isinf(v):
            return 0.0
        return float(v)

    def sample_u8_window(self, lon: float, lat: float, radius_px: int = 2) -> Tuple[int, float]:
        """Returns (dominant non-water WorldCover class, tree/scrub vegetation fraction 0..1)."""
        if not self.exists:
            return (80, 0.0)
        cx = int(round((lon - self.tie_x) / self.scale_x))
        cy = int(round((self.tie_y - lat) / self.scale_y))
        cx = max(0, min(self.width - 1, cx))
        cy = max(0, min(self.height - 1, cy))

        counts: Counter[int] = Counter()
        veg_hits = 0
        land_hits = 0

        for dy in range(-radius_px, radius_px + 1):
            py = max(0, min(self.height - 1, cy + dy))
            ty = py // self.tile_h
            ly = py % self.tile_h
            for dx in range(-radius_px, radius_px + 1):
                px = max(0, min(self.width - 1, cx + dx))
                tx = px // self.tile_w
                lx = px % self.tile_w
                raw = self.get_tile(tx, ty)
                cls = raw[ly * self.tile_w + lx] if raw else 80
                counts[cls] += 1
                if cls != 80 and cls != 0:
                    land_hits += 1
                    if cls == 10:
                        veg_hits += 1.0  # type: ignore[assignment]
                    elif cls in (20, 40):
                        veg_hits += 0.55  # type: ignore[assignment]
                    elif cls == 30:
                        veg_hits += 0.20  # type: ignore[assignment]

        if land_hits == 0:
            return (80, 0.0)
        non_water = {k: v for k, v in counts.items() if k not in (0, 80)}
        dom_cls = max(non_water.items(), key=lambda kv: kv[1])[0]
        frac = max(0.0, min(1.0, veg_hits / land_hits))
        return (dom_cls, frac)


def build_dem_and_worldcover() -> Tuple[bytes, bytes, bytes]:
    print("Opening Copernicus DEM GLO-30 COG tiles...")
    dem_readers: Dict[Tuple[int, int], CogReader] = {}
    for lat_i in range(42, 45):
        for lon_i in range(14, 19):
            url = (
                f"https://copernicus-dem-30m.s3.amazonaws.com/"
                f"Copernicus_DSM_COG_10_N{lat_i:02d}_00_E0{lon_i:02d}_00_DEM/"
                f"Copernicus_DSM_COG_10_N{lat_i:02d}_00_E0{lon_i:02d}_00_DEM.tif"
            )
            dem_readers[(lat_i, lon_i)] = CogReader(url)

    print("Opening ESA WorldCover 10m v200 COG tiles...")
    wc_readers: Dict[int, CogReader] = {
        12: CogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E012_Map.tif"),
        15: CogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E015_Map.tif"),
        18: CogReader("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E018_Map.tif"),
    }

    dem_vals = bytearray(GRID_W * GRID_H * 2)
    lc_vals = bytearray(GRID_W * GRID_H)
    veg_vals = bytearray(GRID_W * GRID_H)

    # Sanity-check Split Marjan (43.508N, 16.410E) and Dubrovnik Srd (42.649N, 18.111E)
    split_marjan_h = dem_readers[(43, 16)].sample_float(16.410, 43.508)
    srd_h = dem_readers[(42, 18)].sample_float(18.111, 42.649)
    print(f"Sanity check COPDEM: Split Marjan ~ {split_marjan_h:.1f}m, Dubrovnik Srd ~ {srd_h:.1f}m")

    for gy in range(GRID_H):
        lat = LAT_MIN + (gy / (GRID_H - 1)) * (LAT_MAX - LAT_MIN)
        lat_tile = min(44, max(42, int(math.floor(lat))))
        if gy % 45 == 0:
            print(f"  Sampling row {gy}/{GRID_H} (lat={lat:.2f})...")
        for gx in range(GRID_W):
            lon = LON_MIN + (gx / (GRID_W - 1)) * (LON_MAX - LON_MIN)
            lon_tile = min(18, max(14, int(math.floor(lon))))
            idx = gy * GRID_W + gx

            elev = dem_readers[(lat_tile, lon_tile)].sample_float(lon, lat)
            elev_i16 = max(-100, min(3000, int(round(elev))))
            struct.pack_into("<h", dem_vals, idx * 2, elev_i16)

            wc_lon_base = 12 if lon < 15.0 else (15 if lon < 18.0 else 18)
            cls, veg = wc_readers[wc_lon_base].sample_u8_window(lon, lat, radius_px=2)
            lc_vals[idx] = cls
            veg_vals[idx] = max(0, min(255, int(round(veg * 255))))

    return bytes(dem_vals), bytes(lc_vals), bytes(veg_vals)


# ---------------------------------------------------------------------------
# Minimal Zero-Dependency OSM PBF Reader (FileBlock -> Blob -> PrimitiveBlock)
# ---------------------------------------------------------------------------

def read_varint(buf: memoryview, pos: int) -> Tuple[int, int]:
    result = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7


def zigzag_decode(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def iter_proto_fields(buf: memoryview, start: int = 0, end: Optional[int] = None):
    if end is None:
        end = len(buf)
    pos = start
    while pos < end:
        key, pos = read_varint(buf, pos)
        field_num = key >> 3
        wire_type = key & 0x7
        if wire_type == 0:  # varint
            val, pos = read_varint(buf, pos)
            yield field_num, wire_type, val
        elif wire_type == 1:  # 64-bit
            val = struct.unpack_from("<Q", buf, pos)[0]
            pos += 8
            yield field_num, wire_type, val
        elif wire_type == 2:  # length-delimited
            length, pos = read_varint(buf, pos)
            sub = buf[pos : pos + length]
            pos += length
            yield field_num, wire_type, sub
        elif wire_type == 5:  # 32-bit
            val = struct.unpack_from("<I", buf, pos)[0]
            pos += 4
            yield field_num, wire_type, val
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type}")


def decode_packed_varints(buf: memoryview, signed_zigzag: bool = False) -> List[int]:
    out: List[int] = []
    pos = 0
    end = len(buf)
    while pos < end:
        v, pos = read_varint(buf, pos)
        out.append(zigzag_decode(v) if signed_zigzag else v)
    return out


def nearest_port_dist_deg(lon: float, lat: float) -> float:
    cos_lat = math.cos(math.radians(lat))
    best = 999.0
    for _, plon, plat in DALMATIA_PORTS:
        d = math.hypot((lon - plon) * cos_lat, lat - plat)
        if d < best:
            best = d
    return best


def extract_osm_dalmatia() -> dict:
    if not os.path.exists(OSM_PBF_PATH):
        raise FileNotFoundError(f"Missing OSM PBF at {OSM_PBF_PATH}")

    print(f"Pass 1: Scanning OSM ways in {OSM_PBF_PATH} for Dalmatia coastal corridor...")
    # Keep tags of interest
    interesting_ways: List[Tuple[List[int], Dict[str, str]]] = []
    needed_nodes: set[int] = set()
    lighthouse_nodes: List[Tuple[float, float, float]] = []

    with open(OSM_PBF_PATH, "rb") as f:
        data_mv = memoryview(f.read())

    # First pass: read all PrimitiveBlocks, record ways matching building / pier / beach, and lighthouses
    # Note: Nodes appear BEFORE Ways in standard Geofabrik PBFs!
    # So to stay single-pass-fast or two-pass cleanly: Pass 1 reads Ways + Lighthouses; Pass 2 reads coordinates for needed_nodes.
    blocks: List[Tuple[str, int, int]] = []
    pos = 0
    total_len = len(data_mv)
    while pos < total_len:
        hdr_len = struct.unpack_from(">I", data_mv, pos)[0]
        pos += 4
        hdr_mv = data_mv[pos : pos + hdr_len]
        pos += hdr_len
        btype = ""
        datasize = 0
        for fnum, wtype, val in iter_proto_fields(hdr_mv):
            if fnum == 1 and wtype == 2:
                btype = bytes(val).decode("utf-8")
            elif fnum == 3 and wtype == 0:
                datasize = int(val)
        blob_start = pos
        pos += datasize
        if btype == "OSMData":
            blocks.append((btype, blob_start, datasize))

    print(f"  Found {len(blocks)} OSMData blocks. Extracting ways...")
    node_block_indices: List[int] = []
    seen_ways = False

    def decompress_blob(bstart: int, bsize: int) -> bytes:
        bmv = data_mv[bstart : bstart + bsize]
        raw_part = None
        zlib_part = None
        for fnum, wtype, val in iter_proto_fields(bmv):
            if fnum == 1 and wtype == 2:
                raw_part = bytes(val)
            elif fnum == 3 and wtype == 2:
                zlib_part = zlib.decompress(bytes(val))
        return zlib_part if zlib_part is not None else (raw_part or b"")

    for bi, (_, bstart, bsize) in enumerate(blocks):
        raw = decompress_blob(bstart, bsize)
        pmv = memoryview(raw)
        strings: List[str] = []
        granularity = 100
        lat_offset = 0
        lon_offset = 0
        pgroups: List[memoryview] = []
        for fnum, wtype, val in iter_proto_fields(pmv):
            if fnum == 1 and wtype == 2:
                for sf, sw, sval in iter_proto_fields(val):
                    if sf == 1 and sw == 2:
                        strings.append(bytes(sval).decode("utf-8", errors="replace"))
            elif fnum == 2 and wtype == 2:
                pgroups.append(val)
            elif fnum == 17 and wtype == 0:
                granularity = int(val)
            elif fnum == 19 and wtype == 0:
                lat_offset = int(val)
            elif fnum == 20 and wtype == 0:
                lon_offset = int(val)

        has_nodes = False
        for gmv in pgroups:
            for gf, gw, gval in iter_proto_fields(gmv):
                if gf == 2 and gw == 2:  # DenseNodes
                    has_nodes = True
                    # Parse DenseNodes quickly for man_made=lighthouse in Dalmatia bbox
                    ids: List[int] = []
                    lats: List[int] = []
                    lons: List[int] = []
                    kvs: List[int] = []
                    for df, dw, dval in iter_proto_fields(gval):
                        if df == 1 and dw == 2:
                            ids = decode_packed_varints(dval, signed_zigzag=True)
                        elif df == 8 and dw == 2:
                            lats = decode_packed_varints(dval, signed_zigzag=True)
                        elif df == 9 and dw == 2:
                            lons = decode_packed_varints(dval, signed_zigzag=True)
                        elif df == 10 and dw == 2:
                            kvs = decode_packed_varints(dval, signed_zigzag=False)
                    if kvs:
                        cur_lat = 0
                        cur_lon = 0
                        kv_idx = 0
                        n_nodes = len(ids)
                        n_kvs = len(kvs)
                        for ni in range(n_nodes):
                            cur_lat += lats[ni]
                            cur_lon += lons[ni]
                            is_lh = False
                            lh_h = 14.0
                            while kv_idx < n_kvs:
                                k_i = kvs[kv_idx]
                                kv_idx += 1
                                if k_i == 0:
                                    break
                                v_i = kvs[kv_idx]
                                kv_idx += 1
                                ks = strings[k_i]
                                vs = strings[v_i]
                                if ks == "man_made" and vs == "lighthouse":
                                    is_lh = True
                                elif ks == "height":
                                    try:
                                        lh_h = float(vs.split()[0].replace("m", ""))
                                    except ValueError:
                                        pass
                            if is_lh:
                                lat_d = 1e-9 * (lat_offset + granularity * cur_lat)
                                lon_d = 1e-9 * (lon_offset + granularity * cur_lon)
                                if LON_MIN <= lon_d <= LON_MAX and LAT_MIN <= lat_d <= LAT_MAX:
                                    lighthouse_nodes.append((lon_d, lat_d, lh_h))

                elif gf == 3 and gw == 2:  # Way
                    seen_ways = True
                    keys_i: List[int] = []
                    vals_i: List[int] = []
                    refs_delta: List[int] = []
                    for wf, ww, wval in iter_proto_fields(gval):
                        if wf == 2 and ww == 2:
                            keys_i = decode_packed_varints(wval, signed_zigzag=False)
                        elif wf == 3 and ww == 2:
                            vals_i = decode_packed_varints(wval, signed_zigzag=False)
                        elif wf == 8 and ww == 2:
                            refs_delta = decode_packed_varints(wval, signed_zigzag=True)
                    if not refs_delta or not keys_i:
                        continue
                    tags: Dict[str, str] = {}
                    want = False
                    for ki, vi in zip(keys_i, vals_i):
                        k = strings[ki]
                        v = strings[vi]
                        if k in ("building", "man_made", "natural", "leisure", "harbour", "height", "building:levels", "surface", "name", "seamark:type"):
                            tags[k] = v
                            if k == "building" and v != "no":
                                want = True
                            elif k == "man_made" and v in ("pier", "quay", "breakwater", "groyne", "lighthouse"):
                                want = True
                            elif k == "natural" and v == "beach":
                                want = True
                            elif k == "leisure" and v == "marina":
                                want = True
                    if want:
                        nids: List[int] = []
                        cur = 0
                        for d in refs_delta:
                            cur += d
                            nids.append(cur)
                        interesting_ways.append((nids, tags))
                        needed_nodes.update(nids)

        if has_nodes:
            node_block_indices.append(bi)
        if not seen_ways and bi % 150 == 0 and bi > 0:
            pass

    print(f"  Ways collected: {len(interesting_ways)}, unique node refs: {len(needed_nodes)}, node blocks: {len(node_block_indices)}")
    print("Pass 2: Resolving Dalmatia node coordinates...")
    node_coords: Dict[int, Tuple[float, float]] = {}

    for bi in node_block_indices:
        _, bstart, bsize = blocks[bi]
        raw = decompress_blob(bstart, bsize)
        pmv = memoryview(raw)
        granularity = 100
        lat_offset = 0
        lon_offset = 0
        pgroups = []
        for fnum, wtype, val in iter_proto_fields(pmv):
            if fnum == 2 and wtype == 2:
                pgroups.append(val)
            elif fnum == 17 and wtype == 0:
                granularity = int(val)
            elif fnum == 19 and wtype == 0:
                lat_offset = int(val)
            elif fnum == 20 and wtype == 0:
                lon_offset = int(val)

        for gmv in pgroups:
            for gf, gw, gval in iter_proto_fields(gmv):
                if gf == 2 and gw == 2:
                    ids = []
                    lats = []
                    lons = []
                    for df, dw, dval in iter_proto_fields(gval):
                        if df == 1 and dw == 2:
                            ids = decode_packed_varints(dval, signed_zigzag=True)
                        elif df == 8 and dw == 2:
                            lats = decode_packed_varints(dval, signed_zigzag=True)
                        elif df == 9 and dw == 2:
                            lons = decode_packed_varints(dval, signed_zigzag=True)
                    cur_id = 0
                    cur_lat = 0
                    cur_lon = 0
                    for ni in range(len(ids)):
                        cur_id += ids[ni]
                        cur_lat += lats[ni]
                        cur_lon += lons[ni]
                        if cur_id in needed_nodes:
                            lat_d = 1e-9 * (lat_offset + granularity * cur_lat)
                            lon_d = 1e-9 * (lon_offset + granularity * cur_lon)
                            if LON_MIN <= lon_d <= LON_MAX and LAT_MIN <= lat_d <= LAT_MAX:
                                node_coords[cur_id] = (lon_d, lat_d)

    print(f"  Resolved {len(node_coords)} Dalmatia node coordinates.")

    # Compute building boxes, piers/quays, beaches, and way lighthouses
    # Tuple for buildings: (priority_dist_deg, lon, lat, widthM, depthM, heightM, yawDeg, kind)
    building_candidates: List[Tuple[float, float, float, float, float, float, float, int]] = []
    piers: List[List[float]] = []
    beaches: List[List[float]] = []
    lighthouses: List[List[float]] = [[round(lon, 5), round(lat, 5), round(h, 1)] for lon, lat, h in lighthouse_nodes]

    for nids, tags in interesting_ways:
        pts: List[Tuple[float, float]] = []
        for nid in nids:
            c = node_coords.get(nid)
            if c is not None:
                pts.append(c)
        if len(pts) < 2:
            continue

        avg_lon = sum(p[0] for p in pts) / len(pts)
        avg_lat = sum(p[1] for p in pts) / len(pts)
        cos_lat = math.cos(math.radians(avg_lat))
        m_per_lon = 111320.0 * cos_lat
        m_per_lat = 111320.0

        # Local tangent coordinates around centroid (meters)
        local = [((p[0] - avg_lon) * m_per_lon, (p[1] - avg_lat) * m_per_lat) for p in pts]

        if tags.get("man_made") == "lighthouse":
            h = 16.0
            if "height" in tags:
                try:
                    h = float(tags["height"].split()[0].replace("m", ""))
                except ValueError:
                    pass
            lighthouses.append([round(avg_lon, 5), round(avg_lat, 5), round(max(8.0, min(42.0, h)), 1)])
            continue

        if tags.get("man_made") in ("pier", "quay", "breakwater", "groyne") or tags.get("leisure") == "marina":
            kind = 1 if tags.get("man_made") == "pier" or tags.get("leisure") == "marina" else (2 if tags.get("man_made") in ("breakwater", "groyne") else 0)
            # Sample segments (merge short segments, keep up to 4 segments per long quay)
            p_prev = pts[0]
            for i in range(1, len(pts)):
                p_cur = pts[i]
                seg_len = math.hypot((p_cur[0] - p_prev[0]) * m_per_lon, (p_cur[1] - p_prev[1]) * m_per_lat)
                if seg_len >= 10.0 or i == len(pts) - 1:
                    if seg_len >= 6.0 and seg_len <= 600.0:
                        w_m = 4.2 if kind == 1 else (7.5 if kind == 2 else 8.5)
                        piers.append([
                            round(p_prev[0], 5),
                            round(p_prev[1], 5),
                            round(p_cur[0], 5),
                            round(p_cur[1], 5),
                            w_m,
                            kind,
                        ])
                    p_prev = p_cur
            continue

        if tags.get("natural") == "beach":
            xs = [p[0] for p in local]
            ys = [p[1] for p in local]
            span_x = max(xs) - min(xs)
            span_y = max(ys) - min(ys)
            length_m = max(16.0, min(280.0, max(span_x, span_y)))
            width_m = max(6.0, min(28.0, min(span_x, span_y) or 10.0))
            # Orientation along longest span
            dx, dy = local[-1][0] - local[0][0], local[-1][1] - local[0][1]
            if math.hypot(dx, dy) < 2.0 and len(local) >= 3:
                dx, dy = local[len(local) // 2][0] - local[0][0], local[len(local) // 2][1] - local[0][1]
            yaw_deg = math.degrees(math.atan2(dy, dx)) if math.hypot(dx, dy) > 0.5 else 0.0
            beaches.append([
                round(avg_lon, 5),
                round(avg_lat, 5),
                round(length_m, 1),
                round(width_m, 1),
                round(yaw_deg, 1),
            ])
            continue

        if "building" in tags:
            if len(local) < 3:
                continue
            # Dominant edge angle for clean oriented bounding box
            best_len = 0.0
            best_ang = 0.0
            for i in range(len(local) - 1):
                dx = local[i + 1][0] - local[i][0]
                dy = local[i + 1][1] - local[i][1]
                l = math.hypot(dx, dy)
                if l > best_len:
                    best_len = l
                    best_ang = math.atan2(dy, dx)
            ca = math.cos(-best_ang)
            sa = math.sin(-best_ang)
            rxs = [x * ca - y * sa for x, y in local]
            rys = [x * sa + y * ca for x, y in local]
            w_m = max(local_w := max(rxs) - min(rxs), 4.5)
            d_m = max(local_d := max(rys) - min(rys), 4.0)
            if w_m < 3.5 or d_m < 3.5 or w_m > 95.0 or d_m > 95.0:
                continue
            # Ensure w_m is the longer horizontal axis
            yaw = best_ang
            if d_m > w_m:
                w_m, d_m = d_m, w_m
                yaw += math.pi * 0.5

            levels = 2.0
            if "building:levels" in tags:
                try:
                    levels = max(1.0, min(8.0, float(tags["building:levels"])))
                except ValueError:
                    pass
            h_m = levels * 3.4
            if "height" in tags:
                try:
                    h_m = max(3.2, min(32.0, float(tags["height"].split()[0].replace("m", ""))))
                except ValueError:
                    pass

            btype = tags.get("building", "yes")
            kind = 0  # stone + terracotta gable
            if btype in ("church", "cathedral", "civic", "public", "palace", "castle"):
                kind = 2
            elif btype in ("industrial", "warehouse", "commercial") or w_m > 28.0:
                kind = 3
            elif hash(nids[0]) % 3 == 0:
                kind = 1  # warm ochre plaster + terracotta

            dist_deg = nearest_port_dist_deg(avg_lon, avg_lat)
            # Priority favors coastal towns & waterfront clusters
            if dist_deg <= 0.14:
                building_candidates.append((dist_deg, avg_lon, avg_lat, w_m, d_m, h_m, math.degrees(yaw), kind))

    # Sort buildings by distance to Dalmatian ports/towns so closest waterfront clusters are preserved cleanly
    building_candidates.sort(key=lambda item: item[0])
    # Deduplicate overlapping centroids within ~6m and cap at 3,600 coastal buildings
    seen_cells: set[Tuple[int, int]] = set()
    buildings: List[List[float]] = []
    for _, lon, lat, w_m, d_m, h_m, yaw_deg, kind in building_candidates:
        cell = (int(round(lon * 16000)), int(round(lat * 16000)))
        if cell in seen_cells:
            continue
        seen_cells.add(cell)
        buildings.append([
            round(lon, 5),
            round(lat, 5),
            round(min(52.0, w_m), 1),
            round(min(36.0, d_m), 1),
            round(h_m, 1),
            round(yaw_deg % 180.0, 1),
            kind,
        ])
        if len(buildings) >= 3600:
            break

    # Deduplicate lighthouses within ~50m
    lh_cells: set[Tuple[int, int]] = set()
    dedup_lh: List[List[float]] = []
    for lon, lat, h in lighthouses:
        c = (int(round(lon * 2000)), int(round(lat * 2000)))
        if c not in lh_cells:
            lh_cells.add(c)
            dedup_lh.append([lon, lat, h])

    print(
        f"OSM extracted: {len(buildings)} coastal buildings, {len(piers)} piers/quays/breakwaters, "
        f"{len(beaches)} beaches, {len(dedup_lh)} lighthouses."
    )

    return {
        "buildings": buildings,
        "piers": piers[:700],
        "beaches": beaches[:450],
        "lighthouses": dedup_lh[:80],
    }


def main() -> None:
    dem_bytes, lc_bytes, veg_bytes = build_dem_and_worldcover()
    osm = extract_osm_dalmatia()

    dem_b64 = base64.b64encode(dem_bytes).decode("ascii")
    lc_b64 = base64.b64encode(lc_bytes).decode("ascii")
    veg_b64 = base64.b64encode(veg_bytes).decode("ascii")

    real_js = (
        "// Auto-generated by scripts/build_dalmatia_pack.py\n"
        "// Sources:\n"
        "// - Copernicus DEM GLO-30 (https://copernicus-dem-30m.s3.amazonaws.com) — Copernicus Programme\n"
        "// - ESA WorldCover 10m v200 2021 (https://esa-worldcover.org) — CC BY 4.0\n"
        f"export const DALMATIA_REAL_META = {json.dumps({'lonMin': LON_MIN, 'lonMax': LON_MAX, 'latMin': LAT_MIN, 'latMax': LAT_MAX, 'width': GRID_W, 'height': GRID_H})};\n"
        f"export const DALMATIA_DEM_INT16_B64 = '{dem_b64}';\n"
        f"export const DALMATIA_WORLDCOVER_U8_B64 = '{lc_b64}';\n"
        f"export const DALMATIA_VEG_FRAC_U8_B64 = '{veg_b64}';\n"
    )
    with open(OUT_REAL_JS, "w", encoding="utf-8") as f:
        f.write(real_js)

    osm_js = (
        "// Auto-generated by scripts/build_dalmatia_pack.py\n"
        "// Source: OpenStreetMap Croatia extract (ODbL 1.0, © OpenStreetMap contributors)\n"
        f"export const DALMATIA_OSM_BUILDINGS = {json.dumps(osm['buildings'], separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_PIERS = {json.dumps(osm['piers'], separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_BEACHES = {json.dumps(osm['beaches'], separators=(',', ':'))};\n"
        f"export const DALMATIA_OSM_LIGHTHOUSES = {json.dumps(osm['lighthouses'], separators=(',', ':'))};\n"
    )
    with open(OUT_OSM_JS, "w", encoding="utf-8") as f:
        f.write(osm_js)

    print(
        f"Wrote {OUT_REAL_JS} ({os.path.getsize(OUT_REAL_JS) // 1024} KB) and "
        f"{OUT_OSM_JS} ({os.path.getsize(OUT_OSM_JS) // 1024} KB)."
    )


if __name__ == "__main__":
    main()
