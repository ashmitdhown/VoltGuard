"""SCADA query & switching-order execution tools backed by SQLite."""

from typing import Any
from langchain_core.tools import tool

from app.db.scada_db import get_full_scada_snapshot, apply_switching_order


def inspect_scada_state() -> dict[str, Any]:
    """Read live SCADA state and compute sensor discrepancy / asset fault flags."""
    snap = get_full_scada_snapshot()
    tel = snap.get("telemetry", {})
    bus_kw = float(tel.get("bus_meter_kw", 0.0))
    smart_kw = float(tel.get("smart_meter_sum_kw", 0.0))
    discrepancy_pct = 0.0
    sensor_conflict = False
    if max(bus_kw, smart_kw) > 0:
        discrepancy_pct = abs(bus_kw - smart_kw) / max(bus_kw, smart_kw) * 100.0
        sensor_conflict = discrepancy_pct > 10.0

    faulted_assets = [a["asset_id"] for a in snap["assets"] if a["status"] == "FAULT"]
    derated_assets = [a["asset_id"] for a in snap["assets"] if a["status"] == "DERATED"]

    return {
        **snap,
        "diagnostics": {
            "sensor_conflict": sensor_conflict,
            "discrepancy_pct": round(discrepancy_pct, 2),
            "authoritative_bus_load_kw": max(bus_kw, smart_kw) if sensor_conflict else bus_kw,
            "faulted_assets": faulted_assets,
            "derated_assets": derated_assets,
        },
    }


@tool("query_scada_telemetry")
def query_scada_telemetry_tool() -> dict[str, Any]:
    """Query live SCADA database for feeder loads, breaker states, asset SoC/fuel, and fault diagnostics."""
    return inspect_scada_state()


def execute_approved_switching_order(
    incident_id: str,
    feeder_allocations: dict[str, dict[str, Any]],
    asset_dispatches: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Commit human-approved switching order into SCADA SQLite database."""
    return apply_switching_order(
        incident_id=incident_id,
        feeder_commands=feeder_allocations,
        asset_commands=asset_dispatches,
        actor="FIELD_DISPATCH_AGENT",
    )
