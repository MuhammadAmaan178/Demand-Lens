"""
DemandLens Backend — Phase 4 Test Suite: v2 Anomaly Detection API
Tests v2 anomaly endpoints (/api/anomalies and /api/anomaly-thresholds):
  1. Valid /anomalies and /api/anomalies requests with 10 v2 fields (no flagged_by)
  2. Default limit=100, summary.total=1352, and severity descending ordering
  3. Filtering by item_id, group, direction, reason, and limit
  4. 400 Bad Request on unknown item_id, invalid date/range, invalid group/direction/limit
  5. Strict temporal cutoff (date <= today)
  6. /api/anomaly-thresholds returns live group limits and item counts
"""

import sys
import unittest
from pathlib import Path

backend_dir = Path(__file__).resolve().parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app import app
from loader import registry


class DemandLensPhase4TestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = app.test_client()
        if not registry.is_loaded:
            registry.load_all()

    def test_01_valid_anomalies_request(self):
        for path in ["/anomalies?today=2016-04-24", "/api/anomalies?today=2016-04-24"]:
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200)
            data = res.get_json()
            self.assertEqual(data.get("today"), "2016-04-24")
            self.assertEqual(len(data["anomalies"]), 100)
            first = data["anomalies"][0]
            for field in [
                "item_id", "date", "sales", "forecast", "residual",
                "group", "threshold", "severity", "direction", "reason",
            ]:
                self.assertIn(field, first)
            self.assertNotIn("flagged_by", first)

    def test_02_summary_and_severity_sorting(self):
        res = self.client.get("/api/anomalies?today=2016-04-24&limit=500")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        summary = data["summary"]
        self.assertEqual(summary["total"], 1352)
        self.assertEqual(summary["spikes"] + summary["drops"], summary["total"])
        severities = [a["severity"] for a in data["anomalies"]]
        self.assertEqual(severities, sorted(severities, reverse=True))

    def test_03_filters_and_limit(self):
        res = self.client.get(
            "/api/anomalies?today=2016-04-24&group=Slow%20Sellers&direction=spike&limit=25"
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertLessEqual(len(data["anomalies"]), 25)
        for a in data["anomalies"]:
            self.assertEqual(a["group"], "Slow Sellers")
            self.assertEqual(a["direction"], "spike")

    def test_04_validation_errors_return_400(self):
        bad_urls = [
            "/api/anomalies",
            "/api/anomalies?today=2016-02-31",
            "/api/anomalies?today=2016-03-27",
            "/api/anomalies?today=2016-04-25",
            "/api/anomalies?today=2016-04-24&item_id=NONEXISTENT_XYZ",
            "/api/anomalies?today=2016-04-24&group=BadGroup",
            "/api/anomalies?today=2016-04-24&direction=sideways",
            "/api/anomalies?today=2016-04-24&limit=999",
        ]
        for url in bad_urls:
            res = self.client.get(url)
            self.assertEqual(res.status_code, 400, f"Expected 400 for {url}")
            self.assertIn("error", res.get_json())

    def test_05_no_anomaly_date_greater_than_today(self):
        cutoff = "2016-04-05"
        res = self.client.get(f"/api/anomalies?today={cutoff}&limit=500")
        self.assertEqual(res.status_code, 200)
        for a in res.get_json()["anomalies"]:
            self.assertLessEqual(a["date"], cutoff)

    def test_06_anomaly_thresholds_endpoint(self):
        res = self.client.get("/api/anomaly-thresholds")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertIn("rule_description", data)
        self.assertEqual(len(data["groups"]), 3)
        for g in data["groups"]:
            self.assertIn("group", g)
            self.assertIn("effective_threshold", g)
            self.assertIn("normal_error_std", g)
            self.assertIn("item_count", g)


if __name__ == "__main__":
    unittest.main(verbosity=2)
