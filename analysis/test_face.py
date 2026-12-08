"""Tests for face.py - run from the repository root:

    python -m unittest analysis/test_face.py
"""
import gzip
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import face  # noqa: E402

LOG = """[2026-12-02T21:18:48.830Z] [FRONTEND] [INFO] face_model_delegate
  Context: {"sessionId":1}
  Details:
  {
    "delegate": "GPU"
  }

[2026-12-02T21:30:54.943Z] [FRONTEND] [INFO] video_recording_finalized
  URL: https://example.org/#/participant/interface
  Context: {"sessionId":1,"taskType":"voice"}
  Details:
  {
    "delegate": "GPU",
    "cameraFps": 28.6,
    "framesWithFace": 999,
    "camera": {"width": 480, "height": 640, "frameRate": 30}
  }

[2026-12-02T21:35:54.943Z] [FRONTEND] [INFO] video_recording_finalized
  Details:
  {
    "delegate": "CPU",
    "cameraFps": 15,
    "framesWithFace": 11,
    "detectMs": {"median": 60, "p95": 80},
    "camera": {"width": 480, "height": 640, "frameRate": 30}
  }
"""


def synthetic(frames=11, step_ms=100):
    """A still face: box 0.25..0.75 of the image, eye line tilted 45 degrees in pixels
    (480 x 640 image), every frame `step_ms` apart."""
    t = np.arange(frames) * step_ms
    x = np.full((frames, 478), 0.5)
    y = np.full((frames, 478), 0.5)
    x[:, 0], y[:, 0], x[:, 1], y[:, 1] = 0.25, 0.25, 0.75, 0.75
    x[:, face.EYE_OUTER_R], y[:, face.EYE_OUTER_R] = 0.4, 0.5
    x[:, face.EYE_OUTER_L], y[:, face.EYE_OUTER_L] = 0.6, 0.5 + 0.2 * 480 / 640  # 96 px across, 96 px down
    return t, x, y


def landmark_file(t, x, y, no_face=()):
    """gzipped transposed-v1 file: landmark-major coordinate lists."""
    d = {"format": "transposed-v1", "frameCount": len(t), "landmarkCount": x.shape[1],
         "timestamps": [int(v) + 5 for v in t], "captureTimestamps": [int(v) for v in t],
         "noFaceTimestamps": list(no_face), "noFaceCaptureTimestamps": list(no_face),
         "x": x.T.ravel().tolist(), "y": y.T.ravel().tolist(), "z": [0.0] * x.size}
    return gzip.compress(json.dumps(d).encode())


class LogTest(unittest.TestCase):
    def test_details_of_one_message(self):
        entries = face.log_entries(LOG, "video_recording_finalized")
        self.assertEqual([e["cameraFps"] for e in entries], [28.6, 15])
        self.assertEqual(face.log_entries(LOG, "face_model_delegate"), [{"delegate": "GPU"}])

    def test_take_with_the_same_number_of_face_frames(self):
        self.assertEqual(face.tracking_entry(LOG, 999)["delegate"], "GPU")
        self.assertEqual(face.tracking_entry(LOG, 11)["delegate"], "CPU")
        self.assertEqual(face.tracking_entry(LOG, 5)["delegate"], "CPU")  # no match: the last one
        self.assertEqual(face.tracking_entry("", 5), {})


class LandmarkTest(unittest.TestCase):
    def test_landmark_major_order_and_capture_times(self):
        t, x, y = synthetic(frames=3)
        x[1, 7] = 0.123  # frame 1, landmark 7
        tt, no_face, xx, yy = face.read_landmarks(landmark_file(t, x, y, no_face=[50]))
        np.testing.assert_array_equal(tt, t)  # captureTimestamps, not the processing times
        self.assertEqual(list(no_face), [50])
        self.assertEqual(xx.shape, (3, 478))
        self.assertEqual(xx[1, 7], 0.123)
        np.testing.assert_array_equal(yy, y)

    def test_rates_box_and_tilt(self):
        t, x, y = synthetic()  # 11 face frames over 1 s
        m = face.face_metrics(t, np.array([50, 150, 250, 350, 450]), x, y, 480, 640)
        self.assertEqual((m["frames_face"], m["frames_no_face"], m["span_s"]), (11, 5, 1.0))
        self.assertEqual(m["processed_fps"], 16.0)
        self.assertEqual(m["face_fps"], 11.0)
        self.assertEqual(m["tracking_fps"], 10.0)
        self.assertEqual(m["face_found_pct"], 68.8)
        self.assertEqual((m["face_x"], m["face_y"], m["face_height"]), (0.5, 0.5, 0.5))
        self.assertEqual(m["face_width_px"], 240)
        self.assertEqual(m["face_cut_off_pct"], 0.0)
        self.assertEqual(m["head_motion"], 0.0)
        self.assertEqual(m["roll_deg"], 45.0)  # in pixels; in image fractions it would be 36.9

    def test_cut_off_frames(self):
        t, x, y = synthetic()
        x[3, 5] = 1.02  # one of 11 frames has a landmark outside the image
        self.assertEqual(face.face_metrics(t, np.array([]), x, y, 480, 640)["face_cut_off_pct"], 9.1)

    def test_head_motion_in_face_widths(self):
        t, x, y = synthetic(frames=2)
        x[1] += 0.25  # the whole face moves half a face width (0.5 of the image) sideways
        m = face.face_metrics(t, np.array([]), x, y, 480, 640)
        self.assertAlmostEqual(m["head_motion"], 0.25, places=3)  # SD of two points = half the step


class SessionTest(unittest.TestCase):
    def test_row_from_the_export_zip(self):
        t, x, y = synthetic()
        with tempfile.TemporaryDirectory() as tmp:
            with zipfile.ZipFile(Path(tmp) / "export.zip", "w") as z:
                z.writestr("data/S1_O21_Cretelling_R1_D2026-12-02_21-30-55Z.json.gz", landmark_file(t, x, y))
                z.writestr("logs/session_1_log.txt", LOG)
            sessions = pd.DataFrame([
                {"session_id": "1", "device_type": "phone", "os": "Android", "browser": "Chrome 158",
                 "export": "export.zip"},
                {"session_id": "2", "device_type": "phone", "os": "iOS 26", "browser": "Safari 26",
                 "export": "export.zip"}])
            out = face.build(sessions, Path(tmp))
        self.assertEqual(list(out.columns), face.COLUMNS)
        one, two = out.iloc[0], out.iloc[1]
        self.assertEqual((one["group"], one["delegate"], one["camera"], one["camera_fps"]),
                         ("Android phone", "CPU", "480x640", 15))
        self.assertEqual(one["face_fps"], 11.0)
        self.assertEqual((two["group"], two["note"]), ("iPhone", "no landmark file"))


if __name__ == "__main__":
    unittest.main()
