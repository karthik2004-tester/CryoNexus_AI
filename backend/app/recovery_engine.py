
def analyze_recovery(
    shipment,
    disruption_type,
    disruption_description,
    additional_delay_hours,
    simulated_battery_percent,
    latest_temperature,
    latest_battery,
    max_temp_drift,
    battery_alarm_percent,
    simulated_temperature_c=None,
    simulated_required_temp_c=None,
    simulated_fuel_percent=None,
    simulated_refrigeration_status=None,
    simulated_delay_hours=None,
    reported_hazards=None,
):
    """
    Deterministic cold-chain recovery assessment.

    Uses database values by default and accepts operator-entered
    simulated values when explicitly supplied.
    """

    # 1. Determine temperature values
    current_temp = (
        simulated_temperature_c
        if simulated_temperature_c is not None
        else (
            latest_temperature.temperature_c
            if latest_temperature is not None
            else shipment.current_temp_c
        )
    )

    required_temp = (
        simulated_required_temp_c
        if simulated_required_temp_c is not None
        else shipment.required_temp_c
    )

    uncertainties = []

    if current_temp is None or required_temp is None:
        temperature_deviation = None
        temperature_status = "Not recorded"
        temperature_risk = 0
        uncertainties.append(
            "Current or required temperature is not available; "
            "temperature risk cannot be verified."
        )
    else:
        temperature_deviation = abs(current_temp - required_temp)
        temperature_excess = max(
            0,
            temperature_deviation - max_temp_drift
        )

        if temperature_deviation <= max_temp_drift:
            temperature_status = "Within permitted range"
            temperature_risk = 0
        else:
            temperature_status = "Temperature excursion detected"
            temperature_risk = min(40, temperature_excess * 5)

    # 2. Determine battery status
    battery_percent = simulated_battery_percent

    if battery_percent is None and latest_battery is not None:
        battery_percent = latest_battery.battery_percent

    if battery_percent is None:
        battery_status = "Not monitored"
        battery_risk = 0
        uncertainties.append(
            "Battery status is not monitored; reefer power resilience is unknown."
        )
    elif battery_percent < battery_alarm_percent:
        battery_status = "Below safety threshold"
        battery_risk = 30
    elif battery_percent < battery_alarm_percent + 10:
        battery_status = "Battery level is approaching threshold"
        battery_risk = 15
    else:
        battery_status = "Battery level is normal"
        battery_risk = 0

    # 3. Determine fuel status separately from battery
    fuel_percent = simulated_fuel_percent

    if fuel_percent is None:
        fuel_percent = shipment.fuel_level_percent

    if fuel_percent is None:
        fuel_status = "Not recorded"
        fuel_risk = 0
        uncertainties.append(
            "Fuel level is not recorded; remaining range cannot be assessed."
        )
    elif fuel_percent < 20:
        fuel_status = "Critically low fuel"
        fuel_risk = 20
    elif fuel_percent < 35:
        fuel_status = "Fuel level is low"
        fuel_risk = 10
    else:
        fuel_status = "Fuel level is adequate"
        fuel_risk = 0

    # 4. Determine refrigeration condition
    refrigeration_status = (
        simulated_refrigeration_status
        if simulated_refrigeration_status is not None
        else shipment.refrigeration_status
    )

    normalized_refrigeration = (
        (refrigeration_status or "")
        .strip()
        .lower()
    )

    complete_failure_values = {
        "failed",
        "complete unit failure",
        "complete failure",
    }

    partial_failure_values = {
        "partially functional",
        "partially compromised",
        "partial failure",
    }

    complete_refrigeration_failure = (
        normalized_refrigeration in complete_failure_values
    )

    partial_refrigeration_failure = (
        normalized_refrigeration in partial_failure_values
    )

    if complete_refrigeration_failure:
        refrigeration_risk = (
            0 if disruption_type == "refrigeration_failure" else 30
        )
        refrigeration_status_result = "Complete refrigeration failure"

    elif partial_refrigeration_failure:
        refrigeration_risk = (
            0 if disruption_type == "refrigeration_failure" else 15
        )
        refrigeration_status_result = "Partially compromised"

    elif normalized_refrigeration:
        refrigeration_risk = 0
        refrigeration_status_result = "Operational"

    else:
        refrigeration_risk = 0
        refrigeration_status_result = "Not recorded"
        uncertainties.append(
            "Refrigeration condition is not recorded."
        )

        # Reported hazards are kept separate from recorded operational readings.
    reported_hazards = reported_hazards or {}

    refrigeration_failure_reported = (
        reported_hazards.get("refrigeration_failure_reported") is True
    )

    battery_failure_reported = (
        reported_hazards.get("battery_failure_reported") is True
    )

    severe_weather_reported = (
        reported_hazards.get("severe_weather_reported") is True
    )

    reported_hazard_risks = {
        "refrigeration_failure": (
            25
            if refrigeration_failure_reported
            and not complete_refrigeration_failure
            and not partial_refrigeration_failure
            else 0
        ),
        "battery_failure": (
            20
            if battery_failure_reported and battery_risk == 0
            else 0
        ),
        "severe_weather": 0,
    }

    if refrigeration_failure_reported:
        uncertainties.append(
            "Refrigeration failure was reported by the operator and "
            "requires immediate verification against the recorded status."
        )

    if battery_failure_reported:
        uncertainties.append(
            "Battery failure was reported by the operator and requires "
            "inspection; the reported fault is separate from the recorded "
            "battery reading."
        )

    if severe_weather_reported:
        uncertainties.append(
            "Severe weather was reported by the operator; current weather "
            "and road conditions require verification."
        )

    # 5. Assess disruption severity
    disruption_risk = {
        "routine_monitoring": 0,
        "vehicle_breakdown": 25,
        "refrigeration_failure": 35,
        "temperature_rise": 25,
        "battery_drop": 25,
        "route_blockage": 20,
        "shipment_delay": 15,
        "depot_unavailable": 15,
    }

    base_risk = disruption_risk.get(disruption_type, 0)

    # 6. Assess delivery delay
    existing_delay = shipment.estimated_delay_hours or 0

    if simulated_delay_hours is not None:
        total_delay = simulated_delay_hours + additional_delay_hours
    else:
        total_delay = existing_delay + additional_delay_hours

    delay_risk = min(20, total_delay * 2)

    # 7. Calculate overall risk score
    risk_score = min(
        100,
        round(
            base_risk
            + temperature_risk
            + battery_risk
            + fuel_risk
            + refrigeration_risk
            + delay_risk
            + sum(reported_hazard_risks.values()),
            2,
        ),
    )
    

    # 8. Determine risk level
    if risk_score >= 80:
        risk_level = "Critical"
    elif risk_score >= 60:
        risk_level = "High"
    elif risk_score >= 30:
        risk_level = "Medium"
    else:
        risk_level = "Low"

    # 9. Generate primary recovery recommendation
    recommendations = {
        "routine_monitoring": (
            "No disruption was reported. Continue the planned route under "
            "the existing operating procedure and keep monitoring readings."
        ),
        "vehicle_breakdown": (
            "Confirm whether the reported breakdown involves this shipment's "
            "vehicle. If it does, assess vehicle condition and arrange a "
            "replacement refrigerated vehicle or safe cargo transfer as needed."
        ),
        "refrigeration_failure": (
            "Prioritize cargo transfer to a functioning "
            "refrigerated vehicle or suitable cold-storage facility."
        ),
        "temperature_rise": (
            "Inspect the refrigeration system, monitor cargo "
            "temperature and move the shipment to suitable "
            "cold storage if necessary."
        ),
        "battery_drop": (
            "Arrange reefer battery support or an alternative "
            "refrigerated power source."
        ),
        "route_blockage": (
            "Evaluate an alternative route and verify its "
            "detour distance against fleet policy."
        ),
        "shipment_delay": (
            "Reassess the delivery schedule and identify "
            "a feasible route or transfer option."
        ),
        "depot_unavailable": (
            "Identify another suitable depot with available "
            "capacity before redirecting the shipment."
        ),
    }

    recommended_action = recommendations.get(
        disruption_type,
        recommendations["routine_monitoring"],
    )

    if disruption_type == "vehicle_breakdown":
        recommended_action = (
            "URGENT: Confirm the vehicle breakdown and assess whether "
            "the vehicle can be safely repaired. If it cannot continue, "
            "arrange a replacement refrigerated vehicle or safe cargo "
            "transfer. Verify vehicle availability, depot capacity, "
            "and temperature-control arrangements before transfer."
        )

    elif refrigeration_failure_reported and battery_failure_reported:
        recommended_action = (
            "URGENT: Prioritize cold-chain cargo protection. Immediately "
            "verify the reported refrigeration failure and battery fault. "
            "Prepare a functioning refrigerated vehicle or suitable "
            "cold-storage transfer if cooling or power cannot be maintained. "
            "Preserve current cargo-temperature monitoring and verify "
            "fuel feasibility and reported road conditions before any detour."
        )

    elif refrigeration_failure_reported or complete_refrigeration_failure:
        recommended_action = (
            "URGENT: Prioritize cargo protection. Verify refrigeration "
            "operation immediately and prepare a functioning refrigerated "
            "vehicle or suitable cold-storage transfer if cooling cannot "
            "be maintained."
        )

    elif partial_refrigeration_failure:
        recommended_action = (
            "Arrange refrigeration inspection and prepare a safe "
            "cargo transfer if cooling cannot be stabilized."
        )

    elif battery_failure_reported:
        recommended_action = (
            "URGENT: Inspect the reported vehicle battery fault and verify "
            "the refrigeration unit's power supply. Arrange battery support "
            "or an alternative refrigerated power source if required. "
            "Continue monitoring cargo temperature."
        )

    elif severe_weather_reported and disruption_type == "route_blockage":
        recommended_action = (
            "Verify the reported road blockage and severe weather conditions. "
            "Check vehicle fuel feasibility and confirm the exact blocked "
            "segment before evaluating an alternative route. Protect "
            "refrigeration and cargo temperature during any delay."
        )

    elif disruption_type == "route_blockage" and fuel_risk > 0:
        recommended_action = (
            "URGENT: Confirm the vehicle's remaining fuel range and "
            "identify a verified safe refuelling option before any detour. "
            "Verify the reported road blockage and current road conditions. "
            "Only evaluate an alternative route after checking refuelling "
            "feasibility and validating its detour distance against fleet policy."
        )

    elif disruption_type == "routine_monitoring" and temperature_risk > 0:
        recommended_action = recommendations["temperature_rise"]

    elif disruption_type == "routine_monitoring" and fuel_risk > 0:
        recommended_action = (
            "Arrange refuelling and confirm the vehicle can maintain "
            "refrigeration before continuing."
        )

    elif disruption_type == "routine_monitoring" and uncertainties:
        recommended_action = (
            "No disruption was reported, but available data is incomplete. "
            "Obtain the missing readings before treating this assessment as "
            "confirmation that conditions are safe."
        )
    
    # 10. Generate alternative actions
    alternative_actions = [
        "Continue temperature monitoring during recovery.",
        "Notify the assigned operator and relevant logistics team.",
        "Reassess shipment risk after the recovery action.",
    ]

    if temperature_risk > 0:
        alternative_actions.append(
            "Prioritize temperature stabilization."
        )

    if battery_risk > 0:
        alternative_actions.append(
            "Arrange battery inspection or replacement."
        )

    if fuel_risk > 0:
        alternative_actions.append(
            "Arrange refuelling before continuing the journey."
        )

        if refrigeration_risk > 0:
            alternative_actions.append(
            "Inspect the refrigeration unit and verify cooling performance."
        )

    if total_delay > 0:
        alternative_actions.append(
            "Update the estimated delivery schedule."
        )

    if refrigeration_failure_reported:
        alternative_actions.append(
            "Verify refrigeration operation and prepare a safe cargo transfer."
        )

    if battery_failure_reported:
        alternative_actions.append(
            "Inspect the reported battery fault and verify reefer power continuity."
        )

    if severe_weather_reported:
        alternative_actions.append(
            "Verify current weather and road conditions before route decisions."
        )

    # 11. Generate assessment explanation
    if temperature_deviation is None:
        temperature_summary = (
            "Temperature: current or required reading not recorded."
        )
    else:
        temperature_summary = (
            f"Temperature: {current_temp:.2f}°C; "
            f"required: {required_temp:.2f}°C; "
            f"deviation: {temperature_deviation:.2f}°C."
        )

    recommendation_reason = " ".join(
        [
            f"Disruption: {disruption_description}.",
            temperature_summary,
            f"Fuel: {fuel_status}.",
            f"Battery: {battery_status}.",
            f"Refrigeration: {refrigeration_status_result}.",
            f"Estimated total delay: {total_delay:.2f} hours.",
                        (
                "Operator reported refrigeration failure; verification required."
                if refrigeration_failure_reported else ""
            ),
            (
                "Operator reported battery failure; inspection required."
                if battery_failure_reported else ""
            ),
            (
                "Operator reported severe weather; conditions require verification."
                if severe_weather_reported else ""
            ),
            f"Overall assessed risk: {risk_level}.",
            (
                "This assessment is incomplete because one or more "
                "operational readings are unavailable."
                if uncertainties
                else ""
            ),
        ]
    ).strip()

    # 12. Return structured assessment
    return {
        "shipment_code": shipment.shipment_code,
        "disruption_type": disruption_type,
        "risk_level": risk_level,
        "risk_score": risk_score,
        "recommended_action": recommended_action,
        "recommendation_reason": recommendation_reason,
        "alternative_actions": alternative_actions,
        "estimated_total_delay_hours": round(total_delay, 2),
        "temperature_status": temperature_status,
        "battery_status": battery_status,
        "fuel_status": fuel_status,
        "refrigeration_status": refrigeration_status_result,
        "analysis_status": (
            "Assessment completed with missing data"
            if uncertainties
            else "Assessment completed"
        ),
        "uncertainties": uncertainties,
    }
