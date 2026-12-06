"""Shared LangGraph state definitions for VoltGuard multi-agent orchestration."""

from typing import Any, TypedDict


class TaskNode(TypedDict, total=False):
    id: str
    title: str
    owner_agent: str
    depends_on: list[str]
    status: str  # pending | in_progress | done | vetoed | replanned | waiting_hitl
    notes: str


class AgentMessage(TypedDict, total=False):
    id: str
    timestamp: str
    from_agent: str
    to_agent: str
    msg_type: str  # INTAKE | PLAN | TOOL_RESULT | PROPOSAL | VETO | APPROVAL | HITL | DISPATCH
    content: str
    citations: list[str]
    model_source: str


class ToolTrace(TypedDict, total=False):
    id: str
    timestamp: str
    agent: str
    tool_name: str
    status: str  # OK | ERROR | FALLBACK
    inputs: dict[str, Any]
    summary: str


class VoltGuardState(TypedDict, total=False):
    incident_id: str
    user_input: str
    clarifications: dict[str, Any]
    clarifying_questions: list[dict[str, Any]]
    needs_clarification: bool

    # Planning & DAG
    phase: str
    iteration_count: int
    max_iterations: int
    task_dag: list[TaskNode]

    # Solver & Policy Controls (adapted dynamically across iterations)
    apply_thermal_derating: bool
    allow_v2g: bool
    protect_residential_block_c: bool
    enforce_diesel_runtime_cap: bool
    diesel_variance_approved: bool
    emergency_bess_floor: bool
    horizon_hours: int
    start_hour: int

    # Chaos / Failure Injection flags
    simulate_weather_failure: bool
    force_initial_unconstrained_pass: bool

    # Domain Artifacts
    scada_snapshot: dict[str, Any]
    weather_forecast: dict[str, Any]
    dispatch_plan: dict[str, Any]
    compliance_audit: dict[str, Any]
    rag_citations: list[dict[str, Any]]

    # Observability Traces
    agent_messages: list[AgentMessage]
    tool_traces: list[ToolTrace]

    # Human-in-the-Loop
    hitl_decision: str  # PENDING | APPROVE | MODIFY | REJECT
    hitl_feedback: str
    hitl_constraints: dict[str, Any]

    # Execution Outputs
    execution_result: dict[str, Any]
    advisories: str
    generated_docs: dict[str, str]
    llm_mode: str
