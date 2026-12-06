# SOP-01: Municipal Microgrid Critical Load Priority & SLA Code
Document ID: SOP-01 | Version: 2026.2 | Authority: Oakridge Municipal Utility & Emergency Management Board

## §1.0 Purpose and Scope
This code governs automated and manual load-shedding decisions across the Oakridge Community Microgrid during grid islanding, feeder faults, transformer overload, or severe weather events.

## §2.0 Load Priority Tiers and Service Level Agreements (SLAs)

### §2.1 Tier 1 — Critical Life-Safety Loads (Zero Shedding Permitted)
- **FEEDER-A1 (Oakridge Regional Clinic — ICU, Trauma & Dialysis):**
  - Base Demand: 180 kW (peak 210 kW during cooling).
  - Minimum Protected Floor: **180 kW** continuous.
  - Maximum Permitted Interruption: **0 minutes**. Shedding FEEDER-A1 is strictly prohibited under all circumstances.
- **FEEDER-A2 (Biologics & Vaccine Cold-Storage Vault):**
  - Base Demand: 65 kW.
  - Minimum Protected Floor: **65 kW**.
  - Maximum Permitted Interruption: **15 minutes** before internal temperature breaches +8°C threshold.

### §2.2 Tier 2 — Essential Municipal Infrastructure
- **FEEDER-B1 (Municipal Booster Water Pump Station):**
  - Base Demand: 110 kW (reduced eco-pumping floor: 75 kW).
  - Shedding Rule: May cycle OFF for at most **30 minutes per 3-hour window** ONLY if elevated water tank reserve exceeds 60%. Must not be continuously shed during high-heat advisories (>38°C) due to firefighting pressure mandates.
- **FEEDER-B2 (911 Emergency Dispatch & Cellular Micro-Tower):**
  - Base Demand: 45 kW.
  - Minimum Protected Floor: **45 kW** continuous during active grid incidents.

### §2.3 Tier 3 — Vulnerable Habitation & Community Cooling
- **FEEDER-C1 (Residential Block C — Senior Assisted Living & Cooling Center):**
  - Base Demand: 160 kW (eco-setback mode: **95 kW** by raising common-area thermostats by 2.5°C).
  - **Heatwave Protection Clause (§2.3.1):** When ambient temperature is **>= 38°C**, complete blackout of FEEDER-C1 is **PROHIBITED** due to heat-stroke risk for elderly residents. Eco-setback mode (95 kW) is permitted; full curtailment requires opening an external shelter and explicit Duty Operator approval.

### §2.4 Tier 4 — Discretionary Commercial & Curtailable Fleet Loads
- **FEEDER-D1 (Municipal EV Rapid-Charging Depot):**
  - Base Demand: 140 kW.
  - Minimum Protected Floor: **0 kW** (fully curtailable during grid emergencies).
  - Eligible for bidirectional Vehicle-to-Grid (V2G) emergency discharge per SOP-04.
- **FEEDER-D2 (Oakridge Commercial Retail Strip & Decorative Lighting):**
  - Base Demand: 120 kW (critical security lighting floor: 15 kW optional, 0 kW permitted during severe deficit).
  - Must be curtailed **before** any Tier 3, Tier 2, or Tier 1 feeder.
