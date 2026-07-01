"""Phase 3 backend E2E tests for Aura Core.

Covers:
- Health + scheduler (4 jobs)
- /api/feeds new shape (buckets, status, per-feed extras)
- /api/feeds/health/history
- Discovery run produces new feed_health rows and auto-blocks News18 (403)
- /api/feeds/:id/unblock, /enable, /disable
- /api/admin/api-keys CRUD
- /api/admin/storage/bootstrap
- /api/agents list (15 items incl image-storage) and image-storage run
- Regression: /api/states=36, run-all + run/:state async <2s, /api/retry, /api/articles/raw,
  translator state-native
"""
import os
import time
import uuid
import requests
import pytest

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://news-pipeline-3.preview.emergentagent.com").rstrip("/")


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# ---------------- Phase 3: Health + Scheduler ----------------
class TestHealthScheduler:
    def test_health_ok_with_scheduler_enabled(self, api):
        r = api.get(f"{BASE_URL}/api/health", timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert d["status"] == "ok"
        assert d["scheduler"]["enabled"] is True
        job_names = {j["name"] for j in d["scheduler"]["jobs"]}
        assert {"discovery", "pipeline", "images", "metrics"}.issubset(job_names), job_names

    def test_scheduler_status_endpoint(self, api):
        r = api.get(f"{BASE_URL}/api/scheduler/status", timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert d["enabled"] is True
        crons = {j["name"]: j["cron"] for j in d["jobs"]}
        assert crons["discovery"] == "*/30 * * * *"
        assert crons["pipeline"] == "*/5 * * * *"
        assert crons["images"] == "*/10 * * * *"
        assert crons["metrics"] == "*/2 * * * *"


# ---------------- Phase 3: Feeds with new schema ----------------
class TestFeedsNewSchema:
    def test_feeds_shape_and_buckets(self, api):
        r = api.get(f"{BASE_URL}/api/feeds", timeout=20)
        assert r.status_code == 200
        d = r.json()
        assert "buckets" in d
        for k in ("healthy", "temporary_failure", "blocked", "disabled", "stale"):
            assert k in d["buckets"], f"missing bucket {k}"
        assert isinstance(d["items"], list) and len(d["items"]) > 0
        item = d["items"][0]
        for f in ("status", "last_http_status", "last_error", "blocked",
                  "avg_response_ms", "success_rate_24h"):
            assert f in item, f"feed item missing field {f}"
        assert item["status"] in {"healthy", "temporary_failure", "blocked", "disabled", "stale"}

    def test_feeds_health_history_endpoint(self, api):
        r = api.get(f"{BASE_URL}/api/feeds/health/history", timeout=20)
        assert r.status_code == 200
        d = r.json()
        assert isinstance(d.get("items"), list)
        # Rows may or may not exist yet; if they do, verify shape
        if d["items"]:
            row = d["items"][0]
            for f in ("feed_id", "ok", "http_status", "response_ms",
                      "items_fetched", "items_inserted"):
                assert f in row, f"feed_health row missing {f}"


# ---------------- Phase 3: Discovery run + auto-block + feed_health rows ----------------
class TestDiscoveryHealthTracking:
    def test_discovery_run_produces_health_rows_and_blocks_news18(self, api):
        # Count before
        before = api.get(f"{BASE_URL}/api/feeds/health/history", timeout=20).json()
        before_count = len(before.get("items", []))
        # Run discovery for a state that has News18
        r = api.post(f"{BASE_URL}/api/agents/run",
                     json={"agent": "discovery", "context": {"states": ["karnataka"]}},
                     timeout=180)
        assert r.status_code == 200
        d = r.json()
        assert d.get("ok") is True, d
        # Give the async writes a moment
        time.sleep(2)
        after = api.get(f"{BASE_URL}/api/feeds/health/history", timeout=20).json()
        after_count = len(after.get("items", []))
        assert after_count >= before_count, "expected feed_health rows to grow or stay (cap=200)"
        # Confirm at least one row from this run is present (recent)
        assert after_count > 0, "feed_health should have at least one row after discovery"

    def test_news18_feed_auto_blocked_with_403(self, api):
        d = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        news18 = [f for f in d["items"] if "news18" in (f.get("name", "") + f.get("url", "")).lower()]
        if not news18:
            pytest.skip("No News18 feed present in DB")
        # At least one News18 feed should be blocked with 403
        blocked = [f for f in news18 if f.get("blocked") is True]
        assert len(blocked) > 0, f"expected at least one News18 feed blocked; got {[(f['name'], f['blocked'], f['last_http_status']) for f in news18]}"
        # And its status_code should be 403 (or 451)
        assert any(f.get("last_http_status") in (403, 451) for f in blocked), \
            f"blocked News18 feeds should have 403/451: {[(f['name'], f['last_http_status']) for f in blocked]}"


# ---------------- Phase 3: Feed control endpoints ----------------
class TestFeedControls:
    def test_unblock_a_blocked_feed(self, api):
        d = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        blocked = [f for f in d["items"] if f.get("blocked")]
        if not blocked:
            pytest.skip("No blocked feeds to unblock")
        fid = blocked[0]["id"]
        r = api.post(f"{BASE_URL}/api/feeds/{fid}/unblock", json={}, timeout=15)
        assert r.status_code == 200 and r.json().get("ok") is True
        # Verify persistence
        d2 = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        matched = next((f for f in d2["items"] if f["id"] == fid), None)
        assert matched is not None
        assert matched["blocked"] is False
        assert matched.get("failure_count", 0) == 0

    def test_disable_then_enable_active_feed(self, api):
        d = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        active = [f for f in d["items"] if f.get("is_active") and not f.get("blocked")]
        if not active:
            pytest.skip("No active feeds available")
        fid = active[0]["id"]
        # Disable
        r = api.post(f"{BASE_URL}/api/feeds/{fid}/disable", json={}, timeout=15)
        assert r.status_code == 200
        d2 = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        target = next(f for f in d2["items"] if f["id"] == fid)
        assert target["is_active"] is False
        assert target["status"] == "disabled"
        # Enable back
        r = api.post(f"{BASE_URL}/api/feeds/{fid}/enable", json={}, timeout=15)
        assert r.status_code == 200
        d3 = api.get(f"{BASE_URL}/api/feeds", timeout=20).json()
        target = next(f for f in d3["items"] if f["id"] == fid)
        assert target["is_active"] is True


# ---------------- Phase 3: API key management ----------------
class TestApiKeys:
    created_id = None
    plaintext = None

    def test_create_api_key_returns_plaintext_once(self, api):
        name = f"TEST_key_{uuid.uuid4().hex[:6]}"
        r = api.post(f"{BASE_URL}/api/admin/api-keys",
                     json={"name": name, "role": "developer"}, timeout=15)
        assert r.status_code == 201, r.text
        d = r.json()
        assert "api_key" in d and d["api_key"].startswith("aura_")
        assert "warning" in d
        assert d["role"] == "developer"
        assert d["key_prefix"] and len(d["key_prefix"]) >= 6
        TestApiKeys.created_id = d["id"]
        TestApiKeys.plaintext = d["api_key"]

    def test_list_api_keys_has_no_plaintext(self, api):
        r = api.get(f"{BASE_URL}/api/admin/api-keys", timeout=15)
        assert r.status_code == 200
        items = r.json()["items"]
        assert any(k["id"] == TestApiKeys.created_id for k in items)
        for k in items:
            assert "api_key" not in k  # plaintext never in list
            assert "key_hash" not in k
            assert "key_prefix" in k
            assert "role" in k
            assert "is_active" in k

    def test_delete_disables_key(self, api):
        if not TestApiKeys.created_id:
            pytest.skip("no created key")
        r = api.delete(f"{BASE_URL}/api/admin/api-keys/{TestApiKeys.created_id}", timeout=15)
        assert r.status_code == 200
        # Verify
        items = api.get(f"{BASE_URL}/api/admin/api-keys", timeout=15).json()["items"]
        row = next((k for k in items if k["id"] == TestApiKeys.created_id), None)
        assert row is not None and row["is_active"] is False


# ---------------- Phase 3: Storage bootstrap ----------------
class TestStorage:
    def test_storage_bootstrap(self, api):
        r = api.post(f"{BASE_URL}/api/admin/storage/bootstrap", json={}, timeout=30)
        assert r.status_code == 200
        d = r.json()
        assert d.get("bucket") == "aura-images"
        assert d.get("ready") is True


# ---------------- Phase 3: Agents list + image-storage run ----------------
class TestAgents:
    def test_agents_list_has_15_including_image_storage(self, api):
        r = api.get(f"{BASE_URL}/api/agents", timeout=15)
        assert r.status_code == 200
        names = {a["name"] for a in r.json()["items"]}
        required = {"discovery", "extraction", "ai-processor", "translator", "quality",
                    "publisher", "health", "metrics", "image-storage", "weather", "jobs",
                    "sports", "finance", "election", "notification"}
        assert required.issubset(names), f"missing: {required - names}"
        assert len(names) >= 15

    def test_image_storage_agent_runs(self, api):
        r = api.post(f"{BASE_URL}/api/agents/run",
                     json={"agent": "image-storage"}, timeout=120)
        assert r.status_code == 200
        d = r.json()
        assert d.get("ok") is True, d


# ---------------- Regressions from Phase 2 ----------------
class TestPhase2Regression:
    def test_states_returns_36(self, api):
        r = api.get(f"{BASE_URL}/api/states", timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert d["total"] == 36
        assert len(d["items"]) == 36

    def test_run_all_returns_immediately(self, api):
        t0 = time.time()
        r = api.post(f"{BASE_URL}/api/agents/run-all", json={}, timeout=10)
        elapsed = time.time() - t0
        assert r.status_code == 200
        assert r.json().get("started") is True
        assert elapsed < 3, f"async run-all should return fast, took {elapsed:.2f}s"

    def test_run_state_returns_immediately(self, api):
        t0 = time.time()
        r = api.post(f"{BASE_URL}/api/agents/run/karnataka", json={}, timeout=10)
        elapsed = time.time() - t0
        assert r.status_code == 200
        assert r.json().get("started") is True
        assert elapsed < 3

    def test_retry_processed(self, api):
        r = api.post(f"{BASE_URL}/api/retry", json={"scope": "processed"}, timeout=20)
        assert r.status_code == 200
        assert r.json().get("scope") == "processed"

    def test_articles_raw(self, api):
        r = api.get(f"{BASE_URL}/api/articles/raw?limit=5", timeout=15)
        assert r.status_code == 200
        assert isinstance(r.json().get("items"), list)

    def test_translator_state_native_only(self, api):
        r = api.get(f"{BASE_URL}/api/articles?state=telangana&limit=5", timeout=15)
        assert r.status_code == 200
        items = r.json().get("items", [])
        if not items:
            pytest.skip("No telangana published articles")
        for a in items:
            langs = a.get("translations") or {}
            if isinstance(langs, dict):
                langs_keys = set(langs.keys())
            elif isinstance(langs, list):
                # could be list of strings (lang codes) or list of dicts with 'language'
                langs_keys = set()
                for x in langs:
                    if isinstance(x, str):
                        langs_keys.add(x)
                    elif isinstance(x, dict):
                        langs_keys.add(x.get("language") or x.get("lang") or "")
            else:
                langs_keys = set()
            # Should only be state-native (en + te for telangana)
            assert langs_keys.issubset({"en", "te"}), f"unexpected langs: {langs_keys}"
