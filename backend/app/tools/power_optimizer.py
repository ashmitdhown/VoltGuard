"""Python Linear Programming (HiGHS via scipy) microgrid power-dispatch optimizer."""

from typing import Any
import numpy as np
from scipy.optimize import linprog
from langchain_core.tools import tool


def solve_power_dispatch(
    scada_snapshot: dict[str, Any],
    pv_hourly_kw: list[float],
    ambient_temps_c: list[float],
    horizon_hours: int = 6,
    apply_thermal_derating: bool = True,
    allow_v2g: bool = False,
    protect_residential_block_c: bool = True,
    enforce_diesel_runtime_cap: bool = True,
    diesel_variance_approved: bool = False,
    emergency_bess_floor: bool = False,
    start_hour: int = 14,
) -> dict[str, Any]:
    """
    Solve multi-period optimal microgrid dispatch using Linear Programming.

    Returns hourly supply/load schedule, feeder breaker decisions, battery SoC trajectory,
    diesel fuel consumption, unserved energy metrics, and constraint metadata.
    """
    H = max(1, min(12, int(horizon_hours)))
    pv_series = (list(pv_hourly_kw) + [0.0] * H)[:H]
    temp_series = (list(ambient_temps_c) + [ambient_temps_c[-1] if ambient_temps_c else 41.0] * H)[:H]

    feeders_by_id = {f["feeder_id"]: f for f in scada_snapshot["feeders"]}
    assets_by_id = {a["asset_id"]: a for a in scada_snapshot["assets"]}
    tel = scada_snapshot.get("telemetry", {})

    # Check sensor conflict conservative adjustment (SOP-05 §2.1)
    bus_kw = float(tel.get("bus_meter_kw", 820.0))
    smart_kw = float(tel.get("smart_meter_sum_kw", 820.0))
    load_multiplier = 1.0
    if max(bus_kw, smart_kw) > 0 and abs(bus_kw - smart_kw) / max(bus_kw, smart_kw) > 0.10:
        # Scale feeder loads proportionally to conservative higher reading
        load_multiplier = max(bus_kw, smart_kw) / max(1.0, sum(f["base_load_kw"] for f in feeders_by_id.values()))

    # Asset limits
    t2 = assets_by_id["T2"]
    bess1 = assets_by_id["BESS-1"]
    bess2 = assets_by_id["BESS-2"]
    dg1 = assets_by_id["DG-1"]
    v2g = assets_by_id["EV-V2G"]
    pv_asset = assets_by_id["PV-ARRAY-1"]

    if pv_asset["status"] == "FAULT":
        pv_series = [0.0] * H

    # T2 thermal derating per SOP-02 §2.1
    t2_limits: list[float] = []
    for temp in temp_series:
        if t2["status"] == "FAULT" or tel.get("grid_tie_status") == "ISLANDED":
            t2_limits.append(0.0)
        elif not apply_thermal_derating:
            t2_limits.append(float(t2["nameplate_kw"]))  # 650 kW nominal (pre-audit)
        else:
            if temp >= 45.0:
                t2_limits.append(468.0)
            elif temp >= 40.0:
                t2_limits.append(520.0)
            elif temp >= 36.0:
                t2_limits.append(559.0)
            elif temp >= 31.0:
                t2_limits.append(598.0)
            else:
                t2_limits.append(650.0)

    # BESS thermal inverter limits per SOP-02 §3.2
    b1_max_kw = 0.0 if bess1["status"] == "FAULT" else (170.0 if (apply_thermal_derating and max(temp_series) >= 40.0) else 200.0)
    b2_max_kw = 0.0 if bess2["status"] == "FAULT" else (127.5 if (apply_thermal_derating and max(temp_series) >= 40.0) else 150.0)

    b1_min_soc = 10.0 if emergency_bess_floor else 15.0
    b2_min_soc = 10.0 if emergency_bess_floor else 15.0

    b1_avail_kwh = max(0.0, (float(bess1["soc_pct"]) - b1_min_soc) / 100.0 * float(bess1["capacity_kwh"]))
    b2_avail_kwh = max(0.0, (float(bess2["soc_pct"]) - b2_min_soc) / 100.0 * float(bess2["capacity_kwh"]))

    # Diesel DG-1 limits per SOP-03
    dg_max_kw_day = 0.0 if dg1["status"] == "FAULT" else (195.0 if (apply_thermal_derating and max(temp_series) >= 40.0) else 220.0)
    fuel_reserve_l = 0.20 * float(dg1["fuel_capacity_liters"])
    usable_fuel_l = max(0.0, float(dg1["fuel_liters"]) - fuel_reserve_l)
    max_diesel_kwh = usable_fuel_l / 0.28

    # V2G limits per SOP-04
    ev_soc = float(tel.get("ev_fleet_soc_pct", v2g["soc_pct"]))
    v2g_enabled = allow_v2g and v2g["status"] != "FAULT" and ev_soc > 30.0
    v2g_max_kw = 100.0 if v2g_enabled else 0.0
    v2g_max_kwh = min(350.0, max(0.0, (ev_soc - 30.0) / 100.0 * 1000.0)) if v2g_enabled else 0.0

    # Feeder order and target demands / minimum floors
    feeder_ids = ["FEEDER-A1", "FEEDER-A2", "FEEDER-B1", "FEEDER-B2", "FEEDER-C1", "FEEDER-D1", "FEEDER-D2"]
    demands = {fid: round(float(feeders_by_id[fid]["base_load_kw"]) * load_multiplier, 1) for fid in feeder_ids}

    min_floors = {
        "FEEDER-A1": demands["FEEDER-A1"],
        "FEEDER-A2": demands["FEEDER-A2"],
        "FEEDER-B1": float(feeders_by_id["FEEDER-B1"]["eco_load_kw"]),
        "FEEDER-B2": demands["FEEDER-B2"],
        "FEEDER-C1": float(feeders_by_id["FEEDER-C1"]["eco_load_kw"]) if (protect_residential_block_c and max(temp_series) >= 38.0) else 0.0,
        "FEEDER-D1": 0.0,
        "FEEDER-D2": 0.0,
    }
    unserved_penalties = {
        "FEEDER-A1": 10000.0,
        "FEEDER-A2": 10000.0,
        "FEEDER-B1": 1200.0,
        "FEEDER-B2": 2000.0,
        "FEEDER-C1": 450.0 if protect_residential_block_c else 120.0,
        "FEEDER-D1": 25.0,
        "FEEDER-D2": 15.0,
    }

    # Variables per slot t (0..H-1):
    # [0: T2, 1: BESS1, 2: BESS2, 3: DG1, 4: V2G, 5..11: shed_f (7 feeders)] -> 12 vars/slot
    n_f = len(feeder_ids)
    vars_per_slot = 5 + n_f
    total_vars = H * vars_per_slot

    def idx(t: int, k: int) -> int:
        return t * vars_per_slot + k

    c = np.zeros(total_vars)
    bounds: list[tuple[float, float]] = []

    for t in range(H):
        hod = (start_hour + t) % 24
        # Generation cost weights (prefer PV (free), then T2, then BESS, then V2G, then Diesel)
        c[idx(t, 0)] = 0.05   # T2
        c[idx(t, 1)] = 0.12   # BESS-1
        c[idx(t, 2)] = 0.14   # BESS-2
        c[idx(t, 3)] = 0.45   # DG-1
        c[idx(t, 4)] = 0.25   # V2G
        for fi, fid in enumerate(feeder_ids):
            c[idx(t, 5 + fi)] = unserved_penalties[fid]

        # Diesel nighttime cap & SOP-03 §2.1 continuous runtime cap (step down <=100kW on slot 3)
        dg_ub = dg_max_kw_day
        if 22 <= hod or hod < 6:
            dg_ub = min(dg_ub, 160.0)
        if enforce_diesel_runtime_cap and not diesel_variance_approved and t >= 3 and (t % 4 == 3):
            dg_ub = min(dg_ub, 100.0)

        bounds.append((0.0, t2_limits[t]))
        bounds.append((0.0, b1_max_kw))
        bounds.append((0.0, b2_max_kw))
        bounds.append((0.0, dg_ub))
        bounds.append((0.0, v2g_max_kw))

        for fid in feeder_ids:
            # shed_f in [0, demand - min_floor]
            max_shed = max(0.0, demands[fid] - min_floors[fid])
            bounds.append((0.0, max_shed))

    A_eq = []
    b_eq = []
    A_ub = []
    b_ub = []

    # Power balance per hour: T2 + BESS1 + BESS2 + DG1 + V2G + sum(shed_f) >= sum(demands) - PV
    # Allow PV curtailment via inequality (>=) or slack; equality with slack is cleaner—use >= so excess PV doesn't break LP
    total_demand = sum(demands.values())
    for t in range(H):
        row = np.zeros(total_vars)
        row[idx(t, 0)] = -1.0
        row[idx(t, 1)] = -1.0
        row[idx(t, 2)] = -1.0
        row[idx(t, 3)] = -1.0
        row[idx(t, 4)] = -1.0
        for fi in range(n_f):
            row[idx(t, 5 + fi)] = -1.0
        # -supply - shed <= -(total_demand - pv[t])  <=> supply + shed >= total_demand - pv[t]
        A_ub.append(row)
        b_ub.append(-(total_demand - pv_series[t]))

    # Energy budget constraints across horizon
    for var_offset, max_energy in [(1, b1_avail_kwh), (2, b2_avail_kwh), (3, max_diesel_kwh), (4, v2g_max_kwh)]:
        row = np.zeros(total_vars)
        for t in range(H):
            row[idx(t, var_offset)] = 1.0
        A_ub.append(row)
        b_ub.append(max_energy)

    res = linprog(
        c,
        A_ub=np.array(A_ub),
        b_ub=np.array(b_ub),
        bounds=bounds,
        method="highs",
    )

    if not res.success:
        # Fallback relax min floors except Tier 1 to diagnose deficit cleanly
        return {
            "feasible": False,
            "status": "INFEASIBLE",
            "message": f"LP solver infeasible under strict floors: {res.message}",
            "t2_derated_limit_kw": min(t2_limits),
            "b1_avail_kwh": round(b1_avail_kwh, 1),
            "b2_avail_kwh": round(b2_avail_kwh, 1),
            "usable_diesel_kwh": round(max_diesel_kwh, 1),
        }

    x = res.x
    hourly_schedule = []
    b1_soc = float(bess1["soc_pct"])
    b2_soc = float(bess2["soc_pct"])
    total_diesel_kwh = 0.0
    total_v2g_kwh = 0.0
    total_unserved_tier1 = 0.0
    total_unserved_tier3 = 0.0

    # Aggregate average/worst-case feeder command for switching order
    feeder_min_alloc = {fid: demands[fid] for fid in feeder_ids}

    for t in range(H):
        t2_kw = round(float(x[idx(t, 0)]), 1)
        b1_kw = round(float(x[idx(t, 1)]), 1)
        b2_kw = round(float(x[idx(t, 2)]), 1)
        dg_kw = round(float(x[idx(t, 3)]), 1)
        v2g_kw = round(float(x[idx(t, 4)]), 1)
        pv_kw = round(pv_series[t], 1)

        b1_soc = max(0.0, b1_soc - (b1_kw / max(1.0, float(bess1["capacity_kwh"]))) * 100.0)
        b2_soc = max(0.0, b2_soc - (b2_kw / max(1.0, float(bess2["capacity_kwh"]))) * 100.0)
        total_diesel_kwh += dg_kw
        total_v2g_kwh += v2g_kw

        feeder_alloc_t = {}
        for fi, fid in enumerate(feeder_ids):
            shed = float(x[idx(t, 5 + fi)])
            alloc = round(max(0.0, demands[fid] - shed), 1)
            feeder_alloc_t[fid] = alloc
            feeder_min_alloc[fid] = min(feeder_min_alloc[fid], alloc)
            if fid in ("FEEDER-A1", "FEEDER-A2"):
                total_unserved_tier1 += shed
            if fid == "FEEDER-C1":
                total_unserved_tier3 += shed

        served_total = round(sum(feeder_alloc_t.values()), 1)
        hourly_schedule.append(
            {
                "slot": t,
                "hour_of_day": (start_hour + t) % 24,
                "ambient_temp_c": temp_series[t],
                "pv_kw": pv_kw,
                "t2_kw": t2_kw,
                "t2_limit_kw": t2_limits[t],
                "bess1_kw": b1_kw,
                "bess2_kw": b2_kw,
                "dg1_kw": dg_kw,
                "v2g_kw": v2g_kw,
                "total_supply_kw": round(pv_kw + t2_kw + b1_kw + b2_kw + dg_kw + v2g_kw, 1),
                "total_served_load_kw": served_total,
                "total_shed_kw": round(total_demand - served_total, 1),
                "bess1_soc_end_pct": round(b1_soc, 1),
                "bess2_soc_end_pct": round(b2_soc, 1),
                "feeder_allocations_kw": feeder_alloc_t,
            }
        )

    # Build slot-0 / immediate switching-order commands for SCADA execution
    slot0 = hourly_schedule[0]
    feeder_commands = {}
    for fid in feeder_ids:
        alloc0 = slot0["feeder_allocations_kw"][fid]
        base = demands[fid]
        if fid == "FEEDER-D1" and slot0["v2g_kw"] > 0:
            status = "V2G_EXPORT"
        elif alloc0 <= 1.0:
            status = "OPEN_SHED"
        elif alloc0 < base - 5.0:
            status = "ECO_THROTTLED"
        else:
            status = "CLOSED"
        feeder_commands[fid] = {
            "name": feeders_by_id[fid]["name"],
            "tier": feeders_by_id[fid]["tier"],
            "base_demand_kw": base,
            "allocated_kw": alloc0,
            "shed_kw": round(base - alloc0, 1),
            "breaker_status": status,
        }

    asset_commands = {
        "T2": {"dispatched_kw": slot0["t2_kw"], "status": "DERATED" if apply_thermal_derating and max(temp_series) >= 36.0 and t2_limits[0] > 0 else t2["status"]},
        "BESS-1": {"dispatched_kw": slot0["bess1_kw"], "status": "ONLINE" if bess1["status"] != "FAULT" else "FAULT"},
        "BESS-2": {"dispatched_kw": slot0["bess2_kw"], "status": "ONLINE" if bess2["status"] != "FAULT" else "FAULT"},
        "DG-1": {"dispatched_kw": slot0["dg1_kw"], "status": "ONLINE" if slot0["dg1_kw"] > 0 else "STANDBY"},
        "PV-ARRAY-1": {"dispatched_kw": slot0["pv_kw"], "status": pv_asset["status"]},
        "EV-V2G": {"dispatched_kw": slot0["v2g_kw"], "status": "ONLINE" if slot0["v2g_kw"] > 0 else "STANDBY"},
    }

    diesel_liters_used = round(total_diesel_kwh * 0.28, 1)
    return {
        "feasible": True,
        "status": "OPTIMAL",
        "solver": "scipy.optimize.linprog (HiGHS LP)",
        "parameters_used": {
            "horizon_hours": H,
            "apply_thermal_derating": apply_thermal_derating,
            "allow_v2g": allow_v2g,
            "protect_residential_block_c": protect_residential_block_c,
            "enforce_diesel_runtime_cap": enforce_diesel_runtime_cap,
            "diesel_variance_approved": diesel_variance_approved,
            "emergency_bess_floor": emergency_bess_floor,
            "sensor_conflict_load_multiplier": round(load_multiplier, 3),
        },
        "summary": {
            "total_base_demand_kw": round(total_demand, 1),
            "slot0_served_kw": slot0["total_served_load_kw"],
            "slot0_shed_kw": slot0["total_shed_kw"],
            "slot0_t2_kw": slot0["t2_kw"],
            "slot0_t2_limit_kw": t2_limits[0],
            "t2_peak_kw": max(h["t2_kw"] for h in hourly_schedule),
            "t2_derated_limit_kw": t2_limits[0],
            "bess1_end_soc_pct": round(b1_soc, 1),
            "bess2_end_soc_pct": round(b2_soc, 1),
            "diesel_kwh_total": round(total_diesel_kwh, 1),
            "diesel_fuel_used_liters": diesel_liters_used,
            "diesel_fuel_remaining_liters": round(float(dg1["fuel_liters"]) - diesel_liters_used, 1),
            "v2g_kwh_total": round(total_v2g_kwh, 1),
            "tier1_unserved_kwh": round(total_unserved_tier1, 1),
            "tier3_unserved_kwh": round(total_unserved_tier3, 1),
        },
        "feeder_commands": feeder_commands,
        "asset_commands": asset_commands,
        "hourly_schedule": hourly_schedule,
    }


