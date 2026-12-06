"""Weather & Solar PV irradiance forecast tool with injectable failure + SOP-05 fallback."""

from datetime import datetime, timedelta
from typing import Any
from langchain_core.tools import tool


def fetch_weather_solar_forecast(
    horizon_hours: int = 6,
    base_temp_c: float = 41.0,
    cloud_cover_pct: float = 20.0,
    simulate_api_failure: bool = False,
    start_hour: int = 14,
) -> dict[str, Any]:
    """
    Fetch hourly ambient temperature and PV generation forecast.
    If simulate_api_failure=True, returns an API_TIMEOUT error so agents must
    invoke SOP-05 §1.2 conservative P10 cloud-cover fallback.
    """
    if simulate_api_failure:
        return {
            "status": "ERROR",
            "error_code": "WEATHER_API_TIMEOUT",
            "message": "Upstream NWS / Solcast irradiance endpoint timed out after 5000ms (HTTP 504).",
            "fallback_hint": "Apply SOP-05 §1.2 Conservative P10 Baseline (35% PV derate) and mark DEGRADED_FORECAST.",
        }

    pv_nameplate_kw = 180.0
    hourly: list[dict[str, Any]] = []
    now = datetime.now().replace(minute=0, second=0, microsecond=0)

    for offset in range(horizon_hours):
        hour_of_day = (start_hour + offset) % 24
        # Realistic afternoon heat & solar curve
        if 6 <= hour_of_day <= 19:
            solar_factor = max(0.0, 1.0 - abs(hour_of_day - 13) / 6.5)
        else:
            solar_factor = 0.0

        cloud_factor = max(0.15, 1.0 - (cloud_cover_pct / 100.0) * 0.75)
        # Heat reduces PV panel efficiency slightly (~0.4%/C above 25C)
        temp_c = round(base_temp_c + (1.0 if 13 <= hour_of_day <= 16 else -0.8 * max(0, offset - 2)), 1)
        temp_eff = max(0.82, 1.0 - max(0.0, temp_c - 25.0) * 0.004)
        pv_kw = round(pv_nameplate_kw * solar_factor * cloud_factor * temp_eff, 1)

        hourly.append(
            {
                "slot": offset,
                "hour_label": (now + timedelta(hours=offset)).strftime("%H:00"),
                "hour_of_day": hour_of_day,
                "ambient_temp_c": temp_c,
                "cloud_cover_pct": cloud_cover_pct,
                "pv_forecast_kw": pv_kw,
            }
        )

    return {
        "status": "OK",
        "source": "NWS-Solcast Regional Telemetry Feed",
        "confidence": "HIGH",
        "horizon_hours": horizon_hours,
        "hourly": hourly,
    }


def compute_conservative_pv_fallback(
    horizon_hours: int = 6,
    base_temp_c: float = 41.0,
    start_hour: int = 14,
) -> dict[str, Any]:
    """SOP-05 §1.2 fallback: 35% PV derate conservative baseline when API fails."""
    nominal = fetch_weather_solar_forecast(
        horizon_hours=horizon_hours,
        base_temp_c=base_temp_c,
        cloud_cover_pct=35.0,
        simulate_api_failure=False,
        start_hour=start_hour,
    )
    for row in nominal["hourly"]:
        row["pv_forecast_kw"] = round(row["pv_forecast_kw"] * 0.65, 1)
    nominal["status"] = "DEGRADED_FORECAST"
    nominal["source"] = "SOP-05 §1.2 Conservative P10 Cloud-Cover Fallback (-35% PV)"
    nominal["confidence"] = "DEGRADED"
    return nominal


@tool("weather_solar_forecast")
def weather_solar_forecast_tool(
    horizon_hours: int = 6,
    base_temp_c: float = 41.0,
    simulate_api_failure: bool = False,
) -> dict[str, Any]:
    """Fetch hourly ambient temperature and Solar PV forecast for the microgrid."""
    return fetch_weather_solar_forecast(
        horizon_hours=horizon_hours,
        base_temp_c=base_temp_c,
        simulate_api_failure=simulate_api_failure,
    )
