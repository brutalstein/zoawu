import io
import json
import os
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "workers" / "music"))
from audio import PEAK, RATE, RMS, finish
import compose


class MusicAudioTest(unittest.TestCase):
    def test_loop_joins_at_the_bar_and_hits_the_rms_target(self):
        bar = RATE * 2
        signal = np.sin(np.arange(bar * 4) * 0.08)[None, :] * 0.2
        pcm = finish(signal, RATE, 120, 6, True)
        self.assertEqual(pcm.shape, (bar * 3, 2))
        np.testing.assert_array_equal(pcm[:, 0], pcm[:, 1])
        out = pcm[:, 0] / 32767
        self.assertAlmostEqual(np.sqrt(np.mean(out ** 2)), RMS, places=5)
        self.assertLessEqual(abs(out[0] - out[-1]), np.max(np.abs(np.diff(out))))
        self.assertNotEqual(pcm[0, 0], 0)

    def test_ending_is_peak_limited_and_bad_audio_is_rejected(self):
        signal = np.full((2, RATE), 0.001, dtype=np.float32)
        signal[:, 100:103] = 1  # a peak a few samples wide is no clipping
        pcm = finish(signal, RATE, 120, 1, False)
        self.assertAlmostEqual(np.max(np.abs(pcm)) / 32767, PEAK, places=4)
        np.testing.assert_array_equal(pcm[-1], (0, 0))
        for bad, reason in ((0, "silent"), (0.2, "silent"), (1, "clipped"), (np.nan, "non-finite")):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, reason):
                finish(np.full((1, RATE), bad), RATE, 120, 1, False)

    def test_worker_keeps_good_takes_and_continues_after_a_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            listing = Path(folder) / "cues.json"
            listing.write_text(json.dumps([{"id": name} for name in ("calm", "tense", "won")]), encoding="utf-8")
            pcm = np.full((120, 2), 1000, dtype="<i2")
            env = {"ZOAWU_MUSIC_MODEL": compose.MODEL, "ZOAWU_MUSIC_ROOT": folder, "ZOAWU_MUSIC_LICENSE": "mit"}
            stdout, stderr = io.StringIO(), io.StringIO()
            with patch.dict(os.environ, env), patch.object(compose, "open_model") as load, redirect_stdout(stdout), redirect_stderr(stderr):
                load.return_value.side_effect = [pcm, ValueError("audio is silent"), pcm]
                self.assertEqual(compose.main(listing), 1)
                self.assertEqual(stderr.getvalue(), "tense: audio is silent\n")
                load.return_value.side_effect = [pcm]
                self.assertEqual(compose.main(listing), 0)
                self.assertEqual(load.call_count, 2)
                self.assertEqual(load.return_value.call_count, 4)
            self.assertEqual([json.loads(line)["kept"] for line in stdout.getvalue().splitlines()], [False, False, True, False, True])
            with wave.open(str(Path(folder) / "won.wav")) as audio:
                self.assertEqual((audio.getnchannels(), audio.getsampwidth(), audio.getframerate()), (2, 2, RATE))
