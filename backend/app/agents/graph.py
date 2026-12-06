"""LangGraph multi-agent orchestration engine for VoltGuard."""

import re
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from langchain_core.tools import tool
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from app.agents.llm_client import VoltGuardLLM
from app.agents.state import AgentMessage, TaskNode, ToolTrace, VoltGuardState
from app.rag.knowledge_base import get_knowledge_base
from app.tools.doc_generator import generate_switching_order_documents
from app.tools.power_optimizer import power_dispatch_optimizer_tool, solve_power_dispatch
from app.tools.scada_tools import (
    execute_approved_switching_order,
    inspect_scada_state,
    query_scada_telemetry_tool,
)
from app.tools.weather_tool import (
    compute_conservative_pv_fallback,
    fetch_weather_solar_forecast,
    weather_solar_forecast_tool,
)


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%H:%M:%S")


def _msg(
    from_agent: str,
    to_agent: str,
    msg_type: str,
    content: str,
    citations: list[str] | None = None,
    model_source: str = "SYSTEM",
) -> AgentMessage:
    return {
        "id": str(uuid.uuid4())[:8],
        "timestamp": _now(),
        "from_agent": from_agent,
        "to_agent": to_agent,
        "msg_type": msg_type,
        "content": content,
        "citations": citations or [],
        "model_source": model_source,
    }


def _trace(
    agent: str,
    tool_name: str,
    status: str,
    inputs: dict[str, Any],
    summary: str,
) -> ToolTrace:
    return {
        "id": str(uuid.uuid4())[:8],
        "timestamp": _now(),
        "agent": agent,
        "tool_name": tool_name,
        "status": status,
        "inputs": inputs,
        "summary": summary,
    }


def _get_llm(state: VoltGuardState) -> VoltGuardLLM:
    clar = state.get("clarifications") or {}
    return VoltGuardLLM(
        api_key=clar.get("_runtime_api_key"),
        model_name=clar.get("_runtime_model"),
        base_url=clar.get("_runtime_base_url"),
        force_offline=clar.get("_force_offline"),
    )


# ---------------------------------------------------------------------------
# Node 1: Requirement Understanding & Ambiguity Detection
# ---------------------------------------------------------------------------
def intake_analyzer_node(state: VoltGuardState) -> dict[str, Any]:
    llm = _get_llm(state)
    user_input = (state.get("user_input") or "").strip()
    clarifications = dict(state.get("clarifications") or {})
    messages = list(state.get("agent_messages") or [])

    # Deterministic extraction baseline + LLM refinement
    hours_match = re.search(r"(\d+)[\s-]*(?:h|hr|hrs|hour|hours)\b", user_input.lower())
    extracted_hours = int(hours_match.group(1)) if hours_match else clarifications.get("horizon_hours")

    lower = user_input.lower()
    mentions_block_c = any(k in lower for k in ["block c", "residential", "senior", "cooling center", "protect all", "eco"])
    allow_v2g_match = bool(re.search(r"(?:allow|enable|use)\b[^.]{0,25}\bv2g\b", lower))
    no_v2g_match = bool(re.search(r"(?:no|disable|disallow|forbid)\b[^.]{0,20}\bv2g\b", lower))

    fallback_parsed = {
        "horizon_hours": extracted_hours,
        "protect_residential_block_c": (
            False if "shed block c" in lower or "cut residential" in lower else (True if mentions_block_c else None)
        ),
        "allow_v2g": True if allow_v2g_match else (False if no_v2g_match else None),
        "missing_fields": [],
    }
    if not extracted_hours:
        fallback_parsed["missing_fields"].append("horizon_hours")
    if fallback_parsed["protect_residential_block_c"] is None and "protect_residential_block_c" not in clarifications:
        fallback_parsed["missing_fields"].append("protect_residential_block_c")

    parsed, src = llm.generate_json(
        system_prompt=(
            "You are the VoltGuard Incident Intake Analyzer. Extract operational parameters from the operator's message. "
            "Return JSON with keys: horizon_hours (int or null), protect_residential_block_c (bool or null), "
            "allow_v2g (bool or null), missing_fields (list of missing critical parameter names)."
        ),
        user_prompt=f"Operator incident report: {user_input}\nAlready provided clarifications: {clarifications}",
        fallback_dict=fallback_parsed,
    )

    horizon = clarifications.get("horizon_hours") or parsed.get("horizon_hours") or extracted_hours
    protect_c = clarifications.get("protect_residential_block_c")
    if protect_c is None:
        protect_c = parsed.get("protect_residential_block_c")
    allow_v2g = clarifications.get("allow_v2g")
    if allow_v2g is None:
        allow_v2g = parsed.get("allow_v2g")

    questions: list[dict[str, Any]] = []
    if not horizon:
        questions.append(
            {
                "id": "horizon_hours",
                "question": "What target outage / stabilization horizon should we optimize for?",
                "options": ["4 hours", "6 hours", "8 hours"],
                "default": 6,
            }
        )
    if protect_c is None:
        questions.append(
            {
                "id": "protect_residential_block_c",
                "question": "Should Residential Block C (Senior Living, FEEDER-C1) be kept in protected eco-cooling mode (95 kW) or allowed to shed?",
                "options": ["Protect Block C (95 kW eco-mode)", "Allow full curtailment if needed"],
                "default": True,
            }
        )
    if allow_v2g is None and not clarifications.get("_skip_v2g_question"):
        questions.append(
            {
                "id": "allow_v2g",
                "question": "If transformer derating creates a deficit, may the planner include Municipal EV Depot V2G export (up to 100 kW, subject to HITL sign-off)?",
                "options": ["Allow V2G if needed", "Do not use EV fleet V2G"],
                "default": True,
            }
        )

    if questions:
        q_text = "\n".join(f"- {q['question']}" for q in questions)
        messages.append(
            _msg(
                "COMMANDER",
                "OPERATOR",
                "INTAKE",
                f"Detected missing operational parameters before dispatch planning:\n{q_text}",
                model_source=src,
            )
        )
        return {
            "phase": "CLARIFICATION_REQUIRED",
            "needs_clarification": True,
            "clarifying_questions": questions,
            "agent_messages": messages,
            "llm_mode": llm.mode_label,
        }

    # All required parameters resolved
    resolved_horizon = int(horizon)
    resolved_protect_c = bool(protect_c)
    resolved_v2g = bool(allow_v2g) if allow_v2g is not None else False
    diesel_var = bool(clarifications.get("diesel_variance_approved", False))

    messages.append(
        _msg(
            "COMMANDER",
            "ALL_AGENTS",
            "INTAKE",
            (
                f"Parameters confirmed: {resolved_horizon}h horizon | "
                f"Block C protected={resolved_protect_c} | EV V2G permitted={resolved_v2g}."
            ),
            model_source=src,
        )
    )
    return {
        "phase": "PLANNING",
        "needs_clarification": False,
        "clarifying_questions": [],
        "horizon_hours": resolved_horizon,
        "protect_residential_block_c": resolved_protect_c,
        "allow_v2g": resolved_v2g,
        "diesel_variance_approved": diesel_var,
        "apply_thermal_derating": False if state.get("force_initial_unconstrained_pass", True) else True,
        "enforce_diesel_runtime_cap": True,
        "iteration_count": 0,
        "max_iterations": state.get("max_iterations", 4),
        "hitl_decision": "PENDING",
        "agent_messages": messages,
        "llm_mode": llm.mode_label,
    }


