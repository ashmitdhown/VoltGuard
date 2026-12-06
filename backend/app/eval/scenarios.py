"""Built-in evaluation scenarios demonstrating adaptive agentic behavior."""

import time
from typing import Any

from app.agents.runner import IncidentSessionManager
from app.db.scada_db import inject_scada_scenario


EVAL_SCENARIOS: list[dict[str, Any]] = [
    {
        "id": "S1_INCOMPLETE_INFO",
        "name": "Incomplete & Ambiguous Intake",
        "category": "Requirement Understanding",
        "description": "Operator gives an underspecified outage alert without time horizon or Block C/V2G policy.",
        "scada_preset": "HEATWAVE_41C",
        "prompt": "Feeder B just tripped near Oakridge Clinic. Stabilize the microgrid.",
        "simulate_weather_failure": False,
        "follow_up_answers": {
            "horizon_hours": 6,
            "protect_residential_block_c": True,
            "allow_v2g": True,
        },
        "hitl_action": {"decision": "APPROVE", "feedback": "Proceed with stabilized schedule."},
    },
    {
        "id": "S2_THERMAL_VETO_REPLAN",
        "name": "Conflicting Rules & Thermal Derating Veto",
        "category": "Multi-Agent Negotiation & Replanning",
        "description": "41C heatwave derates Transformer T2 to 520 kW; Compliance Auditor catches overload on Pass 1 and forces V2G + shedding replan.",
        "scada_preset": "HEATWAVE_41C",
        "prompt": "Handle a 6-hour Feeder B heatwave constraint at 41C. Protect Residential Block C and allow EV V2G if required.",
        "simulate_weather_failure": False,
        "follow_up_answers": None,
        "hitl_action": {"decision": "APPROVE", "feedback": "Approved thermal-safe V2G dispatch."},
    },
    {
        "id": "S3_WEATHER_API_FAILURE",
        "name": "External Weather Tool Failure & Fallback",
        "category": "Tool Failure Recovery",
        "description": "Primary Solar/Weather API times out (HTTP 504); Engineer invokes SOP-05 Sec.1.2 conservative P10 PV baseline (-35%).",
        "scada_preset": "HEATWAVE_41C",
        "prompt": "Stabilize Oakridge microgrid for 6 hours at 41C; protect Residential Block C and enable V2G if needed.",
        "simulate_weather_failure": True,
        "follow_up_answers": None,
        "hitl_action": {"decision": "APPROVE", "feedback": "Acknowledged degraded solar forecast."},
    },
    {
        "id": "S4_SENSOR_CONFLICT_HITL_MODIFY",
        "name": "Conflicting SCADA Meters + HITL Constraint Change",
        "category": "Conflicting Data & Changing Requirements",
        "description": "Bus meter (910 kW) disagrees with smart meters (760 kW) by >10%, plus operator modifies plan at HITL gate to disable V2G and shed Block C.",
        "scada_preset": "METER_CONFLICT",
        "prompt": "Resolve 6-hour grid constraint at 41C. Protect Block C initially and allow V2G.",
        "simulate_weather_failure": False,
        "follow_up_answers": None,
        "hitl_action": {
            "decision": "MODIFY",
            "feedback": "Transit buses needed for morning routes: disable V2G and shed Residential Block C (shelter opened).",
            "constraints": {"allow_v2g": False, "protect_residential_block_c": False},
        },
        "final_hitl_approve": {"decision": "APPROVE", "feedback": "Confirmed revised non-V2G schedule."},
    },
    {
        "id": "S5_MID_RUN_BESS2_FAULT",
        "name": "Mid-Execution Battery Inverter Trip (BESS-2 Fault)",
        "category": "Dynamic Mid-Run Adaptation",
        "description": "After initial schedule reaches HITL gate, BESS-2 suffers an IGBT inverter trip (0 kW), forcing immediate DAG rewiring and diesel/V2G rebalance.",
        "scada_preset": "HEATWAVE_41C",
        "prompt": "Stabilize Oakridge microgrid for 6 hours at 41C. Protect Residential Block C and allow V2G.",
        "simulate_weather_failure": False,
        "follow_up_answers": None,
        "mid_run_fault": "BESS2_FAULT",
        "hitl_action": {"decision": "APPROVE", "feedback": "Approved emergency post-fault dispatch."},
    },
]


