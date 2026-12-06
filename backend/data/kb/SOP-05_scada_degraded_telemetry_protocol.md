# SOP-05: SCADA & Weather Degraded-Telemetry Contingency SOP
Document ID: SOP-05 | Version: 2026.2 | Authority: Oakridge Grid Reliability & Cybersecurity Operations

## §1.0 External Weather & Solar Irradiance API Failures
- **§1.1 Timeout or Unreachable Forecast Service:** If the primary Weather & Solar PV Forecast API fails, times out, or returns corrupted telemetry, the Grid Engineer MUST NOT assume clear-sky nominal PV output.
- **§1.2 Conservative Cloud-Cover Fallback:** Engineers must switch to the **Conservative Historical P10 Baseline** (applying a **35% PV generation derate** across all forecast intervals) and mark the dispatch plan status as `DEGRADED_FORECAST`.
- **§1.3 Mandatory Re-verification:** Operators must be notified of the degraded forecast confidence in the HITL authorization summary.

## §2.0 SCADA Meter Discrepancies & Fault Handling
- **§2.1 Conflicting Sensor Readings:** If primary bus telemetry and feeder smart-meter telemetry conflict by more than 10%, the system MUST adopt the **higher conservative load estimate** until a field crew verifies the meter.
- **§2.2 Mid-Execution Asset Faults:** If any generation or storage asset transitions to `FAULT` (e.g., `BESS-2 INVERTER_TRIP` or `PV-ARRAY-1 TRIP`), active switching schedules are immediately invalidated and the Commander must trigger emergency re-planning before committing further breaker changes.