# ---------------------------------------------------------------------------
# Node 2: Commander / Dynamic DAG Planner
# ---------------------------------------------------------------------------
def commander_planner_node(state: VoltGuardState) -> dict[str, Any]:
    llm = _get_llm(state)
    iteration = int(state.get("iteration_count", 0))
    messages = list(state.get("agent_messages") or [])
    audit = state.get("compliance_audit") or {}
    hitl_decision = state.get("hitl_decision", "PENDING")
    hitl_feedback = state.get("hitl_feedback", "")
    hitl_constraints = state.get("hitl_constraints") or {}

    apply_derating = bool(state.get("apply_thermal_derating", False))
    allow_v2g = bool(state.get("allow_v2g", False))
    protect_c = bool(state.get("protect_residential_block_c", True))
    enforce_dg_cap = bool(state.get("enforce_diesel_runtime_cap", True))
    dg_var = bool(state.get("diesel_variance_approved", False))
    emerg_bess = bool(state.get("emergency_bess_floor", False))
    horizon = int(state.get("horizon_hours", 6))

    if iteration == 0 and not state.get("task_dag"):
        dag: list[TaskNode] = [
            {"id": "T1", "title": "Inspect Live SCADA Telemetry & Faults", "owner_agent": "GRID_ENGINEER", "depends_on": [], "status": "in_progress", "notes": ""},
            {"id": "T2", "title": f"Fetch {horizon}h Weather & Solar PV Forecast", "owner_agent": "GRID_ENGINEER", "depends_on": ["T1"], "status": "pending", "notes": ""},
            {"id": "T3", "title": "Retrieve SOPs & Safety Limits via RAG", "owner_agent": "COMPLIANCE_AUDITOR", "depends_on": ["T1"], "status": "pending", "notes": ""},
            {"id": "T4", "title": "Compute Optimal Power Dispatch Schedule", "owner_agent": "GRID_ENGINEER", "depends_on": ["T2", "T3"], "status": "pending", "notes": ""},
            {"id": "T5", "title": "Audit Schedule Against Regulatory Rules", "owner_agent": "COMPLIANCE_AUDITOR", "depends_on": ["T4"], "status": "pending", "notes": ""},
            {"id": "T6", "title": "Operator HITL Switching Authorization", "owner_agent": "HUMAN_OPERATOR", "depends_on": ["T5"], "status": "pending", "notes": ""},
            {"id": "T7", "title": "Execute Breakers & Generate Switching Order PDF", "owner_agent": "FIELD_DISPATCH", "depends_on": ["T6"], "status": "pending", "notes": ""},
        ]
        plan_text, src = llm.generate_text(
            system_prompt=(
                "You are the Duty Incident Commander on an electric microgrid console. "
                "Write a terse 1-2 line operational dispatch log entry in plain text (no markdown, no bolding, no filler). "
                "State the target horizon, Block C policy, and initial tasks assigned."
            ),
            user_prompt=f"Incident: {state.get('user_input')}. Horizon: {horizon}h. Protect Block C: {protect_c}.",
            fallback_text=f"Initialized {horizon}h stabilization sequence (T1-T7). Block C protection={'ON' if protect_c else 'OFF'}. Assigned SCADA inspection and PV forecast to Grid Engineering.",
        )
        messages.append(_msg("COMMANDER", "GRID_ENGINEER", "PLAN", plan_text, model_source=src))
        return {
            "phase": "ENGINEERING",
            "task_dag": dag,
            "agent_messages": messages,
        }

    # Dynamic Re-planning path (triggered by Compliance VETO, Solver Infeasibility, or HITL MODIFY/REJECT)
    dag = [dict(n) for n in (state.get("task_dag") or [])]
    reasons: list[str] = []

    if audit.get("status") == "VETOED":
        violations = audit.get("violations", [])
        reasons.extend(violations)
        # Adapt constraints directly from compliance violations
        v_joined = " ".join(violations).lower()
        if "thermal" in v_joined or "t2" in v_joined or "sop-02" in v_joined:
            apply_derating = True
        if "block c" in v_joined or "deficit" in v_joined or "infeasible" in v_joined or "v2g" in v_joined:
            allow_v2g = True
        if "diesel" in v_joined or "sop-03" in v_joined:
            enforce_dg_cap = True
        if "infeasible" in v_joined and allow_v2g:
            emerg_bess = True

    if hitl_decision in ("MODIFY", "REJECT"):
        reasons.append(f"Operator HITL feedback ({hitl_decision}): {hitl_feedback}")
        if "protect_residential_block_c" in hitl_constraints:
            protect_c = bool(hitl_constraints["protect_residential_block_c"])
        if "allow_v2g" in hitl_constraints:
            allow_v2g = bool(hitl_constraints["allow_v2g"])
        if "diesel_variance_approved" in hitl_constraints:
            dg_var = bool(hitl_constraints["diesel_variance_approved"])
        if "emergency_bess_floor" in hitl_constraints:
            emerg_bess = bool(hitl_constraints["emergency_bess_floor"])
        fb_l = hitl_feedback.lower()
        if "protect block c" in fb_l or "keep block c" in fb_l:
            protect_c = True
        if "shed block c" in fb_l or "cut block c" in fb_l:
            protect_c = False
        if "v2g" in fb_l and "no v2g" not in fb_l and "disable v2g" not in fb_l:
            allow_v2g = True
        if "no v2g" in fb_l or "disable v2g" in fb_l:
            allow_v2g = False
        if "variance" in fb_l:
            dg_var = True
        apply_derating = True

    # Mark prior audit/dispatch nodes as replanned and insert dynamic adaptation tasks
    for node in dag:
        if node["id"] in ("T5", "T6", "T7") and node["status"] != "done":
            node["status"] = "replanned"

    adapt_id = f"T4-R{iteration}"
    audit_id = f"T5-R{iteration}"
    dag.append(
        {
            "id": adapt_id,
            "title": f"Re-solve Dispatch (Derating={apply_derating}, V2G={allow_v2g})",
            "owner_agent": "GRID_ENGINEER",
            "depends_on": ["T4"],
            "status": "in_progress",
            "notes": "; ".join(reasons[:2]),
        }
    )
    dag.append(
        {
            "id": audit_id,
            "title": f"Re-Audit Adapted Schedule (Pass {iteration + 1})",
            "owner_agent": "COMPLIANCE_AUDITOR",
            "depends_on": [adapt_id],
            "status": "pending",
            "notes": "",
        }
    )
    for node in dag:
        if node["id"] == "T6":
            node["depends_on"] = [audit_id]
            node["status"] = "pending"
        if node["id"] == "T7":
            node["status"] = "pending"

    adapt_msg, src = llm.generate_text(
        system_prompt=(
            "You are the Duty Incident Commander revising a microgrid switching plan. "
            "Write a terse 1-2 line plain-text engineering change log (no markdown, no bullet lists, no pleasantries). "
            "State the trigger reason and updated solver flags."
        ),
        user_prompt=f"Iteration {iteration}. Reasons: {reasons}. New settings: apply_thermal_derating={apply_derating}, allow_v2g={allow_v2g}, protect_block_c={protect_c}, diesel_variance={dg_var}.",
        fallback_text=(
            f"Cycle {iteration + 1} replan triggered: {'; '.join(reasons[:2])}. "
            f"Updated constraints: thermal_derating={apply_derating}, v2g={allow_v2g}, protect_block_c={protect_c}."
        ),
    )
    messages.append(_msg("COMMANDER", "GRID_ENGINEER", "PLAN", adapt_msg, model_source=src))

    return {
        "phase": "REPLANNING",
        "task_dag": dag,
        "apply_thermal_derating": apply_derating,
        "allow_v2g": allow_v2g,
        "protect_residential_block_c": protect_c,
        "enforce_diesel_runtime_cap": enforce_dg_cap,
        "diesel_variance_approved": dg_var,
        "emergency_bess_floor": emerg_bess,
        "hitl_decision": "PENDING",
        "agent_messages": messages,
    }


