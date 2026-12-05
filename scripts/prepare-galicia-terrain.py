# /// script
# requires-python = ">=3.13"
# dependencies = [
#   "numpy==2.4.2",
#   "pillow==12.1.1",
#   "rasterio==1.4.4",
# ]
# ///
"""Build the pinned Galicia CNIG MDT25 Terrarium PMTiles archive.

The IGN WCS limits responses to 4096 pixels per side, so the source is fetched
as nine deterministic EPSG:4258 GeoTIFF windows. Values are reprojected into
256 px Web Mercator XYZ tiles, encoded as Terrarium RGB, written to MBTiles,
and converted to PMTiles with the mise-pinned go-pmtiles CLI.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import math
import sqlite3
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.merge import merge
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

BOUNDS = (-9.31, 41.80, -6.73, 43.80)
MAX_ZOOM = 12
TILE_SIZE = 256
WCS_URL = "https://servicios.idee.es/wcs-inspire/mdt"
COVERAGE_ID = "Elevacion4258_25"
SOURCE_VERSION = "CNIG MDT25 WCS snapshot 2026-09-16"
ATTRIBUTION = (
    "Obra derivada de CNIG MDT25 (PNOA-LiDAR, WCS 2026-09-16) · CC BY 4.0 scne.es"
)
RIGHTS_URL = "https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf"
WEB_MERCATOR_HALF_WORLD = 20037508.342789244
SOURCE_SHA256 = (
    "618a429f4964d0c735793d186ea291aff762e9f764db3fc2eb15196dfd9b9ded",
    "21ddbb172f2d02c5bc87460d7f5a823b0247dccb1c3b13b922e7d1ef38cdee65",
    "4ba99f438474d118f75995e12051e694cefdd1658af79052fc5a350762047395",
    "df19c7f190ce3c99aed12a0e7622cb5991a2f94ee79d551bbcf5bd2926450a27",
    "423a3af1a0b06f353bc2728c4b200af61dcc35d441cd0b558f6d6429c2c7e51b",
    "ba7c61c2a07ca183e8968af9e1aa86856a3fc0515e552d53088756461570db9f",
    "f48dc77aa1b53095fc80c9c373ee1ac13e7b1b98b822398a4866d86587e69375",
    "55fe78e5da4f43637e656d45eaf27203d7be3b0a4b014e6e2cf3c7e56002c422",
    "91f61d8e68e324ef3899ebd2c09903910500e39d123288047aade905b58b2fd8",
)


def tile_x(longitude: float, zoom: int) -> int:
    return math.floor((longitude + 180.0) / 360.0 * 2**zoom)


def tile_y(latitude: float, zoom: int) -> int:
    radians = math.radians(latitude)
    return math.floor(
        (1.0 - math.asinh(math.tan(radians)) / math.pi) / 2.0 * 2**zoom
    )


def tile_bounds_3857(zoom: int, x: int, y: int) -> tuple[float, float, float, float]:
    span = WEB_MERCATOR_HALF_WORLD * 2.0 / 2**zoom
    left = -WEB_MERCATOR_HALF_WORLD + x * span
    top = WEB_MERCATOR_HALF_WORLD - y * span
    return left, top - span, left + span, top


def terrarium_rgb(elevation: np.ndarray) -> np.ndarray:
    finite = np.nan_to_num(elevation, nan=0.0, posinf=0.0, neginf=0.0)
    bounded = np.clip(finite, -32768.0, 32767.99609375)
    encoded = np.rint((bounded + 32768.0) * 256.0).astype(np.uint32)
    return np.stack(
        ((encoded >> 16) & 255, (encoded >> 8) & 255, encoded & 255), axis=-1
    ).astype(np.uint8)


def png_bytes(elevation: np.ndarray) -> bytes:
    output = io.BytesIO()
    alpha = np.where(np.isfinite(elevation), 255, 0).astype(np.uint8)
    rgba = np.dstack((terrarium_rgb(elevation), alpha))
    Image.fromarray(rgba, mode="RGBA").save(
        output, format="PNG", compress_level=6, optimize=False
    )
    return output.getvalue()


def wcs_url(west: float, south: float, east: float, north: float) -> str:
    query = urllib.parse.urlencode(
        [
            ("service", "WCS"),
            ("version", "2.0.1"),
            ("request", "GetCoverage"),
            ("coverageId", COVERAGE_ID),
            ("format", "image/tiff"),
            ("subset", f"lat({south:.8f},{north:.8f})"),
            ("subset", f"long({west:.8f},{east:.8f})"),
        ]
    )
    return f"{WCS_URL}?{query}"


def source_windows() -> list[tuple[float, float, float, float]]:
    west, south, east, north = BOUNDS
    longitude_edges = np.linspace(west, east, 4)
    latitude_edges = np.linspace(south, north, 4)
    return [
        (
            float(longitude_edges[x]),
            float(latitude_edges[y]),
            float(longitude_edges[x + 1]),
            float(latitude_edges[y + 1]),
        )
        for y in range(3)
        for x in range(3)
    ]


def download_sources(cache: Path) -> list[Path]:
    cache.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    for index, bounds in enumerate(source_windows()):
        path = cache / f"mdt25-{index:02d}.tif"
        paths.append(path)
        if valid_geotiff(path, SOURCE_SHA256[index], bounds):
            continue
        staging = path.with_suffix(".tif.downloading")
        staging.unlink(missing_ok=True)
        for attempt in range(1, 4):
            try:
                print(
                    f"Downloading CNIG MDT25 window {index + 1}/9 (attempt {attempt}/3)",
                    file=sys.stderr,
                )
                request = urllib.request.Request(
                    wcs_url(*bounds),
                    headers={"User-Agent": "CorrePlatano terrain pack builder"},
                )
                with urllib.request.urlopen(request, timeout=300) as response, staging.open(
                    "wb"
                ) as output:
                    if response.headers.get_content_type() != "image/tiff":
                        raise RuntimeError(
                            f"CNIG WCS returned {response.headers.get_content_type()}"
                        )
                    while chunk := response.read(1024 * 1024):
                        output.write(chunk)
                if not valid_geotiff(staging, SOURCE_SHA256[index], bounds):
                    raise RuntimeError(
                        f"CNIG window {index + 1} does not match the pinned source snapshot"
                    )
                staging.replace(path)
                break
            except (OSError, RuntimeError) as error:
                staging.unlink(missing_ok=True)
                if attempt == 3:
                    raise RuntimeError(
                        f"Could not download pinned CNIG window {index + 1}"
                    ) from error
                time.sleep(2**attempt)
    return paths


def valid_geotiff(
    path: Path,
    expected_sha256: str,
    expected_bounds: tuple[float, float, float, float],
) -> bool:
    if not path.is_file() or path.stat().st_size == 0:
        return False
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected_sha256:
        return False
    try:
        with rasterio.open(path) as source:
            actual_bounds = tuple(source.bounds)
            return (
                source.count == 1
                and source.crs is not None
                and source.width <= 4096
                and source.height <= 4096
                and all(
                    abs(actual - expected) < 1e-6
                    for actual, expected in zip(actual_bounds, expected_bounds, strict=True)
                )
            )
    except rasterio.errors.RasterioError:
        return False


def prepare_source(paths: list[Path]) -> tuple[np.ndarray, object, object, float | None]:
    sources = [rasterio.open(path) for path in paths]
    try:
        data, transform = merge(sources)
        return data[0], transform, sources[0].crs, sources[0].nodata
    finally:
        for source in sources:
            source.close()


def create_mbtiles(paths: list[Path], output: Path) -> tuple[int, int]:
    source, source_transform, source_crs, source_nodata = prepare_source(paths)
    output.unlink(missing_ok=True)
    database = sqlite3.connect(output)
    database.execute("CREATE TABLE metadata (name text, value text)")
    database.execute(
        "CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob)"
    )
    database.execute(
        "CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row)"
    )
    west, south, east, north = BOUNDS
    metadata = {
        "name": "Galicia CNIG MDT25 terrain",
        "description": f"Galicia terrain encoded as Terrarium RGB for CorrePlatano. {ATTRIBUTION}",
        "type": "baselayer",
        "version": "1",
        "format": "png",
        "encoding": "terrarium",
        "bounds": ",".join(str(value) for value in BOUNDS),
        "minzoom": "0",
        "maxzoom": str(MAX_ZOOM),
        "attribution": ATTRIBUTION,
        "lineage": (
            f"{ATTRIBUTION}. WCS coverage {COVERAGE_ID}, reprojected to EPSG:3857 "
            "with bilinear resampling and encoded as Terrarium PNG."
        ),
        "access_constraints": ATTRIBUTION,
        "source": WCS_URL,
        "source_version": SOURCE_VERSION,
        "rights_url": RIGHTS_URL,
    }
    database.executemany("INSERT INTO metadata VALUES (?, ?)", metadata.items())
    tile_count = 0
    tile_bytes = 0
    for zoom in range(MAX_ZOOM + 1):
        for x in range(tile_x(west, zoom), tile_x(east, zoom) + 1):
            for y in range(tile_y(north, zoom), tile_y(south, zoom) + 1):
                elevation = np.full((TILE_SIZE, TILE_SIZE), np.nan, dtype=np.float32)
                reproject(
                    source=source,
                    destination=elevation,
                    src_transform=source_transform,
                    src_crs=source_crs,
                    src_nodata=source_nodata,
                    dst_transform=from_bounds(*tile_bounds_3857(zoom, x, y), TILE_SIZE, TILE_SIZE),
                    dst_crs="EPSG:3857",
                    dst_nodata=np.nan,
                    resampling=Resampling.bilinear,
                )
                tile = png_bytes(elevation)
                database.execute(
                    "INSERT INTO tiles VALUES (?, ?, ?, ?)",
                    (zoom, x, 2**zoom - 1 - y, tile),
                )
                tile_count += 1
                tile_bytes += len(tile)
        database.commit()
        print(
            f"Encoded zoom {zoom}: {tile_count} tiles, {tile_bytes / 1048576:.1f} MiB",
            file=sys.stderr,
        )
    database.close()
    return tile_count, tile_bytes


def build(output: Path, cache: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    sources = download_sources(cache / "cnig-mdt25")
    mbtiles = output.with_suffix(".mbtiles.tmp")
    staging = output.with_suffix(".pmtiles.tmp")
    staging.unlink(missing_ok=True)
    count, tile_bytes = create_mbtiles(sources, mbtiles)
    subprocess.run(
        ["pmtiles", "convert", "--force", str(mbtiles), str(staging)], check=True
    )
    mbtiles.unlink()
    staging.replace(output)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    print(
        f"Prepared {output}: {output.stat().st_size} bytes, {count} tiles, "
        f"{tile_bytes} encoded tile bytes, sha256 {digest}"
    )


def self_test() -> None:
    samples = np.array([[-32768.0, 0.0, 1.5, 32767.99609375, np.nan]])
    expected = np.array(
        [[[0, 0, 0], [128, 0, 0], [128, 1, 128], [255, 255, 255], [128, 0, 0]]],
        dtype=np.uint8,
    )
    np.testing.assert_array_equal(terrarium_rgb(samples), expected)
    assert len(source_windows()) == len(SOURCE_SHA256) == 9
    transparent = Image.open(io.BytesIO(png_bytes(np.array([[np.nan]]))))
    assert transparent.mode == "RGBA"
    assert transparent.getpixel((0, 0)) == (128, 0, 0, 0)
    assert sum(
        (tile_x(BOUNDS[2], zoom) - tile_x(BOUNDS[0], zoom) + 1)
        * (tile_y(BOUNDS[1], zoom) - tile_y(BOUNDS[3], zoom) + 1)
        for zoom in range(MAX_ZOOM + 1)
    ) == 1309
    print("Galicia terrain builder self-test passed")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output", type=Path, default=Path(".cache/maps/galicia-mdt25-terrain.pmtiles")
    )
    parser.add_argument("--cache", type=Path, default=Path(".cache/terrain"))
    parser.add_argument("--self-test", action="store_true")
    arguments = parser.parse_args()
    if arguments.self_test:
        self_test()
        return
    build(arguments.output, arguments.cache)


if __name__ == "__main__":
    main()
