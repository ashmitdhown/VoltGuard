# SOP-02: Transformer, Inverter & Battery Thermal Derating Manual
Document ID: SOP-02 | Version: 2026.1 | Authority: Oakridge Grid Engineering & IEEE C57.91 Alignment

## §1.0 Scope
Defines mandatory thermal derating curves and state-of-charge (SoC) protection floors for Oakridge Microgrid power assets.

## §2.0 Main Substation Tie Transformer (T2) Limits
- **Nameplate Continuous Rating (at <= 30°C ambient):** **650 kW**.
- **§2.1 Ambient Thermal Derating Curve:**
  - 31°C – 35°C: 92% of nameplate (**598 kW** max continuous).
  - 36°C – 39°C: 86% of nameplate (**559 kW** max continuous).
  - **40°C – 44°C (Extreme Heatwave Band):** **80% of nameplate (520 kW max continuous)**.
  - >= 45°C: **72% of nameplate (468 kW max continuous)**.
- **§2.2 Overload Prohibition:** Operating Transformer T2 above its thermally derated limit for more than **15 minutes** accelerates winding insulation failure and triggers automated differential protection trip, causing total island blackout. All dispatch schedules MUST enforce `total_transformer_throughput <= derated_limit`.

## §3.0 Battery Energy Storage Systems (BESS-1 & BESS-2)
- **BESS-1 (Main Microgrid LiFePO4 Bank):**
  - Energy Capacity: **400 kWh** | Nominal Max Discharge: **200 kW**.
  - Normal Reserve Floor: **15% SoC (60 kWh)**.
  - Emergency Tier-1 Override Floor: **10% SoC (40 kWh)** (requires Operator sign-off).
- **BESS-2 (Clinic Auxiliary Storage Bank):**
  - Energy Capacity: **300 kWh** | Nominal Max Discharge: **150 kW**.
  - Normal Reserve Floor: **15% SoC (45 kWh)**.
- **§3.2 High-Heat Inverter Derating:**
  - When ambient temperature reaches **>= 40°C**, BESS power conversion inverters MUST be derated by **15%** to avoid IGBT thermal shutdown:
    - `BESS-1` max discharge at >= 40°C: **170 kW**.
    - `BESS-2` max discharge at >= 40°C: **127.5 kW**.
  - If a BESS unit reports `FAULT` or `INVERTER_TRIP` in SCADA, its available discharge drops immediately to **0 kW** and dispatch must be recomputed.
