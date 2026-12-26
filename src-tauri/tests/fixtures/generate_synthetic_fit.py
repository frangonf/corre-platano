#!/usr/bin/env python3
"""Generate public, wholly invented running FIT fixtures (Python 3 only).

Run: python3 src-tauri/tests/fixtures/generate_synthetic_fit.py
For a dated smoke fixture without modifying either checked-in file:
  python3 src-tauri/tests/fixtures/generate_synthetic_fit.py --date YYYY-MM-DD --output PATH

The two original files describe one session on 2026-09-18 12:00:00–12:40:00 UTC
(14:00–14:40 in Europe/Madrid), with a FIT local offset of +120 minutes.
There are 2401 records, indices 0..2400 inclusive, spaced by one second;
distance is index * 2.5 m. A spherical 1000 m circle centered on invented
Galician coordinates 43.0, -7.5 is repeated six times; it is not a real
route or recording. Position is FIT semicircles, quantized to the nearest
integer. Each of six laps is 1000 m / 400 s, trigger distance. Timer events
are start and stop_all. All records have cadence 80 strides/min (160
steps/min), altitude 100 m, step_length 937.5 mm, and HR 150 bpm; all have
speed 2.5 m/s except as noted below. Session and lap mean/max HR 150, mean
speed 2.5 m/s, mean/max cadence 80. Session first_lap_index 0 and num_laps 6.

Both fixtures deliberately omit both GPS coordinates at zero-based indices
1000..1004 inclusive (2396 valid positions) and omit speed at index 1500
(2400 valid speeds); FIT base-type invalid sentinels encode the gaps.
All other fields remain present at these records.

The alternative file has record and session/lap HR 140 rather than 150 and
record speed 2.4 m/s rather than 2.5 (except the same missing speed). Its
session/lap average speed remains 2.5 m/s, consistent with 6000 m / 2400 s;
the intentionally conflicting record speeds enable source-selection tests.
Step length and distance remain identical to the primary fixture, even
though they do not agree with the alternative recorded speed.

File ID uses FIT manufacturer 255 (development), product 1, product_name
'Synthetic Runner', and no serial number: these are not claims about a real
device. FIT 14-byte header and whole-file CRCs are included. No fixture or
external input is read. Default regeneration also writes two interval files with identical traces:
120 s warm-up, 3 x (400 m at 4 m/s + 50 s recovery), 60 s cooldown.
The timer pauses for 20 s after the second recovery. One watch records
manual splits and the other marks kilometre splits independently.
--date and --output generate only the primary fixture at the requested path.
"""

import argparse
import math
import struct
from datetime import date, datetime, time, timezone
from pathlib import Path

START = int(datetime(2026, 9, 18, 12, tzinfo=timezone.utc).timestamp()) - 631065600
# Field tuples: number, byte width, FIT base type, struct format.
ENUM = (1, 0x00, "B")
U8 = (1, 0x02, "B")
U16 = (2, 0x84, "H")
U32 = (4, 0x86, "I")
S32 = (4, 0x85, "i")


def fields(*items):
    return [(number, *kind) for number, kind in items]


def crc(data):
    value = 0
    for byte in data:
        value ^= byte
        for _ in range(8):
            value = (value >> 1) ^ (0xA001 if value & 1 else 0)
    return value


