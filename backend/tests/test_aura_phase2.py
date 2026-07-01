"""Aura Core Phase 2 backend regression tests.

Verifies: all-states expansion (36 states/UTs), gzip discovery bug-fix,
new endpoints (run-all async, run/:state async, retry, feeds, articles/raw).
"""
from __future__ import annotations

import os
import time
import requests
import pytest

BASE = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/") or "https://news-pipeline-3.preview.emergentagent.com"


# --- Health with new fields ---
class TestHealth:
    def test_health_all_states(self, api):
        r = api.get(f"{BASE}/api/health", timeout=15)
        assert r.status_code == 200
        j = r.json()
        assert j["status"] == "ok"
        assert j["db"]["ok"] is True
        assert j["version"] == "0.2.0"
        assert j["states"]["enabled"] == "all"
        assert j["states"]["allStates"] is True


# --- 36 states/UTs enumeration ---
class TestStates:
    def test_list_36_states(self, api):
        r = api.get(f"{BASE}/api/states", timeout=15)
        assert r.status_code == 200
        j = r.json()
        assert isinstance(j["items"], list)
        assert len(j["items"]) == 36, f"expected 36 states/UTs, got {len(j['items'])}"

    def test_key_states_present(self, api):
        r = api.get(f"{BASE}/api/states", timeout=15)
        slugs = {s["state"] for s in r.json()["items"]}
        required = {
            "andhra-pradesh", "karnataka", "kerala", "tamil-nadu", "telangana",
            "maharashtra", "delhi", "west-bengal", "uttar-pradesh",
            "jammu-kashmir", "ladakh", "puducherry", "chandigarh",
        }
        assert required.issubset(slugs), f"missing: {required - slugs}"

    def test_karnataka_config(self, api):
        r = api.get(f"{BASE}/api/states/karnataka", timeout=15)
        assert r.status_code == 200
        c = r.json()
        assert c["language"] == "kn"
        assert isinstance(c.get("rssFeeds"), list) and len(c["rssFeeds"]) > 1
        assert len(c["districts"]) == 31

    def test_tamil_nadu_config(self, api):
        r = api.get(f"{BASE}/api/states/tamil-nadu", timeout=15)
        assert r.status_code == 200
        c = r.json()
        assert c["language"] == "ta"
        assert len(c["districts"]) == 38


# --- Feeds endpoint ---
class TestFeeds:
    def test_feeds_shape(self, api):
        r = api.get(f"{BASE}/api/feeds", timeout=20)
        assert r.status_code == 200
        j = r.json()
        for k in ("total", "active", "failing", "recently_fetched", "byState"):
            assert k in j, f"missing key {k}"
        assert j["total"] > 100, f"expected >100 feeds, got {j['total']}"
        keys = set(j["byState"].keys())
        for s in ("karnataka", "kerala", "tamil-nadu", "telangana"):
            assert s in keys, f"byState missing {s}"


# --- Articles raw endpoint ---
class TestArticlesRaw:
    def test_raw_articles_total(self, api):
        r = api.get(f"{BASE}/api/articles/raw?limit=5", timeout=20)
        assert r.status_code == 200
        j = r.json()
        assert j["total"] > 1000, f"expected >1000 raw articles, got {j['total']}"
        assert isinstance(j["items"], list)
        if j["items"]:
            assert "state" in j["items"][0]

    def test_raw_articles_state_filter(self, api):
        r = api.get(f"{BASE}/api/articles/raw?state=karnataka&limit=3", timeout=20)
        assert r.status_code == 200
        j = r.json()
        assert j["total"] > 0
        for it in j["items"]:
            assert it["state"] == "karnataka"


