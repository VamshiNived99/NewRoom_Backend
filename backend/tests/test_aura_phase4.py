"""Phase 4 backend tests for Aura Core.

Covers the six new enhancements from this iteration:
 - REQ-1: Supabase writes route through the `aura` schema (verified via
   POST /api/admin/api-keys → row visible in /api/admin/api-keys GET, which
   is served through supabase-js with { db: { schema: 'aura' } }).
 - REQ-3: startup DB check — implicitly verified because /api/database/status
   uses the same verifyDatabase() function, and it returns ok=true.
 - REQ-4: GET /api/database/status happy-path.
 - REQ-5: verify_database.sql exists with 6 required sections.
 - Regression: scheduler, RSS discovery (karnataka), AI pipeline (/api/stats),
   Supabase API-key CRUD, feed health buckets, translations state-native.
"""
import os
import time
import uuid
import pathlib
import requests
import pytest

BASE_URL = os.environ.get(
    "REACT_APP_BACKEND_URL", "https://news-pipeline-3.preview.emergentagent.com"
).rstrip("/")

REQUIRED_TABLES = {
    "news_sources", "raw_articles", "processed_articles", "translations",
    "article_sources", "agent_runs", "ai_logs", "scheduler_logs", "metrics",
    "users", "api_keys", "settings", "feed_health",
}


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


