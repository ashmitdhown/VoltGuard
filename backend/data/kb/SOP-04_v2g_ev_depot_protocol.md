# SOP-04: EV Fleet Depot Vehicle-to-Grid (V2G) Emergency Protocol
Document ID: SOP-04 | Version: 2026.1 | Authority: Oakridge Transit & Microgrid Interconnect Standard

## §1.0 Depot Capabilities (FEEDER-D1)
- **Connected Fleet:** 12 municipal electric transit buses parked at Oakridge EV Depot, connected to bidirectional DC fast chargers.
- **§1.1 Curtain & Export Modes:**
  - **Curtailment Mode:** Drops depot charging load from 140 kW to **0 kW** immediately.
  - **V2G Emergency Export Mode:** Injects up to **100 kW** continuous AC power back onto the microgrid bus for up to **4 hours** (maximum **350 kWh** exportable energy budget).

## §2.0 Operational Prerequisites & Approval Gate
- **§2.1 Fleet Readiness Floor:** V2G discharge MUST NOT draw average connected bus battery SoC below **30%** (minimum required for morning emergency transit routes).
- **§2.2 Mandatory Human Authorization:** Because V2G discharge degrades transit fleet battery cycles and reduces morning route readiness, enabling V2G export requires explicit **Duty Operator Human-in-the-Loop (HITL) approval** on the switching order.
- **§2.3 Conflict Resolution Preference:** When Transformer T2 thermal derating or diesel runtime caps prevent serving Tier 1–3 loads solely from BESS + PV + DG-1, activating V2G (up to 100 kW) is preferred over blacking out Tier-3 Residential Block C (`FEEDER-C1`).
