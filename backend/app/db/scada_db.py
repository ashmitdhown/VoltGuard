"""SQLite SCADA telemetry, asset state, and switching-order database for VoltGuard."""

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config import get_settings


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _get_db_path() -> Path:
    settings = get_settings()
    path = settings.resolve_path(settings.scada_db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def get_conn():
    conn = sqlite3.connect(str(_get_db_path()), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


DEFAULT_FEEDERS = [
    ("FEEDER-A1", "Oakridge Clinic (ICU & Dialysis)", 1, 180.0, 180.0, 180.0, "CLOSED", "Tier 1 Life-Safety: Zero shedding permitted"),
    ("FEEDER-A2", "Vaccine & Biologics Cold Vault", 1, 65.0, 65.0, 65.0, "CLOSED", "Tier 1 Cold-Chain: Max 15m interruption"),
    ("FEEDER-B1", "Municipal Booster Water Pump", 2, 110.0, 75.0, 110.0, "CLOSED", "Tier 2 Essential: Eco-pump 75kW allowed"),
    ("FEEDER-B2", "911 Dispatch & Comms Tower", 2, 45.0, 45.0, 45.0, "CLOSED", "Tier 2 Comms: Continuous protected"),
    ("FEEDER-C1", "Residential Block C (Senior Living)", 3, 160.0, 95.0, 160.0, "CLOSED", "Tier 3 Vulnerable: No blackout >=38C"),
    ("FEEDER-D1", "Municipal EV Rapid-Charge Depot", 4, 140.0, 0.0, 140.0, "CLOSED", "Tier 4 Curtailable + V2G capable (100kW)"),
    ("FEEDER-D2", "Commercial Strip & Streetlights", 4, 120.0, 15.0, 120.0, "CLOSED", "Tier 4 Discretionary: First-to-shed"),
]

DEFAULT_ASSETS = [
    ("T2", "TRANSFORMER", 650.0, 0.0, 100.0, 0.0, 0.0, "ONLINE", 520.0, "Main Tie Transformer T2 (650kW @30C)"),
    ("BESS-1", "BATTERY", 200.0, 400.0, 58.0, 0.0, 0.0, "ONLINE", 0.0, "Main LiFePO4 Bank (400kWh, 15% min SoC)"),
    ("BESS-2", "BATTERY", 150.0, 300.0, 46.0, 0.0, 0.0, "ONLINE", 0.0, "Clinic Aux Bank (300kWh, 15% min SoC)"),
    ("DG-1", "DIESEL", 220.0, 0.0, 100.0, 390.0, 600.0, "STANDBY", 0.0, "Clinic Annex Diesel Gen (Zone-R curfew rules)"),
    ("PV-ARRAY-1", "SOLAR", 180.0, 0.0, 100.0, 0.0, 0.0, "ONLINE", 110.0, "Rooftop & Canopy Solar PV (180kWp)"),
    ("EV-V2G", "V2G", 100.0, 350.0, 64.0, 0.0, 0.0, "STANDBY", 0.0, "12 Transit Buses V2G Export (requires HITL)"),
]


def init_db(reset: bool = False) -> None:
    """Create SCADA tables and seed initial Oakridge Microgrid state."""
    with get_conn() as conn:
        if reset:
            conn.executescript(
                """
                DROP TABLE IF EXISTS feeders;
                DROP TABLE IF EXISTS assets;
                DROP TABLE IF EXISTS telemetry_readings;
                DROP TABLE IF EXISTS audit_log;
                """
            )
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS feeders (
                feeder_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                tier INTEGER NOT NULL,
                base_load_kw REAL NOT NULL,
                eco_load_kw REAL NOT NULL,
                allocated_kw REAL NOT NULL,
                breaker_status TEXT NOT NULL,
                notes TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS assets (
                asset_id TEXT PRIMARY KEY,
                asset_type TEXT NOT NULL,
                nameplate_kw REAL NOT NULL,
                capacity_kwh REAL NOT NULL,
                soc_pct REAL NOT NULL,
                fuel_liters REAL NOT NULL,
                fuel_capacity_liters REAL NOT NULL,
                status TEXT NOT NULL,
                dispatched_kw REAL NOT NULL,
                notes TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS telemetry_readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ambient_temp_c REAL NOT NULL,
                cloud_cover_pct REAL NOT NULL,
                grid_tie_status TEXT NOT NULL,
                water_tank_pct REAL NOT NULL,
                ev_fleet_soc_pct REAL NOT NULL,
                bus_meter_kw REAL NOT NULL,
                smart_meter_sum_kw REAL NOT NULL,
                timestamp TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id TEXT NOT NULL,
                actor TEXT NOT NULL,
                action TEXT NOT NULL,
                details TEXT NOT NULL,
                timestamp TEXT NOT NULL
            );
            """
        )

        existing = conn.execute("SELECT COUNT(*) FROM feeders").fetchone()[0]
        now = _utc_now()
        if existing == 0:
            for row in DEFAULT_FEEDERS:
                conn.execute(
                    """
                    INSERT INTO feeders (
                        feeder_id, name, tier, base_load_kw, eco_load_kw,
                        allocated_kw, breaker_status, notes, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*row, now),
                )
            for row in DEFAULT_ASSETS:
                conn.execute(
                    """
                    INSERT INTO assets (
                        asset_id, asset_type, nameplate_kw, capacity_kwh, soc_pct,
                        fuel_liters, fuel_capacity_liters, status, dispatched_kw, notes, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*row, now),
                )
            conn.execute(
                """
                INSERT INTO telemetry_readings (
                    ambient_temp_c, cloud_cover_pct, grid_tie_status, water_tank_pct,
                    ev_fleet_soc_pct, bus_meter_kw, smart_meter_sum_kw, timestamp
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (41.0, 20.0, "ISLAND_CONSTRAINED", 74.0, 64.0, 820.0, 820.0, now),
            )
            conn.execute(
                """
                INSERT INTO audit_log (incident_id, actor, action, details, timestamp)
                VALUES (?, ?, ?, ?, ?)
                """,
                ("INIT", "SYSTEM", "SEED_SCADA", "Oakridge Community Microgrid initialized", now),
            )


def get_full_scada_snapshot() -> dict[str, Any]:
    """Return current feeders, assets, latest telemetry, and recent audit log."""
    init_db(reset=False)
    with get_conn() as conn:
        feeders = [dict(r) for r in conn.execute("SELECT * FROM feeders ORDER BY tier, feeder_id").fetchall()]
        assets = [dict(r) for r in conn.execute("SELECT * FROM assets ORDER BY asset_id").fetchall()]
        telemetry_row = conn.execute(
            "SELECT * FROM telemetry_readings ORDER BY id DESC LIMIT 1"
        ).fetchone()
        telemetry = dict(telemetry_row) if telemetry_row else {}
        logs = [
            dict(r)
            for r in conn.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT 15").fetchall()
        ]
    total_demand_kw = sum(f["base_load_kw"] for f in feeders)
    total_allocated_kw = sum(f["allocated_kw"] for f in feeders)
    return {
        "feeders": feeders,
        "assets": assets,
        "telemetry": telemetry,
        "total_demand_kw": total_demand_kw,
        "total_allocated_kw": total_allocated_kw,
        "audit_log": logs,
    }


def inject_scada_scenario(scenario_key: str, incident_id: str = "SIM") -> dict[str, Any]:
    """Mutate SCADA state to reproduce realistic grid events or mid-run faults."""
    if scenario_key == "RESET":
        init_db(reset=True)
        return get_full_scada_snapshot()

    init_db(reset=False)
    now = _utc_now()
    with get_conn() as conn:

        if scenario_key == "HEATWAVE_41C":
            # Main tie T2 constrained to island/derated support; ambient 41C; BESS-1 at 52%, BESS-2 at 42%
            conn.execute(
                "UPDATE assets SET soc_pct = 52.0, status = 'ONLINE', dispatched_kw = 0.0, updated_at = ? WHERE asset_id = 'BESS-1'",
                (now,),
            )
            conn.execute(
                "UPDATE assets SET soc_pct = 42.0, status = 'ONLINE', dispatched_kw = 0.0, updated_at = ? WHERE asset_id = 'BESS-2'",
                (now,),
            )
            conn.execute(
                "UPDATE assets SET status = 'DERATED', dispatched_kw = 420.0, notes = 'Feeder B trip + 41C derate: max 520kW tie limit', updated_at = ? WHERE asset_id = 'T2'",
                (now,),
            )
            conn.execute(
                """
                INSERT INTO telemetry_readings (
                    ambient_temp_c, cloud_cover_pct, grid_tie_status, water_tank_pct,
                    ev_fleet_soc_pct, bus_meter_kw, smart_meter_sum_kw, timestamp
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (41.0, 18.0, "ISLAND_CONSTRAINED", 74.0, 64.0, 820.0, 820.0, now),
            )
            detail = "Injected 41C Heatwave + Feeder B constraint (T2 thermally derated)"
        elif scenario_key == "BESS2_FAULT":
            conn.execute(
                "UPDATE assets SET status = 'FAULT', dispatched_kw = 0.0, notes = 'INVERTER_TRIP: IGBT over-temp fault', updated_at = ? WHERE asset_id = 'BESS-2'",
                (now,),
            )
            detail = "Injected BESS-2 INVERTER_TRIP fault (0 kW available)"
        elif scenario_key == "METER_CONFLICT":
            # Bus meter reads 18% higher than smart meter sum (SOP-05 §2.1 test)
            latest = conn.execute("SELECT * FROM telemetry_readings ORDER BY id DESC LIMIT 1").fetchone()
            t = dict(latest) if latest else {}
            conn.execute(
                """
                INSERT INTO telemetry_readings (
                    ambient_temp_c, cloud_cover_pct, grid_tie_status, water_tank_pct,
                    ev_fleet_soc_pct, bus_meter_kw, smart_meter_sum_kw, timestamp
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    t.get("ambient_temp_c", 41.0),
                    t.get("cloud_cover_pct", 20.0),
                    t.get("grid_tie_status", "ISLAND_CONSTRAINED"),
                    t.get("water_tank_pct", 74.0),
                    t.get("ev_fleet_soc_pct", 64.0),
                    910.0,
                    760.0,
                    now,
                ),
            )
            detail = "Injected SCADA sensor conflict: Bus meter 910kW vs Smart-meter sum 760kW (>10%)"
        elif scenario_key == "LOW_DIESEL":
            conn.execute(
                "UPDATE assets SET fuel_liters = 135.0, notes = 'Low diesel warning (22.5% of 600L)', updated_at = ? WHERE asset_id = 'DG-1'",
                (now,),
            )
            detail = "Injected DG-1 low diesel fuel (135L remaining; 120L reserve floor)"
        elif scenario_key == "GRID_ISLANDED":
            conn.execute(
                "UPDATE assets SET status = 'FAULT', dispatched_kw = 0.0, notes = 'Upstream Feeder B tripped - Islanded', updated_at = ? WHERE asset_id = 'T2'",
                (now,),
            )
            latest = conn.execute("SELECT * FROM telemetry_readings ORDER BY id DESC LIMIT 1").fetchone()
            t = dict(latest) if latest else {}
            conn.execute(
                """
                INSERT INTO telemetry_readings (
                    ambient_temp_c, cloud_cover_pct, grid_tie_status, water_tank_pct,
                    ev_fleet_soc_pct, bus_meter_kw, smart_meter_sum_kw, timestamp
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    t.get("ambient_temp_c", 41.0),
                    t.get("cloud_cover_pct", 20.0),
                    "ISLANDED",
                    t.get("water_tank_pct", 74.0),
                    t.get("ev_fleet_soc_pct", 64.0),
                    t.get("bus_meter_kw", 820.0),
                    t.get("smart_meter_sum_kw", 820.0),
                    now,
                ),
            )
            detail = "Injected full islanding (T2 upstream tie offline)"
        else:
            detail = f"No-op unknown scenario key: {scenario_key}"

        conn.execute(
            "INSERT INTO audit_log (incident_id, actor, action, details, timestamp) VALUES (?, ?, ?, ?, ?)",
            (incident_id, "SCENARIO_LAB", f"INJECT_{scenario_key}", detail, now),
        )
    return get_full_scada_snapshot()


def apply_switching_order(
    incident_id: str,
    feeder_commands: dict[str, dict[str, Any]],
    asset_commands: dict[str, dict[str, Any]],
    actor: str = "FIELD_DISPATCH_AGENT",
) -> dict[str, Any]:
    """Commit human-approved breaker and asset dispatch states into SQLite."""
    init_db(reset=False)
    now = _utc_now()
    applied_feeders = []
    applied_assets = []
    with get_conn() as conn:
        for fid, cmd in feeder_commands.items():
            alloc = float(cmd.get("allocated_kw", 0.0))
            status = str(cmd.get("breaker_status", "CLOSED"))
            conn.execute(
                "UPDATE feeders SET allocated_kw = ?, breaker_status = ?, updated_at = ? WHERE feeder_id = ?",
                (alloc, status, now, fid),
            )
            applied_feeders.append(f"{fid}:{status}({alloc:.0f}kW)")

        for aid, cmd in asset_commands.items():
            disp = float(cmd.get("dispatched_kw", 0.0))
            status = cmd.get("status")
            if status:
                conn.execute(
                    "UPDATE assets SET dispatched_kw = ?, status = ?, updated_at = ? WHERE asset_id = ?",
                    (disp, str(status), now, aid),
                )
            else:
                conn.execute(
                    "UPDATE assets SET dispatched_kw = ?, updated_at = ? WHERE asset_id = ?",
                    (disp, now, aid),
                )
            applied_assets.append(f"{aid}:{disp:.0f}kW")

        summary = f"Feeders=[{', '.join(applied_feeders)}] | Assets=[{', '.join(applied_assets)}]"
        conn.execute(
            "INSERT INTO audit_log (incident_id, actor, action, details, timestamp) VALUES (?, ?, ?, ?, ?)",
            (incident_id, actor, "EXECUTE_SWITCHING_ORDER", summary, now),
        )
    return {
        "status": "COMMITTED",
        "timestamp": now,
        "applied_feeders": applied_feeders,
        "applied_assets": applied_assets,
        "snapshot": get_full_scada_snapshot(),
    }