# ---------------- REQ-4: /api/database/status happy-path ----------------
class TestDatabaseStatusEndpoint:
    def test_status_ok_all_13_tables_present(self, api):
        r = api.get(f"{BASE_URL}/api/database/status", timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["schema"] == "aura"
        assert d["ok"] is True
        assert d["connected"] is True
        assert d["schema_exists"] is True
        assert d["missing_tables"] == []
        assert d["totals"]["known"] == 13
        assert d["totals"]["found"] == 13
        assert d["totals"]["total_rows"] > 5000, f"expected >5000 rows, got {d['totals']['total_rows']}"
        # Every required table present with a rows count
        names = {t["name"] for t in d["tables"]}
        assert REQUIRED_TABLES.issubset(names), f"missing tables: {REQUIRED_TABLES - names}"
        assert len(d["tables"]) == 13
        for t in d["tables"]:
            assert "name" in t and "rows" in t
            assert isinstance(t["rows"], int) and t["rows"] >= 0
        # checked_at is ISO
        assert "checked_at" in d and "T" in d["checked_at"]


# ---------------- REQ-5: verify_database.sql content ----------------
class TestVerifyDatabaseSqlScript:
    SQL_PATH = pathlib.Path("/app/aura-core/scripts/verify_database.sql")

    def test_file_exists(self):
        assert self.SQL_PATH.exists(), f"missing script at {self.SQL_PATH}"

    def test_has_six_sections(self):
        text = self.SQL_PATH.read_text()
        # 6 sections signalled by \echo directives
        for marker in [
            "1. schema exists",
            "2. all aura tables",
            "3. required tables coverage",
            "4. indexes",
            "5. RLS",
            "6. PostgREST",
        ]:
            assert marker in text, f"section marker missing: {marker}"
        # References aura schema and all 13 required tables
        assert "aura" in text
        for t in REQUIRED_TABLES:
            assert t in text, f"table {t} not referenced in verify_database.sql"


# ---------------- REQ-1: Writes go through aura schema (via api_keys) ----------------
class TestSupabaseSchemaScoping:
    created_id = None

    def test_create_api_key_writes_to_aura_api_keys(self, api):
        # baseline: current api_keys row count
        s0 = api.get(f"{BASE_URL}/api/database/status", timeout=30).json()
        base_rows = next(t["rows"] for t in s0["tables"] if t["name"] == "api_keys")

        name = f"TEST_phase4_{uuid.uuid4().hex[:6]}"
        r = api.post(
            f"{BASE_URL}/api/admin/api-keys",
            json={"name": name, "role": "read_only"},
            timeout=20,
        )
        assert r.status_code == 201, r.text
        d = r.json()
        assert d["api_key"].startswith("aura_")
        assert "warning" in d
        TestSupabaseSchemaScoping.created_id = d["id"]

        # Small delay to let the row settle if reader is a different pool
        time.sleep(1)

        # Row must appear in list (proves supabase-js read the aura.api_keys table)
        items = api.get(f"{BASE_URL}/api/admin/api-keys", timeout=15).json()["items"]
        assert any(k["id"] == TestSupabaseSchemaScoping.created_id for k in items), \
            "created key not visible via /api/admin/api-keys GET — schema scoping issue?"

        # And the /api/database/status row count for api_keys must have grown by exactly 1
        s1 = api.get(f"{BASE_URL}/api/database/status", timeout=30).json()
        new_rows = next(t["rows"] for t in s1["tables"] if t["name"] == "api_keys")
        assert new_rows == base_rows + 1, \
            f"aura.api_keys row count should have grown from {base_rows} to {base_rows+1}, got {new_rows}"

    def test_delete_api_key_persists(self, api):
        if not TestSupabaseSchemaScoping.created_id:
            pytest.skip("no key created")
        r = api.delete(
            f"{BASE_URL}/api/admin/api-keys/{TestSupabaseSchemaScoping.created_id}",
            timeout=15,
        )
        assert r.status_code == 200
        items = api.get(f"{BASE_URL}/api/admin/api-keys", timeout=15).json()["items"]
        row = next((k for k in items if k["id"] == TestSupabaseSchemaScoping.created_id), None)
        assert row is not None and row["is_active"] is False


# ---------------- Regression: Scheduler + Stats + Feeds + Translations ----------------
class TestRegression:
    def test_scheduler_status_4_jobs(self, api):
        r = api.get(f"{BASE_URL}/api/scheduler/status", timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert d["enabled"] is True
        names = {j["name"] for j in d["jobs"]}
        assert {"discovery", "pipeline", "images", "metrics"}.issubset(names)
        for j in d["jobs"]:
            assert j.get("running") in (False, True)

    def test_stats_ai_pipeline_healthy(self, api):
        r = api.get(f"{BASE_URL}/api/stats", timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert d["processed"] > 500, f"processed={d['processed']}"
        assert d["published"] > 100, f"published={d['published']}"
        assert d["raw"] > 2000, f"raw={d['raw']}"
        emergent_success = d.get("ai_usage", {}).get("emergent", {}).get("success", 0)
        assert emergent_success > 100, f"emergent success={emergent_success}"

    def test_discovery_karnataka_returns_ok(self, api):
        r = api.post(
            f"{BASE_URL}/api/agents/run",
            json={"agent": "discovery", "context": {"states": ["karnataka"]}},
            timeout=180,
        )
        assert r.status_code == 200
        d = r.json()
        assert d.get("ok") is True, d
        result = d.get("result", {})
        # Exclude News18 anti-bot 403 from success count expectation — spec: >=3
        items_success = result.get("itemsSuccess", 0)
        assert items_success >= 3, f"expected >=3 successful feeds excluding News18, got {items_success}: {result}"
        meta = result.get("metadata") or {}
        # discovery metadata should carry counters
        for k in ("inserted", "duplicates", "blocked"):
            assert k in meta, f"discovery metadata missing '{k}': {meta}"

    def test_feeds_shape_and_blocked_bucket(self, api):
        r = api.get(f"{BASE_URL}/api/feeds", timeout=20)
        assert r.status_code == 200
        d = r.json()
        assert len(d["items"]) == 118, f"expected 118 feeds, got {len(d['items'])}"
        b = d["buckets"]
        for k in ("healthy", "temporary_failure", "blocked", "disabled", "stale"):
            assert k in b
        assert b["blocked"] >= 15, f"expected >=15 blocked feeds (News18 anti-bot), got {b['blocked']}"

    def test_translations_state_native_only_telangana(self, api):
        r = api.get(f"{BASE_URL}/api/articles?state=telangana&limit=1", timeout=15)
        assert r.status_code == 200
        items = r.json().get("items", [])
        if not items:
            pytest.skip("No telangana published articles")
        tr = items[0].get("translations") or []
        # Normalise
        langs = set()
        if isinstance(tr, list):
            for x in tr:
                if isinstance(x, dict):
                    lang = x.get("language") or x.get("lang")
                    if lang:
                        langs.add(lang)
                elif isinstance(x, str):
                    langs.add(x)
        elif isinstance(tr, dict):
            langs = set(tr.keys())
        # Should be exactly {en, te} for telangana — no hi/ta/kn/ml
        assert langs == {"en", "te"}, f"telangana translations must be exactly en+te, got {langs}"