# ---------------------------------------------------------------------------
# Node 3: Grid Telemetry & Optimization Engineer (Tool-Heavy Agent)
# ---------------------------------------------------------------------------
def grid_engineer_node(state: VoltGuardState) -> dict[str, Any]:
    llm = _get_llm(state)
    kb = get_knowledge_base()
    dag = [dict(n) for n in (state.get("task_dag") or [])]
    messages = list(state.get("agent_messages") or [])
    traces = list(state.get("tool_traces") or [])
    citations = list(state.get("rag_citations") or [])
    horizon = int(state.get("horizon_hours", 6))
    start_hour = int(state.get("start_hour", 14))
    iteration = int(state.get("iteration_count", 0))

    # Dynamic LLM tool-selection step via bind_tools when running against live LLM
    if not llm.offline and iteration == 0:
        tool_loop = llm.run_tool_calling_loop(
            system_prompt=(
                "You are the VoltGuard Grid Engineer. Select and invoke the SCADA telemetry and "
                "weather forecast tools needed to assess the microgrid before running dispatch optimization."
            ),
            user_prompt=(
                f"Objective: {state.get('user_input')}. Horizon: {horizon}h. "
                f"Simulate weather failure: {bool(state.get('simulate_weather_failure', False))}."
            ),
            tools=[query_scada_telemetry_tool, weather_solar_forecast_tool, power_dispatch_optimizer_tool],
            max_rounds=2,
        )
        for tc in tool_loop.get("calls", []):
            traces.append(
                _trace(
                    "GRID_ENGINEER",
                    f"llm_tool::{tc['tool_name']}",
                    "OK",
                    tc.get("args", {}),
                    "LLM selected and executed tool via bind_tools().",
                )
            )

    # Tool 1: Live SCADA Query
    scada = inspect_scada_state()
    diag = scada["diagnostics"]
    traces.append(
        _trace(
            "GRID_ENGINEER",
            "query_scada_telemetry",
            "OK",
            {},
            (
                f"Temp={scada['telemetry'].get('ambient_temp_c')}C, "
                f"GridTie={scada['telemetry'].get('grid_tie_status')}, "
                f"Faults={diag['faulted_assets']}, SensorConflict={diag['sensor_conflict']}"
            ),
        )
    )
    for n in dag:
        if n["id"] == "T1":
            n["status"] = "done"
            n["notes"] = f"Faults={diag['faulted_assets'] or 'None'}; Conflict={diag['sensor_conflict']}"

    if diag["sensor_conflict"]:
        sop5_hits = kb.search("conflicting sensor readings bus meter smart meter higher conservative", top_k=2)
        for h in sop5_hits:
            if h["citation"] not in [c["citation"] for c in citations]:
                citations.append(h)

    # Tool 2: Weather & Solar Forecast (with injectable failure -> SOP-05 fallback)
    base_temp = float(scada["telemetry"].get("ambient_temp_c", 41.0))
    cloud_pct = float(scada["telemetry"].get("cloud_cover_pct", 20.0))
    sim_fail = bool(state.get("simulate_weather_failure", False))
    wx = fetch_weather_solar_forecast(
        horizon_hours=horizon,
        base_temp_c=base_temp,
        cloud_cover_pct=cloud_pct,
        simulate_api_failure=sim_fail,
        start_hour=start_hour,
    )
    if wx["status"] == "ERROR":
        traces.append(
            _trace(
                "GRID_ENGINEER",
                "weather_solar_forecast",
                "ERROR",
                {"horizon_hours": horizon, "simulate_api_failure": True},
                wx["message"],
            )
        )
        # Retrieve SOP-05 §1.2 and execute fallback tool
        fb_hits = kb.search("weather solar irradiance API fails conservative P10 35% derate", top_k=2)
        for h in fb_hits:
            if h["citation"] not in [c["citation"] for c in citations]:
                citations.append(h)
        wx = compute_conservative_pv_fallback(horizon_hours=horizon, base_temp_c=base_temp, start_hour=start_hour)
        traces.append(
            _trace(
                "GRID_ENGINEER",
                "compute_conservative_pv_fallback",
                "FALLBACK",
                {"horizon_hours": horizon, "derate_pct": 35},
                f"Applied SOP-05 Sec.1.2 conservative P10 PV baseline ({wx['hourly'][0]['pv_forecast_kw']} kW at slot 0).",
            )
        )
        for n in dag:
            if n["id"] == "T2":
                n["status"] = "done"
                n["notes"] = "DEGRADED_FORECAST (-35% PV fallback)"
    else:
        traces.append(
            _trace(
                "GRID_ENGINEER",
                "weather_solar_forecast",
                "OK",
                {"horizon_hours": horizon, "base_temp_c": base_temp},
                f"PV slot0={wx['hourly'][0]['pv_forecast_kw']} kW, PeakTemp={max(h['ambient_temp_c'] for h in wx['hourly'])}C",
            )
        )
        for n in dag:
            if n["id"] == "T2":
                n["status"] = "done"
                n["notes"] = f"High confidence ({wx['hourly'][0]['pv_forecast_kw']} kW PV)"

    pv_series = [h["pv_forecast_kw"] for h in wx["hourly"]]
    temp_series = [h["ambient_temp_c"] for h in wx["hourly"]]

    # Tool 3: Python LP Power-Dispatch Optimizer
    apply_derating = bool(state.get("apply_thermal_derating", False))
    allow_v2g = bool(state.get("allow_v2g", False))
    protect_c = bool(state.get("protect_residential_block_c", True))
    enforce_dg_cap = bool(state.get("enforce_diesel_runtime_cap", True))
    dg_var = bool(state.get("diesel_variance_approved", False))
    emerg_bess = bool(state.get("emergency_bess_floor", False))

    plan = solve_power_dispatch(
        scada_snapshot=scada,
        pv_hourly_kw=pv_series,
        ambient_temps_c=temp_series,
        horizon_hours=horizon,
        apply_thermal_derating=apply_derating,
        allow_v2g=allow_v2g,
        protect_residential_block_c=protect_c,
        enforce_diesel_runtime_cap=enforce_dg_cap,
        diesel_variance_approved=dg_var,
        emergency_bess_floor=emerg_bess,
        start_hour=start_hour,
    )

    traces.append(
        _trace(
            "GRID_ENGINEER",
            "power_dispatch_optimizer",
            "OK" if plan.get("feasible") else "ERROR",
            {
                "apply_thermal_derating": apply_derating,
                "allow_v2g": allow_v2g,
                "protect_block_c": protect_c,
            },
            (
                f"OPTIMAL: Served={plan['summary']['slot0_served_kw']}kW, "
                f"T2Peak={plan['summary']['t2_peak_kw']}/{plan['summary']['t2_derated_limit_kw']}kW, "
                f"V2G={plan['summary']['v2g_kwh_total']}kWh"
                if plan.get("feasible")
                else plan.get("message", "Infeasible")
            ),
        )
    )

    for n in dag:
        if n["id"] == "T4" or n["id"].startswith("T4-R"):
            if n["status"] in ("pending", "in_progress"):
                n["status"] = "done"
                n["notes"] = "Optimal LP solved" if plan.get("feasible") else "Infeasible under strict floors"
        if n["id"] in ("T3", "T5") or n["id"].startswith("T5-R"):
            if n["status"] == "pending":
                n["status"] = "in_progress"

    summary = plan.get("summary", {})
    eng_fallback = (
        f"Pass {iteration + 1} dispatch solved: serving {summary.get('slot0_served_kw', 0)}/{summary.get('total_base_demand_kw', 0)} kW at H+0. "
        f"T2 peak {summary.get('t2_peak_kw', 0)} kW (cap {summary.get('t2_derated_limit_kw', 0)} kW), "
        f"DG-1 {summary.get('diesel_fuel_used_liters', 0)} L, EV-V2G {summary.get('v2g_kwh_total', 0)} kWh."
        if plan.get("feasible")
        else f"LP solver returned INFEASIBLE under active floors: {plan.get('message')}"
    )
    eng_msg, src = llm.generate_text(
        system_prompt=(
            "You are a Grid Operations Engineer writing a concise control-room dispatch log. "
            "Write 2 complete plain-text sentences (no markdown, no bare comma-separated numbers). "
            "Sentence 1: state H+0 load served vs base demand and Transformer T2 H+0 load vs thermal cap. "
            "Sentence 2: state diesel fuel used (L) and EV V2G / battery energy totals (kWh)."
        ),
        user_prompt=(
            f"Weather status: {wx['status']}. Sensor conflict: {diag['sensor_conflict']}. "
            f"Feasible: {plan.get('feasible')}. H+0 served: {summary.get('slot0_served_kw')}/{summary.get('total_base_demand_kw')} kW. "
            f"T2 H+0: {summary.get('slot0_t2_kw')} kW (cap {summary.get('slot0_t2_limit_kw')} kW). "
            f"Diesel used: {summary.get('diesel_fuel_used_liters')} L. V2G total: {summary.get('v2g_kwh_total')} kWh. "
            f"End SoC BESS-1/2: {summary.get('bess1_end_soc_pct')}% / {summary.get('bess2_end_soc_pct')}%."
        ),
        fallback_text=eng_fallback,
    )
    messages.append(
        _msg(
            "GRID_ENGINEER",
            "COMPLIANCE_AUDITOR",
            "PROPOSAL",
            eng_msg,
            citations=[h["citation"] for h in citations if h["doc_id"] == "SOP-05"],
            model_source=src,
        )
    )

    return {
        "phase": "COMPLIANCE_AUDIT",
        "scada_snapshot": scada,
        "weather_forecast": wx,
        "dispatch_plan": plan,
        "task_dag": dag,
        "agent_messages": messages,
        "tool_traces": traces,
        "rag_citations": citations,
    }