@tool("power_dispatch_optimizer")
def power_dispatch_optimizer_tool(
    horizon_hours: int = 6,
    apply_thermal_derating: bool = True,
    allow_v2g: bool = False,
    protect_residential_block_c: bool = True,
    enforce_diesel_runtime_cap: bool = True,
) -> dict[str, Any]:
    """Run Python LP power-dispatch optimization over current SCADA state."""
    from app.tools.scada_tools import inspect_scada_state
    from app.tools.weather_tool import fetch_weather_solar_forecast

    scada = inspect_scada_state()
    temp = float(scada["telemetry"].get("ambient_temp_c", 41.0))
    wx = fetch_weather_solar_forecast(horizon_hours=horizon_hours, base_temp_c=temp)
    pv = [r["pv_forecast_kw"] for r in wx["hourly"]]
    temps = [r["ambient_temp_c"] for r in wx["hourly"]]
    return solve_power_dispatch(
        scada_snapshot=scada,
        pv_hourly_kw=pv,
        ambient_temps_c=temps,
        horizon_hours=horizon_hours,
        apply_thermal_derating=apply_thermal_derating,
        allow_v2g=allow_v2g,
        protect_residential_block_c=protect_residential_block_c,
        enforce_diesel_runtime_cap=enforce_diesel_runtime_cap,
    )