def generate(heart_rate, recorded_speed, start=START, *, splits=None):
    end = start + 2400
    data = bytearray()

    def define(local, global_number, schema):
        data.extend(struct.pack("<BBBH B", 0x40 | local, 0, 0, global_number, len(schema)))
        for number, size, base, _ in schema:
            data.extend((number, size, base))

    def message(local, schema, *values):
        data.append(local)
        data.extend(struct.pack("<" + "".join(item[3] for item in schema), *values))

    file_id = fields((0, ENUM), (1, U16), (2, U16), (4, U32), (8, (17, 0x07, "17s")))
    event = fields((253, U32), (0, ENUM), (1, ENUM), (4, U8))
    record = fields((253, U32), (0, S32), (1, S32), (2, U16), (3, U8),
                    (4, U8), (5, U32), (6, U16), (85, U16))
    lap = fields((254, U16), (253, U32), (0, ENUM), (1, ENUM), (2, U32),
                 (7, U32), (8, U32), (9, U32), (13, U16), (14, U16),
                 (15, U8), (16, U8), (17, U8), (18, U8), (24, ENUM), (25, ENUM))
    if splits == "watch":
        lap += fields((71, U16))
    session = fields((254, U16), (253, U32), (0, ENUM), (1, ENUM), (2, U32),
                     (5, ENUM), (7, U32), (8, U32), (9, U32), (14, U16),
                     (15, U16), (16, U8), (17, U8), (18, U8), (19, U8),
                     (25, U16), (26, U16))
    activity = fields((253, U32), (0, U32), (1, U16), (2, ENUM),
                      (3, ENUM), (4, ENUM), (5, U32))
    for local, number, schema in [(0, 0, file_id), (1, 21, event), (2, 20, record),
                                  (3, 19, lap), (4, 18, session), (5, 34, activity)]:
        define(local, number, schema)
    message(0, file_id, 4, 255, 1, start, b"Synthetic Runner\0")
    if splits == "watch":
        workout = fields((4, ENUM), (6, U16))
        prescription = fields((254, U16), (1, ENUM), (2, U32), (3, ENUM), (4, U32), (7, ENUM))
        define(6, 26, workout)
        define(7, 27, prescription)
        message(6, workout, 1, 5)
        for definition in [
            (0, 0, 120000, 2, 0, 2),
            (1, 1, 40000, 2, 0, 0),
            (2, 0, 50000, 2, 0, 4),
            (3, 6, 1, 2, 3, 0),
            (4, 0, 60000, 2, 0, 3),
        ]:
            message(7, prescription, *definition)
    message(1, event, start, 0, 0, 0)

    if splits is not None:
        # Keep the samples independent of the watch lap mode. Distances are cm.
        steps = [(120, 250, 130)] + [(100, 400, 165), (50, 200, 140)] * 3 + [(60, 250, 125)]
        elapsed = active = distance = ordinal = 0
        lap_start = lap_active = lap_distance = 0
        missing = 0x7fffffff

        def sample(speed, bpm):
            message(2, record, start + elapsed, missing, missing, 3000, bpm,
                    80, distance, speed * 10, 9375)

        sample(250, 130)
        for step, (duration, speed, bpm) in enumerate(steps):
            if step == 5:
                message(1, event, start + elapsed, 0, 4, 0)
                elapsed += 20
                message(1, event, start + elapsed, 0, 0, 0)
                sample(speed, bpm)
                if splits != "distance":
                    lap_start = elapsed
            for second in range(1, duration + 1):
                active += 1
                elapsed += 1
                distance += speed
                sample(speed, bpm)
                boundary = second == duration if splits != "distance" else distance % 100000 == 0
                if boundary or (step == len(steps) - 1 and second == duration):
                    metres_cm = distance - lap_distance
                    seconds = active - lap_active
                    avg = round(metres_cm * 10 / seconds)
                    marker = [(0, 1, 2, 1, 2, 1, 2, 4)[step]] if splits == "watch" else []
                    message(3, lap, ordinal, start + elapsed, 9, 1, start + lap_start,
                            (elapsed - lap_start) * 1000, seconds * 1000, metres_cm,
                            avg, 0xffff, bpm if splits != "distance" else 255, 255,
                            80, 80, 0 if splits == "manual" else 2, 1, *marker)
                    ordinal += 1
                    lap_start, lap_active, lap_distance = elapsed, active, distance
        end = start + elapsed
        message(1, event, end, 0, 4, 0)
        message(4, session, 0, end, 8, 1, start, 1, elapsed * 1000, active * 1000,
                distance, round(distance * 10 / active), 4000, 255, 165, 80, 80, 0, ordinal)
        message(5, activity, end, active * 1000, 1, 0, 26, 1, end + 7200)
    else:
        # A 1000 m small circle on a sphere; the geodesic radius is chosen so
        # its circumference, not merely its planar approximation, is 1000 m.
        radius = 6371000.0
        angular_radius = math.asin(1000.0 / (2 * math.pi * radius))
        lat0, lon0 = map(math.radians, (43.0, -7.5))
        for index in range(2401):
            bearing = 2 * math.pi * (index % 400) / 400
            lat = math.asin(math.sin(lat0) * math.cos(angular_radius) +
                            math.cos(lat0) * math.sin(angular_radius) * math.cos(bearing))
            lon = lon0 + math.atan2(math.sin(bearing) * math.sin(angular_radius) * math.cos(lat0),
                                    math.cos(angular_radius) - math.sin(lat0) * math.sin(lat))
            lat_sc = round(math.degrees(lat) * 2**31 / 180)
            lon_sc = round(math.degrees(lon) * 2**31 / 180)
            if 1000 <= index <= 1004:
                lat_sc = lon_sc = 0x7fffffff
            speed = 0xffff if index == 1500 else recorded_speed
            message(2, record, start + index, lat_sc, lon_sc, 3000, heart_rate,
                    80, index * 250, speed, 9375)
            if index and index % 400 == 0:
                lap_index = index // 400 - 1
                message(3, lap, lap_index, start + index, 9, 1, start + index - 400,
                        400000, 400000, 100000, 2500, 2500, heart_rate, heart_rate,
                        80, 80, 2, 1)
        message(1, event, end, 0, 4, 0)
        message(4, session, 0, end, 8, 1, start, 1, 2400000, 2400000, 600000,
                2500, 2500, heart_rate, heart_rate, 80, 80, 0, 6)
        message(5, activity, end, 2400000, 1, 0, 26, 1, end + 7200)
    header = struct.pack("<BBHI4s", 14, 0x20, 2140, len(data), b".FIT")
    header += struct.pack("<H", crc(header))
    content = header + data
    return content + struct.pack("<H", crc(content))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", type=date.fromisoformat)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if (args.date is None) != (args.output is None):
        parser.error("--date and --output must be supplied together")
    if args.date is not None:
        start = int(datetime.combine(args.date, time(12), timezone.utc).timestamp()) - 631065600
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(generate(150, 2500, start))
    else:
        directory = Path(__file__).resolve().parent
        for name, hr, speed in [("synthetic-activity.fit", 150, 2500),
                                ("synthetic-alternative.fit", 140, 2400)]:
            (directory / name).write_bytes(generate(hr, speed))
        for name, mode in [("synthetic-intervals.fit", "manual"), ("synthetic-autolaps.fit", "distance"),
                           ("synthetic-tagged.fit", "watch")]:
            (directory / name).write_bytes(generate(150, 2500, splits=mode))