# ---------------------------------------------------------------------------
# Node 4: Compliance & Risk Auditor (RAG Verification & Veto Agent)
# ---------------------------------------------------------------------------
def compliance_auditor_node(state: VoltGuardState) -> dict[str, Any]:
    llm = _get_llm(state)
    kb = get_knowledge_base()
    dag = [dict(n) for n in (state.get("task_dag") or [])]
    messages = list(state.get("agent_messages") or [])
    traces = list(state.get("tool_traces") or [])
    citations = list(state.get("rag_citations") or [])
    existing_cit_ids = {c["chunk_id"] for c in citations}

    scada = state.get("scada_snapshot") or {}
    wx = state.get("weather_forecast") or {}
    plan = state.get("dispatch_plan") or {}
    iteration = int(state.get("iteration_count", 0))

    # Multi-query RAG retrieval grounded in current conditions (LLM bind_tools + mandatory safety checks)
    temp = float(scada.get("telemetry", {}).get("ambient_temp_c", 41.0))

    @tool("search_sop_knowledge_base")
    def search_sop_knowledge_base(query: str) -> list[dict[str, Any]]:
        """Search municipal & IEEE SOP manuals for microgrid safety, thermal, and SLA limits."""
        return kb.search(query, top_k=3)

    if not llm.offline:
        rag_loop = llm.run_tool_calling_loop(
            system_prompt=(
                "You are the Compliance Auditor. Formulate targeted SOP queries using search_sop_knowledge_base "
                "to verify thermal derating, Tier-1 load protection, and diesel/V2G rules for the proposed schedule."
            ),
            user_prompt=f"Ambient temp: {temp}C. Plan summary: {plan.get('summary')}.",
            tools=[search_sop_knowledge_base],
            max_rounds=2,
        )
        for tc in rag_loop.get("calls", []):
            hits = tc.get("result") or []
            if isinstance(hits, list):
                for h in hits:
                    if isinstance(h, dict) and h.get("chunk_id") and h["chunk_id"] not in existing_cit_ids:
                        citations.append(h)
                        existing_cit_ids.add(h["chunk_id"])

    queries = [
        f"transformer T2 thermal derating {temp}C inverter derating BESS",
        "Tier 1 critical load clinic cold storage Residential Block C heatwave 38C",
        "diesel generator DG-1 runtime cap 3 hours noise curfew V2G approval",
    ]
    for q in queries:
        hits = kb.search(q, top_k=3)
        traces.append(
            _trace(
                "COMPLIANCE_AUDITOR",
                "rag_kb_search",
                "OK",
                {"query": q},
                f"Retrieved {len(hits)} SOP clauses: {', '.join(h['citation'] for h in hits)}",
            )
        )
        for h in hits:
            if h["chunk_id"] not in existing_cit_ids:
                citations.append(h)
                existing_cit_ids.add(h["chunk_id"])

    # Deterministic quantitative compliance verification against retrieved SOPs
    violations: list[str] = []
    warnings: list[str] = []
    used_cits: list[str] = ["[SOP-01 §2.1]", "[SOP-02 §2.1]"]

    if not plan.get("feasible", False):
        violations.append(
            "Infeasible dispatch schedule under current constraints; must enable EV V2G [SOP-04 §2.3] or emergency BESS floor [SOP-02 §3.0]."
        )
        used_cits.extend(["[SOP-04 §2.3]", "[SOP-02 §3.0]"])
    else:
        summary = plan["summary"]
        # 1. Check T2 thermal derating per hourly slot (SOP-02 §2.1)
        is_islanded = scada.get("telemetry", {}).get("grid_tie_status") == "ISLANDED"
        for slot in plan.get("hourly_schedule", []):
            s_temp = float(slot.get("ambient_temp_c", temp))
            expected_t2_cap = (
                0.0
                if is_islanded
                else (468.0 if s_temp >= 45.0 else (520.0 if s_temp >= 40.0 else (559.0 if s_temp >= 36.0 else (598.0 if s_temp >= 31.0 else 650.0))))
            )
            if slot["t2_kw"] > expected_t2_cap + 0.5:
                violations.append(
                    f"Transformer T2 thermal violation [SOP-02 §2.1]: slot H+{slot['slot']} load {slot['t2_kw']} kW exceeds "
                    f"{s_temp}°C derated continuous limit of {expected_t2_cap} kW."
                )
                break

        # 2. Check Tier 1 life safety SLA (SOP-01 §2.1)
        if summary["tier1_unserved_kwh"] > 0.1:
            violations.append(
                f"Tier-1 Life-Safety SLA breach [SOP-01 §2.1]: {summary['tier1_unserved_kwh']} kWh unserved at Clinic/Cold Vault."
            )

        # 3. Check Residential Block C heatwave rule (SOP-01 §2.3.1)
        if temp >= 38.0 and state.get("protect_residential_block_c", True):
            for slot in plan.get("hourly_schedule", []):
                c1_kw = slot["feeder_allocations_kw"].get("FEEDER-C1", 0.0)
                if c1_kw < 94.0:
                    violations.append(
                        f"Heatwave Protection breach [SOP-01 §2.3.1]: FEEDER-C1 dropped to {c1_kw} kW (<95 kW eco-floor) at {temp}°C."
                    )
                    used_cits.append("[SOP-01 §2.3.1]")
                    break

        # 4. Check Diesel remaining reserve (SOP-03 §1.1)
        if summary["diesel_fuel_remaining_liters"] < 119.5:
            violations.append(
                f"Diesel reserve violation [SOP-03 §1.1]: remaining fuel {summary['diesel_fuel_remaining_liters']}L below 120L (20%) reserve."
            )
            used_cits.append("[SOP-03 §1.1]")

        # 5. Soft HITL conditions (V2G authorization SOP-04 §2.2 & degraded weather SOP-05 §1.3)
        if summary.get("v2g_kwh_total", 0.0) > 0:
            warnings.append("EV Fleet V2G discharge active [SOP-04 §2.2] — requires Operator HITL approval.")
            used_cits.append("[SOP-04 §2.2]")
        if wx.get("status") == "DEGRADED_FORECAST":
            warnings.append("Operating under DEGRADED_FORECAST (-35% PV P10 fallback) [SOP-05 §1.3].")
            used_cits.append("[SOP-05 §1.3]")
        if scada.get("diagnostics", {}).get("sensor_conflict"):
            warnings.append("SCADA sensor discrepancy >10% resolved conservatively using higher meter [SOP-05 §2.1].")
            used_cits.append("[SOP-05 §2.1]")

    is_vetoed = len(violations) > 0
    max_iters = int(state.get("max_iterations", 4))
    next_iter = iteration + 1

    # Update DAG statuses
    for n in dag:
        if n["id"] == "T3":
            n["status"] = "done"
            n["notes"] = f"{len(citations)} SOP clauses indexed"
        if n["id"] == "T5" or n["id"].startswith("T5-R"):
            if n["status"] in ("pending", "in_progress"):
                n["status"] = "vetoed" if is_vetoed else "done"
                n["notes"] = violations[0][:65] if is_vetoed else "All SOP checks passed"
        if not is_vetoed and n["id"] == "T6":
            n["status"] = "waiting_hitl"

    audit_status = "VETOED" if is_vetoed else "APPROVED"
    audit_obj = {
        "status": audit_status,
        "violations": violations,
        "warnings": warnings,
        "citations_used": sorted(set(used_cits)),
        "summary": (
            f"VETOED ({len(violations)} violation(s)): {'; '.join(violations)}"
            if is_vetoed
            else f"APPROVED with {len(warnings)} operator advisory flag(s)."
        ),
    }

    fallback_audit_text = (
        f"VETO (Pass {next_iter}): {'; '.join(violations)}. Escalated to Commander for constraint adaptation."
        if is_vetoed
        else f"APPROVED (Pass {next_iter}): Schedule satisfies {', '.join(sorted(set(used_cits)))}. Routed to Duty Operator authorization."
    )
    audit_prompt = (
        f"Verdict: VETOED. Violations (cite ONLY these): {violations}. "
        "State VETOED, explain the exact violation(s) with [SOP-XX §Y.Z] citations, and note it is returned to Commander for replanning."
        if is_vetoed
        else (
            f"Verdict: APPROVED. All per-slot thermal limits (H+0 T2={plan.get('summary', {}).get('slot0_t2_kw')} <= {plan.get('summary', {}).get('slot0_t2_limit_kw')} kW) "
            f"and Tier-1 SLAs (0.0 kWh unserved) passed. Citations verified: {sorted(set(used_cits))}. "
            f"Operator HITL advisories: {warnings}. State APPROVED concisely in 2 plain-text sentences without claiming any violation."
        )
    )
    audit_text, src = llm.generate_text(
        system_prompt=(
            "You are a Grid Protection & Regulatory Compliance Auditor writing a terse plain-text log entry. "
            "Follow the Verdict given in the prompt strictly; include exact [SOP-XX §Y.Z] citations. No markdown."
        ),
        user_prompt=audit_prompt,
        fallback_text=fallback_audit_text,
    )
    messages.append(
        _msg(
            "COMPLIANCE_AUDITOR",
            "COMMANDER" if is_vetoed else "HUMAN_OPERATOR",
            "VETO" if is_vetoed else "APPROVAL",
            audit_text,
            citations=sorted(set(used_cits)),
            model_source=src,
        )
    )

    next_phase = "REPLANNING" if (is_vetoed and next_iter < max_iters) else "HITL_GATE"
    return {
        "phase": next_phase,
        "compliance_audit": audit_obj,
        "iteration_count": next_iter,
        "task_dag": dag,
        "agent_messages": messages,
        "rag_citations": citations,
        "tool_traces": traces,
    }


