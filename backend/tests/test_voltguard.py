"""Automated test suite covering RAG, LP solver, SCADA DB, FastAPI, and all 5 evaluation scenarios."""

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.db.scada_db import init_db, inject_scada_scenario
from app.eval.scenarios import run_evaluation_suite
from app.main import app
from app.rag.knowledge_base import get_knowledge_base
from app.tools.power_optimizer import solve_power_dispatch
from app.tools.weather_tool import compute_conservative_pv_fallback, fetch_weather_solar_forecast


def test_rag_hybrid_retrieval_citations():
    kb = get_knowledge_base()
    assert len(kb.chunks) >= 8
    hits = kb.search("Transformer T2 thermal derating 41C limit", top_k=3)
    assert len(hits) > 0
    assert any("SOP-02" in h["doc_id"] for h in hits)
    assert any("520 kW" in h["content"] for h in hits)


def test_weather_failure_and_conservative_fallback():
    err = fetch_weather_solar_forecast(horizon_hours=6, simulate_api_failure=True)
    assert err["status"] == "ERROR"
    assert err["error_code"] == "WEATHER_API_TIMEOUT"

    fb = compute_conservative_pv_fallback(horizon_hours=6, base_temp_c=41.0)
    assert fb["status"] == "DEGRADED_FORECAST"
    assert len(fb["hourly"]) == 6


def test_lp_solver_respects_thermal_derating_and_v2g():
    init_db(reset=True)
    snap = inject_scada_scenario("HEATWAVE_41C")
    wx = fetch_weather_solar_forecast(horizon_hours=6, base_temp_c=41.0)
    pv = [h["pv_forecast_kw"] for h in wx["hourly"]]
    temps = [h["ambient_temp_c"] for h in wx["hourly"]]

    # Unaudited nominal pass allows T2 up to 650kW
    nominal = solve_power_dispatch(snap, pv, temps, horizon_hours=6, apply_thermal_derating=False, allow_v2g=False)
    assert nominal["feasible"] is True
    assert nominal["summary"]["t2_peak_kw"] > 520.0

    # Audited thermal-derated pass caps every slot to its temperature-derated limit (520kW at >=40C)
    compliant = solve_power_dispatch(snap, pv, temps, horizon_hours=6, apply_thermal_derating=True, allow_v2g=True)
    assert compliant["feasible"] is True
    assert compliant["hourly_schedule"][0]["t2_kw"] <= 520.1
    assert all(s["t2_kw"] <= s["t2_limit_kw"] + 0.1 for s in compliant["hourly_schedule"])
    assert compliant["summary"]["tier1_unserved_kwh"] == 0.0


def test_all_five_agentic_evaluation_scenarios():
    report = run_evaluation_suite(force_offline=True)
    assert report["total"] == 5
    assert report["passed"] == 5, f"Failed scenario(s): {report}"


def test_fastapi_endpoints_and_pdf_download():
    client = TestClient(app)
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["kb_chunks"] >= 8

    # Start incident -> hits HITL gate -> approve -> download PDF
    res = client.post(
        "/api/incidents",
        json={
            "user_input": "Stabilize Oakridge microgrid for 6 hours at 41C. Protect Block C and allow V2G.",
            "scada_preset": "HEATWAVE_41C",
            "force_offline": True,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["hitl_pending"] is True
    iid = data["incident_id"]

    res2 = client.post(
        f"/api/incidents/{iid}/hitl",
        json={"decision": "APPROVE", "feedback": "Looks safe"},
    )
    assert res2.status_code == 200
    done = res2.json()
    assert done["phase"] == "COMPLETED"
    pdf_name = done["generated_docs"]["pdf_filename"]

    pdf_resp = client.get(f"/api/reports/{pdf_name}")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert len(pdf_resp.content) > 500
