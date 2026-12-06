"""Switching-order & compliance audit document generator (PDF + Markdown)."""

from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from fpdf import FPDF, XPos, YPos

from app.config import get_settings


def _clean_latin1(text: str) -> str:
    return (
        text.replace("—", "-")
        .replace("–", "-")
        .replace("°", " deg ")
        .replace("§", "Sec.")
        .replace("≥", ">=")
        .replace("≤", "<=")
        .encode("latin-1", "replace")
        .decode("latin-1")
    )


def generate_switching_order_documents(
    incident_id: str,
    objective: str,
    dispatch_plan: dict[str, Any],
    compliance_audit: dict[str, Any],
    citations: list[dict[str, Any]],
    operator_decision: str,
    advisories: str = "",
) -> dict[str, str]:
    """Create downloadable Markdown and PDF Switching Order documents."""
    settings = get_settings()
    reports_dir = settings.resolve_path(settings.reports_dir)
    reports_dir.mkdir(parents=True, exist_ok=True)

    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    stem = f"switching_order_{incident_id}_{ts}"
    md_path = reports_dir / f"{stem}.md"
    pdf_path = reports_dir / f"{stem}.pdf"

    summary = dispatch_plan.get("summary", {})
    feeders = dispatch_plan.get("feeder_commands", {})
    assets = dispatch_plan.get("asset_commands", {})

    md_lines = [
        f"# VoltGuard Official Switching Order — {incident_id}",
        f"**Generated (UTC):** {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')}",
        f"**Operator Authorization:** {operator_decision}",
        f"**Incident Objective:** {objective}",
        "",
        "## 1. Power Balance & Asset Summary",
        f"- Total Base Demand: {summary.get('total_base_demand_kw', 0)} kW",
        f"- Immediate Served Load: {summary.get('slot0_served_kw', 0)} kW | Curtailed: {summary.get('slot0_shed_kw', 0)} kW",
        f"- Transformer T2 Peak / Limit: {summary.get('t2_peak_kw', 0)} kW / {summary.get('t2_derated_limit_kw', 0)} kW",
        f"- BESS-1 End SoC: {summary.get('bess1_end_soc_pct', 0)}% | BESS-2 End SoC: {summary.get('bess2_end_soc_pct', 0)}%",
        f"- Diesel Used: {summary.get('diesel_fuel_used_liters', 0)} L (Remaining: {summary.get('diesel_fuel_remaining_liters', 0)} L)",
        f"- EV V2G Total Export: {summary.get('v2g_kwh_total', 0)} kWh",
        "",
        "## 2. Feeder Breaker Switching Schedule (Hour 0 Immediate Action)",
    ]
    for fid, cmd in feeders.items():
        md_lines.append(
            f"- **{fid}** ({cmd.get('name')} | Tier {cmd.get('tier')}): "
            f"`{cmd.get('breaker_status')}` -> {cmd.get('allocated_kw')} kW "
            f"(shed {cmd.get('shed_kw')} kW of {cmd.get('base_demand_kw')} kW)"
        )

    md_lines.extend(["", "## 3. Generation & Storage Dispatch"])
    for aid, acmd in assets.items():
        md_lines.append(f"- **{aid}**: `{acmd.get('status')}` @ {acmd.get('dispatched_kw')} kW")

    md_lines.extend(
        [
            "",
            "## 4. Compliance Audit & Regulatory Citations",
            f"- Audit Verdict: **{compliance_audit.get('status', 'UNKNOWN')}**",
            f"- Notes: {compliance_audit.get('summary', '')}",
        ]
    )
    for c in citations[:8]:
        md_lines.append(f"- {c.get('citation')} {c.get('doc_title')} — {c.get('section')}")

    if advisories:
        md_lines.extend(["", "## 5. Public & Facility Dispatch Advisories", advisories])

    md_path.write_text("\n".join(md_lines), encoding="utf-8")

    # Build formatted PDF
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 15)
    pdf.cell(0, 10, _clean_latin1(f"VoltGuard Official Switching Order - {incident_id}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, _clean_latin1(f"Authorization: {operator_decision} | UTC: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(0, 6, _clean_latin1(f"Objective: {objective}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "1. Power Balance & Asset Summary", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 10)
    for line in md_lines[6:13]:
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(0, 5.5, _clean_latin1(line), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(2)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "2. Feeder Breaker Commands", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 9.5)
    for fid, cmd in feeders.items():
        line = f"{fid} (Tier {cmd.get('tier')} - {cmd.get('name')}): {cmd.get('breaker_status')} | {cmd.get('allocated_kw')} kW / {cmd.get('base_demand_kw')} kW"
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(0, 5.5, _clean_latin1(line), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(2)

    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "3. Compliance & Citations", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("Helvetica", "", 9.5)
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(0, 5.5, _clean_latin1(f"Audit Verdict: {compliance_audit.get('status')} - {compliance_audit.get('summary', '')}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    for c in citations[:6]:
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(0, 5, _clean_latin1(f"* {c.get('citation')} {c.get('section')}"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    if advisories:
        pdf.ln(2)
        pdf.set_font("Helvetica", "B", 12)
        pdf.cell(0, 8, "4. Facility & Community Advisories", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        pdf.set_font("Helvetica", "", 9.5)
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(0, 5, _clean_latin1(advisories), new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.output(str(pdf_path))
    return {
        "markdown_path": str(md_path),
        "pdf_path": str(pdf_path),
        "pdf_filename": pdf_path.name,
        "markdown_filename": md_path.name,
    }