# ---------------------------------------------------------------------------
# Node 5: Human-in-the-Loop Authorization Gate (LangGraph interrupt)
# ---------------------------------------------------------------------------
def hitl_gate_node(state: VoltGuardState) -> dict[str, Any]:
    messages = list(state.get("agent_messages") or [])
    dag = [dict(n) for n in (state.get("task_dag") or [])]

    # Suspend execution and surface full decision package to the operator
    human_payload = interrupt(
        {
            "incident_id": state.get("incident_id"),
            "dispatch_summary": (state.get("dispatch_plan") or {}).get("summary", {}),
            "feeder_commands": (state.get("dispatch_plan") or {}).get("feeder_commands", {}),
            "compliance_audit": state.get("compliance_audit", {}),
            "message": "Operator authorization required before executing physical breaker switching order.",
        }
    )

    decision = str(human_payload.get("decision", "APPROVE")).upper()
    feedback = str(human_payload.get("feedback", "")).strip()
    constraints = dict(human_payload.get("constraints") or {})

    messages.append(
        _msg(
            "HUMAN_OPERATOR",
            "FIELD_DISPATCH" if decision == "APPROVE" else "COMMANDER",
            "HITL",
            f"Operator decision: {decision}. {feedback or 'Authorized switching order execution.'}",
        )
    )

    for n in dag:
        if n["id"] == "T6":
            n["status"] = "done" if decision == "APPROVE" else "replanned"
            n["notes"] = f"{decision}: {feedback[:50]}" if feedback else decision

    return {
        "hitl_decision": decision,
        "hitl_feedback": feedback,
        "hitl_constraints": constraints,
        "phase": "DISPATCHING" if decision == "APPROVE" else "REPLANNING",
        "task_dag": dag,
        "agent_messages": messages,
    }


