import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path


DIRECTORY = Path(__file__).resolve().parent
GENERATOR = DIRECTORY / "generate_synthetic_fit.py"
FIT_EPOCH = 631_065_600


def fit_crc(data):
    # FIT SDK's nibble table; independent from the generator's bitwise CRC.
    table = (
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
        0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    )
    value = 0
    for byte in data:
        value = (value >> 4) ^ table[(value ^ byte) & 15]
        value = (value >> 4) ^ table[(value ^ (byte >> 4)) & 15]
    return value


def read_messages(fit):
    """Read normal, little-endian FIT records without the generator's helpers."""
    assert fit[8:12] == b".FIT"
    size = struct.unpack_from("<I", fit, 4)[0]
    assert len(fit) == 14 + size + 2
    assert struct.unpack_from("<H", fit, 12)[0] == fit_crc(fit[:12])
    assert struct.unpack_from("<H", fit, len(fit) - 2)[0] == fit_crc(fit[:-2])
    definitions = {}
    messages = []
    pos = 14
    while pos < 14 + size:
        header = fit[pos]
        pos += 1
        local = header & 0x0F
        if header & 0x40:
            assert fit[pos + 1] == 0  # little endian
            number = struct.unpack_from("<H", fit, pos + 2)[0]
            count = fit[pos + 4]
            pos += 5
            fields = []
            for _ in range(count):
                field, width, _base = fit[pos:pos + 3]
                fields.append((field, width))
                pos += 3
            definitions[local] = (number, fields)
        else:
            number, fields = definitions[local]
            values = {}
            for field, width in fields:
                values[field] = int.from_bytes(fit[pos:pos + width], "little")
                pos += width
            messages.append((number, values))
    return messages


class SyntheticFitDateTest(unittest.TestCase):
    def test_custom_dates_preserve_complete_workout_and_duplicate_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            first = Path(directory) / "nested" / "first.fit"
            duplicate = Path(directory) / "duplicate.fit"
            generator = Path(directory) / GENERATOR.name
            shutil.copyfile(GENERATOR, generator)
            for date in ("2024-02-29", "2031-12-31"):
                for output in (first, duplicate):
                    subprocess.run(
                        [sys.executable, str(generator), "--date", date, "--output", str(output)],
                        check=True,
                        capture_output=True,
                    )
                data = first.read_bytes()
                self.assertEqual(data, duplicate.read_bytes(), "reimport must be byte-identical")
                messages = read_messages(data)
                session = [fields for number, fields in messages if number == 18]
                laps = [fields for number, fields in messages if number == 19]
                records = [fields for number, fields in messages if number == 20]
                events = [fields for number, fields in messages if number == 21]
                activity = [fields for number, fields in messages if number == 34]
                start = int(
                    datetime.fromisoformat(date).replace(hour=12, tzinfo=timezone.utc).timestamp()
                ) - FIT_EPOCH
                self.assertEqual(len(session), 1)
                self.assertEqual((session[0][2], session[0][253]), (start, start + 2400))
                self.assertEqual((session[0][8], session[0][9]), (2400000, 600000))
                self.assertEqual(len(laps), 6)
                for index, lap in enumerate(laps):
                    self.assertEqual(
                        (lap[2], lap[253]), (start + 400 * index, start + 400 * (index + 1))
                    )
                    self.assertEqual((lap[8], lap[9]), (400000, 100000))
                self.assertEqual(len(records), 2401)
                self.assertEqual(
                    [record[253] for record in records], list(range(start, start + 2401))
                )
                self.assertTrue(all(record[3] == 150 for record in records))
                self.assertEqual(sum(record[6] == 0xFFFF for record in records), 1)
                self.assertEqual(sum(record[0] == 0x7FFFFFFF for record in records), 5)
                self.assertEqual([event[253] for event in events], [start, start + 2400])
                self.assertEqual(activity[0][5], start + 2400 + 7200)

    def test_interval_ground_truth_survives_unrelated_auto_laps(self):
        def read(name):
            messages = read_messages((DIRECTORY / name).read_bytes())
            return {kind: [row for key, row in messages if key == kind]
                    for kind in (18, 19, 20, 21)}

        manual = read("synthetic-intervals.fit")
        automatic = read("synthetic-autolaps.fit")
        self.assertEqual(manual[20], automatic[20])
        self.assertEqual(manual[21], automatic[21])
        start = manual[18][0][2]
        self.assertEqual([(e[253] - start, e[1]) for e in manual[21]],
                         [(0, 0), (420, 4), (440, 0), (650, 4)])
        self.assertEqual([(lap[2] - start, lap[9]) for lap in manual[19] if lap[13] == 4000],
                         [(120, 40000), (270, 40000), (440, 40000)])
        self.assertEqual([lap[9] for lap in automatic[19]], [100000, 95000])
        for trace in (manual, automatic):
            self.assertEqual(sum(lap[8] for lap in trace[19]), 630000)
            self.assertEqual(trace[18][0][9], 195000)

    def test_tagged_laps_point_to_reused_workout_definitions(self):
        messages = read_messages((DIRECTORY / "synthetic-tagged.fit").read_bytes())
        self.assertEqual([r[71] for kind, r in messages if kind == 19], [0, 1, 2, 1, 2, 1, 2, 4])
        self.assertEqual([r[254] for kind, r in messages if kind == 27], [0, 1, 2, 3, 4])

    def test_default_output_stays_identical_and_invalid_dates_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            generator = Path(directory) / GENERATOR.name
            shutil.copyfile(GENERATOR, generator)
            subprocess.run([sys.executable, str(generator)], check=True, capture_output=True)
            for name in ("synthetic-activity.fit", "synthetic-alternative.fit",
                         "synthetic-intervals.fit", "synthetic-autolaps.fit", "synthetic-tagged.fit"):
                self.assertEqual(
                    (Path(directory) / name).read_bytes(), (DIRECTORY / name).read_bytes()
                )
            output = Path(directory) / "dated.fit"
            subprocess.run(
                [sys.executable, str(generator), "--date", "2026-09-18", "--output", str(output)],
                check=True,
                capture_output=True,
            )
            self.assertEqual(output.read_bytes(), (DIRECTORY / "synthetic-activity.fit").read_bytes())
            output = Path(directory) / "invalid.fit"
            for arguments in (
                ["--date", "2023-02-29", "--output", str(output)],
                ["--date", "2024-01-01"],
                ["--output", str(output)],
            ):
                result = subprocess.run(
                    [sys.executable, str(generator), *arguments], capture_output=True
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
