"""Session manager and streaming runner for VoltGuard LangGraph incidents."""

import asyncio
import json
import uuid
from typing import Any, AsyncGenerator, cast

from langgraph.checkpoint.memory import MemorySaver
from langgraph.types import Command

from app.agents.graph import build_voltguard_graph
from app.agents.state import VoltGuardState
from app.db.scada_db import get_full_scada_snapshot, inject_scada_scenario


class IncidentSessionManager:
    """Tracks active incidents, LangGraph checkpointer threads, and SSE subscribers."""

    def __init__(self):
        self.checkpointer = MemorySaver()
        self.graph = build_voltguard_graph(checkpointer=self.checkpointer)
        self.sessions: dict[str, dict[str, Any]] = {}
        self.queues: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}

    def _sanitize_for_client(self, state: dict[str, Any]) -> dict[str, Any]:
        """Strip any runtime API credentials before storing or streaming state to clients."""
        clean = dict(state)
        clar = dict(clean.get("clarifications") or {})
        clar.pop("_runtime_api_key", None)
        clar.pop("_runtime_model", None)
        clar.pop("_runtime_base_url", None)
        clean["clarifications"] = clar
        return clean

    def _emit(self, incident_id: str, event_type: str, payload: dict[str, Any]) -> None:
        safe_payload = self._sanitize_for_client(payload) if "state" not in payload else {
            **payload,
            "state": self._sanitize_for_client(payload["state"]),
        }
        for q in self.queues.get(incident_id, []):
            q.put_nowait({"event": event_type, "data": safe_payload})

    def get_state(self, incident_id: str) -> dict[str, Any] | None:
        st = self.sessions.get(incident_id)
        return self._sanitize_for_client(st) if st else None

    async def subscribe(self, incident_id: str) -> AsyncGenerator[str, None]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.queues.setdefault(incident_id, []).append(q)
        try:
            if incident_id in self.sessions:
                yield f"event: snapshot\ndata: {json.dumps(self._sanitize_for_client(self.sessions[incident_id]))}\n\n"
            while True:
                msg = await q.get()
                yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'])}\n\n"
        finally:
            if incident_id in self.queues and q in self.queues[incident_id]:
                self.queues[incident_id].remove(q)

    def _run_graph_stream(self, incident_id: str, input_or_cmd: Any) -> dict[str, Any]:
        config = {"configurable": {"thread_id": incident_id}}
        latest = dict(self.sessions.get(incident_id) or {})

        for chunk in self.graph.stream(input_or_cmd, config=config, stream_mode="updates"):
            for node_name, node_update in chunk.items():
                if node_name == "__interrupt__":
                    latest["phase"] = "HITL_GATE"
                    latest["hitl_pending"] = True
                    self.sessions[incident_id] = latest
                    self._emit(incident_id, "hitl_interrupt", latest)
                    continue
                if isinstance(node_update, dict):
                    latest.update(node_update)
                    latest["last_node"] = node_name
                    self.sessions[incident_id] = latest
                    self._emit(incident_id, "node_update", {"node": node_name, "state": latest})

        # Inspect final graph snapshot to verify interrupt state cleanly
        graph_state = self.graph.get_state(config)
        if graph_state and graph_state.values:
            merged = dict(graph_state.values)
            if graph_state.tasks and any(t.interrupts for t in graph_state.tasks):
                merged["phase"] = "HITL_GATE"
                merged["hitl_pending"] = True
            else:
                merged["hitl_pending"] = False
            self.sessions[incident_id] = merged
            self._emit(incident_id, "snapshot", merged)
            return self._sanitize_for_client(merged)

        self.sessions[incident_id] = latest
        self._emit(incident_id, "snapshot", latest)
        return self._sanitize_for_client(latest)

    def start_incident(
        self,
        user_input: str,
        clarifications: dict[str, Any] | None = None,
        simulate_weather_failure: bool = False,
        force_initial_unconstrained_pass: bool = True,
        scada_preset: str | None = None,
        runtime_api_key: str | None = None,
        runtime_model: str | None = None,
        runtime_base_url: str | None = None,
        force_offline: bool | None = None,
        incident_id: str | None = None,
    ) -> dict[str, Any]:
        iid = incident_id or f"INC-{str(uuid.uuid4())[:6].upper()}"
        if scada_preset:
            inject_scada_scenario(scada_preset, incident_id=iid)

        clar = dict(clarifications or {})
        if runtime_api_key:
            clar["_runtime_api_key"] = runtime_api_key
        if runtime_model:
            clar["_runtime_model"] = runtime_model
        if runtime_base_url:
            clar["_runtime_base_url"] = runtime_base_url
        if force_offline is not None:
            clar["_force_offline"] = force_offline

        initial_state: VoltGuardState = {
            "incident_id": iid,
            "user_input": user_input,
            "clarifications": clar,
            "simulate_weather_failure": simulate_weather_failure,
            "force_initial_unconstrained_pass": force_initial_unconstrained_pass,
            "agent_messages": [],
            "tool_traces": [],
            "rag_citations": [],
            "task_dag": [],
            "scada_snapshot": get_full_scada_snapshot(),
            "start_hour": 14,
            "max_iterations": 4,
        }
        self.sessions[iid] = dict(initial_state)
        return self._run_graph_stream(iid, initial_state)

    def submit_clarifications(
        self,
        incident_id: str,
        answers: dict[str, Any],
    ) -> dict[str, Any]:
        prev = self.sessions.get(incident_id)
        if not prev:
            raise KeyError(f"Unknown incident: {incident_id}")
        merged_clar = dict(prev.get("clarifications") or {})
        merged_clar.update(answers)
        merged_clar["_skip_v2g_question"] = True

        rerun_state = cast(
            VoltGuardState,
            {
                **prev,
                "clarifications": merged_clar,
                "needs_clarification": False,
            },
        )
        return self._run_graph_stream(incident_id, rerun_state)

    def submit_hitl_decision(
        self,
        incident_id: str,
        decision: str,
        feedback: str = "",
        constraints: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if incident_id not in self.sessions:
            raise KeyError(f"Unknown incident: {incident_id}")
        payload = {
            "decision": decision.upper(),
            "feedback": feedback,
            "constraints": constraints or {},
        }
        return self._run_graph_stream(incident_id, Command(resume=payload))

    def inject_mid_run_fault(
        self,
        incident_id: str,
        fault_key: str,
    ) -> dict[str, Any]:
        """Inject a live fault mid-execution and trigger immediate replanning."""
        prev = self.sessions.get(incident_id)
        if not prev:
            raise KeyError(f"Unknown incident: {incident_id}")

        if fault_key == "WEATHER_TIMEOUT":
            config = {"configurable": {"thread_id": incident_id}}
            if prev.get("hitl_pending"):
                self.graph.update_state(config, {"simulate_weather_failure": True})
                return self._run_graph_stream(
                    incident_id,
                    Command(
                        resume={
                            "decision": "MODIFY",
                            "feedback": "Weather API timed out mid-run; re-plan under SOP-05 degraded PV fallback.",
                            "constraints": {},
                        }
                    ),
                )
            prev["simulate_weather_failure"] = True
            return self._sanitize_for_client(prev)

        inject_scada_scenario(fault_key, incident_id=incident_id)
        if prev.get("hitl_pending"):
            return self._run_graph_stream(
                incident_id,
                Command(
                    resume={
                        "decision": "MODIFY",
                        "feedback": f"Live SCADA fault injected ({fault_key}) — re-solve dispatch around failed/degraded asset.",
                        "constraints": {"allow_v2g": True},
                    }
                ),
            )
        # Otherwise start a fresh adaptation pass on the updated SCADA state
        return self.start_incident(
            user_input=prev["user_input"],
            clarifications=prev.get("clarifications"),
            simulate_weather_failure=bool(prev.get("simulate_weather_failure", False)),
            force_initial_unconstrained_pass=False,
            incident_id=incident_id,
        )


_manager: IncidentSessionManager | None = None


def get_session_manager() -> IncidentSessionManager:
    global _manager
    if _manager is None:
        _manager = IncidentSessionManager()
    return _manager
