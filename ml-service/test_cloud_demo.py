import unittest

import numpy as np

import cloud_demo as demo


class DemoTests(unittest.TestCase):
    def test_reproducible_training(self):
        first = demo.fit()
        second = demo.fit()
        self.assertEqual(first["training_sha256"], second["training_sha256"])
        self.assertEqual(len(first["feature_columns"]), 13)
        self.assertEqual(first["threshold"], second["threshold"])
        rows = demo.generate("combined", 64, 5601)
        np.testing.assert_array_equal(demo.scores(first, rows), demo.scores(second, rows))
        self.assertFalse(set(range(demo.EVAL_SEED, demo.EVAL_SEED + 7)) & {demo.TRAIN_SEED})

    def test_separate_evaluation(self):
        metrics = demo.evaluate(demo.load())
        self.assertLess(metrics["false_positive_rate"], .05)
        self.assertGreater(metrics["detection_rate"], .80)
        self.assertEqual(set(metrics["flagged"]), set(demo.SCENARIOS))

    def test_live_model(self):
        results = [demo.predict(demo.generate(s, 1, 750000, 0)[0])
                   for s in ("normal", "vibration", "combined")]
        self.assertLess(results[0]["risk"], 35)
        self.assertTrue(35 <= results[1]["risk"] < 75)
        self.assertGreaterEqual(results[2]["risk"], 75)
        self.assertNotIn("failure_probability", results[2])

    def test_invalid_readings(self):
        for bad in (0, -1, np.inf, np.nan):
            with self.assertRaises(ValueError):
                demo.predict(dict(demo.generate("normal", 1, 3)[0], rpm=bad))
        with self.assertRaises(ValueError):
            demo.generate("unknown", 1, 9)


if __name__ == "__main__":
    unittest.main()