# ---------------------------------------------------------------------------
# Node 6: Field Dispatch & Comms Agent (Execution + PDF Generation)
# ---------------------------------------------------------------------------
def field_dispatch_node(state: VoltGuardState) -> dict[str, Any]:
    llm = _get_llm(state)
    dag = [dict(n) for n in (state.get("task_dag") or [])]
    messages = list(state.get("agent_messages") or [])
    traces = list(state.get("tool_traces") or [])
    plan = state.get("dispatch_plan") or {}
    incident_id = state.get("incident_id", "INC-001")

    feeder_cmds = plan.get("feeder_commands", {})
    asset_cmds = plan.get("asset_commands", {})

    # Tool 4: Execute approved switching order in SQLite SCADA DB
    exec_res = execute_approved_switching_order(
        incident_id=incident_id,
        feeder_allocations=feeder_cmds,
        asset_dispatches=asset_cmds,
    )
    traces.append(
        _trace(
            "FIELD_DISPATCH",
            "execute_switching_order",
            "OK",
            {"incident_id": incident_id, "feeders": len(feeder_cmds)},
            f"Committed {len(exec_res['applied_feeders'])} feeder breakers & {len(exec_res['applied_assets'])} assets to SCADA DB.",
        )
    )

    # Draft facility & community advisories
    advisory_fallback = (
        f"Oakridge Clinic (FEEDER-A1/A2): Full Tier-1 protection maintained (245 kW continuous).\n"
        f"Residential Block C (FEEDER-C1): Eco-cooling setpoint active at {feeder_cmds.get('FEEDER-C1', {}).get('allocated_kw', 95)} kW per SOP-01 Sec.2.3.1.\n"
        f"Depot & Commercial (FEEDER-D1/D2): Curtailed / V2G standby per approved switching order."
    )
    advisories, src = llm.generate_text(
        system_prompt=(
            "You are a Utility Field Dispatch Coordinator issuing official facility notices. "
            "Write 3 terse, factual plain-text lines (one per affected feeder group) with exact kW allocations. "
            "No markdown bolding, no emojis, no greeting."
        ),
        user_prompt=f"Approved feeder commands: {feeder_cmds}. Warnings: {(state.get('compliance_audit') or {}).get('warnings', [])}",
        fallback_text=advisory_fallback,
    )

    # Tool 5: Generate downloadable Switching Order PDF & Markdown
    docs = generate_switching_order_documents(
        incident_id=incident_id,
        objective=state.get("user_input", ""),
        dispatch_plan=plan,
        compliance_audit=state.get("compliance_audit") or {},
        citations=state.get("rag_citations") or [],
        operator_decision=f"{state.get('hitl_decision', 'APPROVE')} ({state.get('hitl_feedback', 'Verified')})",
        advisories=advisories,
    )
    traces.append(
        _trace(
            "FIELD_DISPATCH",
            "generate_switching_order_pdf",
            "OK",
            {"incident_id": incident_id},
            f"Generated {docs['pdf_filename']} and {docs['markdown_filename']}",
        )
    )

    for n in dag:
        if n["id"] == "T7":
            n["status"] = "done"
            n["notes"] = f"PDF: {docs['pdf_filename']}"

    messages.append(
        _msg(
            "FIELD_DISPATCH",
            "ALL_AGENTS",
            "DISPATCH",
            f"Switching Order committed to SCADA DB and exported as {docs['pdf_filename']}.\n{advisories}",
            model_source=src,
        )
    )

    return {
        "phase": "COMPLETED",
        "scada_snapshot": inspect_scada_state(),
        "execution_result": {
            "status": exec_res["status"],
            "timestamp": exec_res["timestamp"],
            "applied_feeders": exec_res["applied_feeders"],
            "applied_assets": exec_res["applied_assets"],
        },
        "advisories": advisories,
        "generated_docs": docs,
        "task_dag": dag,
        "agent_messages": messages,
        "tool_traces": traces,
    }