# --- Async pipeline endpoints ---
class TestAsyncRunners:
    def test_run_all_returns_fast(self, api):
        t0 = time.time()
        r = api.post(f"{BASE}/api/agents/run-all", json={}, timeout=10)
        dt = time.time() - t0
        assert r.status_code == 200
        j = r.json()
        assert j["ok"] is True and j["started"] is True
        assert dt < 3.0, f"run-all took {dt:.2f}s — should be fire-and-forget <2s"

    def test_run_state_returns_fast(self, api):
        t0 = time.time()
        r = api.post(f"{BASE}/api/agents/run/karnataka", json={}, timeout=10)
        dt = time.time() - t0
        assert r.status_code == 200
        j = r.json()
        assert j["ok"] is True and j["started"] is True
        assert j["state"] == "karnataka"
        assert dt < 3.0, f"run/:state took {dt:.2f}s — should be fire-and-forget <2s"

    def test_run_state_unknown_404(self, api):
        r = api.post(f"{BASE}/api/agents/run/nonexistent-state", json={}, timeout=10)
        assert r.status_code == 404
        assert r.json().get("error") == "unknown_state"


# --- Retry endpoint ---
class TestRetry:
    def test_retry_processed(self, api):
        r = api.post(
            f"{BASE}/api/retry",
            json={"scope": "processed", "status": "rejected", "limit": 10},
            timeout=15,
        )
        assert r.status_code == 200
        j = r.json()
        assert j["scope"] == "processed"
        assert isinstance(j["reset"], int)
        assert j["status_from"] == "rejected"
        assert j["status_to"] == "ai_processed"

    def test_retry_raw(self, api):
        r = api.post(
            f"{BASE}/api/retry",
            json={"scope": "raw", "status": "extraction_failed", "limit": 5},
            timeout=15,
        )
        assert r.status_code == 200
        j = r.json()
        assert j["scope"] == "raw"
        assert isinstance(j["reset"], int)


# --- BUG-FIX VERIFICATION: gzip discovery ---
class TestGzipDiscoveryFix:
    """The critical fix: discovery agent must parse gzipped RSS feeds.
    Previously threw '\\u001f' error on gzip magic byte. Now fetches via
    axios (auto-decompress) then parses XML string.

    Note: inserted count may be 0 if articles already in DB from prior runs;
    what matters is that `duplicates + inserted` > 0 (proves feed was parsed).
    """

    def test_discovery_karnataka_parses_gzip(self, api):
        r = api.post(
            f"{BASE}/api/agents/run",
            json={"agent": "discovery", "context": {"states": ["karnataka"]}},
            timeout=180,
        )
        assert r.status_code == 200
        m = r.json()["result"]["metadata"]
        parsed = (m.get("inserted", 0) or 0) + (m.get("duplicates", 0) or 0)
        assert parsed > 100, f"gzip parsing failed: only {parsed} items across feeds"
        # Only News18 should fail (upstream 403 anti-bot, not our bug)
        failed = m.get("failedFeeds") or []
        non_403 = [f for f in failed if "403" not in str(f.get("error", ""))]
        assert not non_403, f"unexpected non-403 feed failures: {non_403}"

    def test_discovery_kerala_parses_gzip(self, api):
        r = api.post(
            f"{BASE}/api/agents/run",
            json={"agent": "discovery", "context": {"states": ["kerala"]}},
            timeout=180,
        )
        assert r.status_code == 200
        m = r.json()["result"]["metadata"]
        parsed = (m.get("inserted", 0) or 0) + (m.get("duplicates", 0) or 0)
        assert parsed > 100, f"gzip parsing failed: only {parsed} items"


# --- Sanity: no regressions on prior endpoints ---
class TestRegressions:
    def test_agents_list(self, api):
        r = api.get(f"{BASE}/api/agents", timeout=10)
        assert r.status_code == 200
        assert len(r.json()["items"]) >= 14

    def test_scheduler_status(self, api):
        r = api.get(f"{BASE}/api/scheduler/status", timeout=10)
        assert r.status_code == 200
        assert isinstance(r.json()["jobs"], list)

    def test_categories(self, api):
        r = api.get(f"{BASE}/api/categories", timeout=10)
        assert r.status_code == 200
        assert len(r.json()["items"]) == 12