def run_evaluation_suite(force_offline: bool = True) -> dict[str, Any]:
    """Execute all 5 evaluation scenarios and return structured pass/fail metrics."""
    mgr = IncidentSessionManager()
    results: list[dict[str, Any]] = []

    for sc in EVAL_SCENARIOS:
        t0 = time.perf_counter()
        # Reset SCADA cleanly before each scenario
        inject_scada_scenario("RESET", incident_id="EVAL_RESET")
        state = mgr.start_incident(
            user_input=sc["prompt"],
            simulate_weather_failure=sc["simulate_weather_failure"],
            force_initial_unconstrained_pass=True,
            scada_preset=sc["scada_preset"],
            force_offline=force_offline,
        )

        iid = state["incident_id"]
        asked_clarification = bool(state.get("needs_clarification"))
        if asked_clarification and sc.get("follow_up_answers"):
            state = mgr.submit_clarifications(iid, sc["follow_up_answers"])

        if sc.get("mid_run_fault") and state.get("hitl_pending"):
            state = mgr.inject_mid_run_fault(iid, sc["mid_run_fault"])

        hitl = sc.get("hitl_action")
        if hitl and state.get("hitl_pending"):
            state = mgr.submit_hitl_decision(
                iid,
                decision=hitl["decision"],
                feedback=hitl.get("feedback", ""),
                constraints=hitl.get("constraints"),
            )

        if sc.get("final_hitl_approve") and state.get("hitl_pending"):
            f_hitl = sc["final_hitl_approve"]
            state = mgr.submit_hitl_decision(
                iid,
                decision=f_hitl["decision"],
                feedback=f_hitl.get("feedback", ""),
            )

        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        summary = (state.get("dispatch_plan") or {}).get("summary", {})
        audit = state.get("compliance_audit") or {}
        tool_statuses = [t["status"] for t in state.get("tool_traces", [])]
        msg_types = [m["msg_type"] for m in state.get("agent_messages", [])]

        # Scenario-specific assertions
        passed = state.get("phase") == "COMPLETED" and summary.get("tier1_unserved_kwh", 999) == 0.0
        if sc["id"] == "S1_INCOMPLETE_INFO":
            passed = passed and asked_clarification
        elif sc["id"] == "S2_THERMAL_VETO_REPLAN":
            passed = passed and ("VETO" in msg_types) and (state.get("dispatch_plan", {}).get("hourly_schedule", [{}])[0].get("t2_kw", 999) <= 520.5)
        elif sc["id"] == "S3_WEATHER_API_FAILURE":
            passed = passed and ("ERROR" in tool_statuses) and ("FALLBACK" in tool_statuses)
        elif sc["id"] == "S4_SENSOR_CONFLICT_HITL_MODIFY":
            passed = passed and (state.get("scada_snapshot", {}).get("diagnostics", {}).get("sensor_conflict") is True) and summary.get("v2g_kwh_total", 999) == 0.0
        elif sc["id"] == "S5_MID_RUN_BESS2_FAULT":
            passed = passed and ("BESS-2" in (state.get("scada_snapshot", {}).get("diagnostics", {}).get("faulted_assets") or []))

        results.append(
            {
                "scenario_id": sc["id"],
                "name": sc["name"],
                "category": sc["category"],
                "passed": passed,
                "elapsed_ms": elapsed_ms,
                "iterations": state.get("iteration_count", 0),
                "asked_clarification": asked_clarification,
                "veto_triggered": "VETO" in msg_types,
                "fallback_triggered": "FALLBACK" in tool_statuses,
                "citations_count": len(state.get("rag_citations", [])),
                "tier1_unserved_kwh": summary.get("tier1_unserved_kwh", None),
                "t2_peak_kw": summary.get("t2_peak_kw", None),
                "audit_status": audit.get("status"),
                "pdf_generated": (state.get("generated_docs") or {}).get("pdf_filename"),
            }
        )

    passed_count = sum(1 for r in results if r["passed"])
    return {
        "total": len(results),
        "passed": passed_count,
        "pass_rate_pct": round(passed_count / max(1, len(results)) * 100, 1),
        "results": results,
    }