# ---------------------------------------------------------------------------
# Routing Edges
# ---------------------------------------------------------------------------
def route_after_intake(state: VoltGuardState) -> Literal["commander_planner", "__end__"]:
    return "__end__" if state.get("needs_clarification") else "commander_planner"


def route_after_audit(state: VoltGuardState) -> Literal["commander_planner", "hitl_gate"]:
    audit = state.get("compliance_audit") or {}
    iteration = int(state.get("iteration_count", 0))
    max_iters = int(state.get("max_iterations", 4))
    if audit.get("status") == "VETOED" and iteration < max_iters:
        return "commander_planner"
    return "hitl_gate"


def route_after_hitl(state: VoltGuardState) -> Literal["field_dispatch", "commander_planner"]:
    return "field_dispatch" if state.get("hitl_decision") == "APPROVE" else "commander_planner"


def build_voltguard_graph(checkpointer: MemorySaver | None = None):
    builder = StateGraph(VoltGuardState)
    builder.add_node("intake_analyzer", intake_analyzer_node)
    builder.add_node("commander_planner", commander_planner_node)
    builder.add_node("grid_engineer", grid_engineer_node)
    builder.add_node("compliance_auditor", compliance_auditor_node)
    builder.add_node("hitl_gate", hitl_gate_node)
    builder.add_node("field_dispatch", field_dispatch_node)

    builder.add_edge(START, "intake_analyzer")
    builder.add_conditional_edges("intake_analyzer", route_after_intake, {"commander_planner": "commander_planner", "__end__": END})
    builder.add_edge("commander_planner", "grid_engineer")
    builder.add_edge("grid_engineer", "compliance_auditor")
    builder.add_conditional_edges("compliance_auditor", route_after_audit, {"commander_planner": "commander_planner", "hitl_gate": "hitl_gate"})
    builder.add_conditional_edges("hitl_gate", route_after_hitl, {"field_dispatch": "field_dispatch", "commander_planner": "commander_planner"})
    builder.add_edge("field_dispatch", END)

    return builder.compile(checkpointer=checkpointer or MemorySaver())


__all__ = ["build_voltguard_graph", "Command"]
