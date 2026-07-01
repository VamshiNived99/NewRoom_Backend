"""Aura Core backend regression tests.

Covers stateless endpoints (no DB tables required) and the Emergent LLM
bridge. DB-dependent endpoints (/api/articles, /api/sources, /api/runs,
/api/stats) are expected to fail with 'table not found' until migration is
run, so are only smoke-checked to confirm the backend does not crash.
"""
from __future__ import annotations

import os
import requests
import pytest

BASE = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/") or "https://news-pipeline-3.preview.emergentagent.com"
# Direct FastAPI base (used only for /internal/* which is not routed through /api ingress)
INTERNAL = "http://127.0.0.1:8001"


# --- Health & core discovery ---
class TestHealth:
    def test_health_shape(self, api):
        r = api.get(f"{BASE}/api/health", timeout=15)
        assert r.status_code == 200
        j = r.json()
        for k in ("status", "db", "providers", "scheduler", "states"):
            assert k in j, f"missing {k}"
        assert isinstance(j["providers"], list) and len(j["providers"]) >= 2
        jobs = {job["name"] for job in j["scheduler"]["jobs"]}
        assert {"discovery", "pipeline", "metrics"}.issubset(jobs)
        assert "telangana" in j["states"]


# --- State/config metadata (no DB required) ---
class TestStates:
    def test_list_states(self, api):
        r = api.get(f"{BASE}/api/states", timeout=10)
        assert r.status_code == 200
        j = r.json()
        assert "telangana" in j["enabled"]
        tg = next((s for s in j["items"] if s["state"] == "telangana"), None)
        assert tg is not None
        assert tg["feeds"] == 7
        assert tg["districts"] == 33

    def test_get_telangana(self, api):
        r = api.get(f"{BASE}/api/states/telangana", timeout=10)
        assert r.status_code == 200
        cfg = r.json()
        assert cfg["state"] == "telangana"
        assert len(cfg["rssFeeds"]) == 7
        assert len(cfg["districts"]) == 33

    def test_unknown_state_404(self, api):
        r = api.get(f"{BASE}/api/states/nowhere", timeout=10)
        assert r.status_code == 404


class TestCategories:
    def test_categories(self, api):
        r = api.get(f"{BASE}/api/categories", timeout=10)
        assert r.status_code == 200
        j = r.json()
        assert isinstance(j["items"], list)
        assert len(j["items"]) == 12


class TestConfig:
    def test_config(self, api):
        r = api.get(f"{BASE}/api/config", timeout=10)
        assert r.status_code == 200
        j = r.json()
        assert "node_env" in j
        assert "telangana" in j["enabled_states"]
        assert len(j["default_languages"]) == 6
        assert "discovery" in j["scheduler"] and "pipeline" in j["scheduler"]
        assert "providers" in j["ai"] and isinstance(j["ai"]["providers"], list)


class TestAgents:
    def test_list_agents(self, api):
        r = api.get(f"{BASE}/api/agents", timeout=10)
        assert r.status_code == 200
        items = r.json()["items"]
        names = {a["name"] for a in items}
        required_core = {"discovery", "extraction", "ai-processor", "translator", "quality", "publisher", "health", "metrics"}
        assert required_core.issubset(names), f"missing core agents: {required_core - names}"
        # spec expects 14 agents (8 core + 6 placeholders)
        assert len(items) >= 14, f"expected >=14 agents, got {len(items)}: {sorted(names)}"

    def test_run_health_agent(self, api):
        r = api.post(f"{BASE}/api/agents/run", json={"agent": "health"}, timeout=30)
        assert r.status_code == 200
        j = r.json()
        assert j.get("ok") is True
        meta = j.get("result", {}).get("metadata") or j.get("metadata") or {}
        # health agent should report db + providers
        assert "db" in meta or "providers" in meta or "provider" in meta


class TestScheduler:
    def test_scheduler_status(self, api):
        r = api.get(f"{BASE}/api/scheduler/status", timeout=10)
        assert r.status_code == 200
        j = r.json()
        assert j["enabled"] is True
        assert isinstance(j["jobs"], list) and len(j["jobs"]) >= 3


class TestDocs:
    def test_docs(self, api):
        r = requests.get(f"{BASE}/api/docs", timeout=10, allow_redirects=False)
        assert r.status_code in (200, 301, 302, 308)


# --- DB-dependent endpoints: expected to fail gracefully (no crash) ---
class TestDbDependentGraceful:
    @pytest.mark.parametrize("path", ["/api/articles", "/api/sources", "/api/runs", "/api/stats"])
    def test_no_crash(self, api, path):
        r = api.get(f"{BASE}{path}", timeout=15)
        # Should return either 200 (if table exists) or 4xx/5xx with JSON error, never a proxy timeout
        assert r.status_code in (200, 400, 404, 500, 502, 503), f"{path} -> {r.status_code}"
        # Body must be JSON parseable
        try:
            r.json()
        except Exception as e:
            pytest.fail(f"{path} returned non-JSON: {e}")


# --- Internal bridge (Emergent LLM) - hit FastAPI directly ---
class TestInternal:
    def test_internal_health(self):
        r = requests.get(f"{INTERNAL}/internal/health", timeout=10)
        assert r.status_code == 200
        j = r.json()
        assert j["node_running"] is True
        assert j["emergent_key_set"] is True

    def test_emergent_ai_generate_json(self):
        r = requests.post(
            f"{INTERNAL}/internal/ai/generate",
            json={"prompt": 'return {"ok":true} JSON', "json": True},
            timeout=60,
        )
        assert r.status_code == 200, f"emergent bridge failed: {r.status_code} {r.text[:400]}"
        j = r.json()
        assert "text" in j and isinstance(j["text"], str) and len(j["text"]) > 0
        # sanity: should contain 'ok' somewhere
        assert "ok" in j["text"].lower()
