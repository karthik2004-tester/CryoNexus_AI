import { useEffect } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  HeartHandshake,
  MapPin,
  Package,
  PhoneCall,
  RefreshCw,
  Route,
  ShieldCheck,
  Sparkles,
  Truck,
  Volume2,
  Warehouse,
} from "lucide-react";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { warehouses } from "../data/mockData";

function MapCenter({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center && center[0] && center[1]) {
      map.setView(center, 8);
    }
  }, [center, map]);
  return null;
}

export default function Overview({
  t,
  language,
  form,
  decision,
  selectedWarehouse,
  setSelectedWarehouse,
  routeCenter,
  routeCoordinates,
  temperatureRisk,
  navigate,
  hasAnalysis,
  onCallDriver,
  onNotifyHub,
  onSpeakText,
  onStopSpeaking,
  onApproveRecovery,
  recoveryApproval,
  approvalLoading,
  depotOptimization,
  depotOptimizationLoading,
  depotOptimizationError,
}) {
  if (!hasAnalysis) {
    return (
      <div className="rounded-3xl bg-gradient-to-br from-blue-500/10 via-slate-50 to-indigo-50/20 dark:from-blue-950/30 dark:via-slate-900/60 dark:to-indigo-950/20 border border-blue-200/60 dark:border-blue-900/40 p-8 sm:p-12 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-blue-600 text-white flex items-center justify-center mx-auto shadow-lg shadow-blue-500/30">
          <Sparkles className="w-8 h-8" />
        </div>
        <div className="max-w-xl mx-auto space-y-2">
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            {t.ready}
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t.title}
            <span className="text-blue-600 dark:text-blue-400">{t.titleAccent}</span>
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t.description}
          </p>
        </div>
        <div>
          <button
            onClick={() => navigate("input")}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-md shadow-blue-500/30 active:scale-95 transition-all cursor-pointer text-sm"
          >
            <Package className="w-4 h-4" />
            <span>{t.enterSituation}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  
  const reportedSituation = [
    decision?.disruptionDescription,
    form.refrigeration,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const refrigerationFailed =
    form.refrigeration === "Complete Unit Failure" ||
    /\b(refrigeration|cooling)\s+(unit|system)\s+(has\s+)?(failed|failure|stopped|not working)\b|\bcannot maintain\b|\btemperature is rising\b|\bcompressor failure\b|\breefer failure\b/.test(
      reportedSituation
    );

  const refrigerationPartial =
    form.refrigeration === "Partially Compromised";

  const vehicleBreakdown =
    /\b(vehicle|truck|engine)\s+(has\s+)?(broke down|broken down|breakdown|stopped|disabled|failed)\b|\bcannot move\b|\bmechanical failure\b/.test(
      reportedSituation
    );

  const severeWeather =
    /\b(severe monsoon|heavy rain|heavy rainfall|extreme rainfall|flooding|flooded road|poor visibility|low visibility|storm conditions|unsafe driving conditions)\b/.test(
      reportedSituation
    );

  const blockageReported =
    Boolean(decision?.roadBlockageReported) ||
    /\b(roadblock|road block|road blockage|blocked road|road is blocked|bridge closure|highway closure|road closed|traffic blockage|traffic jam|landslide)\b/.test(
      reportedSituation
    );

  const reportedFuel = Number(decision?.reportedFuelPercent);
  const formFuel = Number(form.fuel);

  const fuelValue =
    decision?.reportedFuelPercent != null &&
    Number.isFinite(reportedFuel)
      ? reportedFuel
      : form.fuel !== "" && form.fuel != null && Number.isFinite(formFuel)
        ? formFuel
        : null;

  const lowFuel =
    (fuelValue !== null && fuelValue < 35) ||
    /\b(low fuel|fuel shortage|fuel critically low|running out of fuel|insufficient fuel)\b/.test(
      reportedSituation
    );

  const batteryFailure =
    /\b(battery failure|battery failed|battery dead|battery drained|power failure|power supply failure|electrical failure)\b/.test(
      reportedSituation
    );

  const emergencyTypes = [
    refrigerationFailed || refrigerationPartial,
    vehicleBreakdown,
    blockageReported,
    severeWeather,
    lowFuel,
    batteryFailure,
  ];

  const hasMultipleEmergencies =
    emergencyTypes.filter(Boolean).length > 1;

  const rawReportedDelay =
    decision?.reportedTotalDelayHours ?? form?.delay;

  const parsedReportedDelay =
    rawReportedDelay === "" || rawReportedDelay == null
      ? null
      : Number(rawReportedDelay);

  const hasDelayRecord =
    parsedReportedDelay !== null &&
    Number.isFinite(parsedReportedDelay) &&
    parsedReportedDelay >= 0;

  const totalDelayHours = hasDelayRecord ? parsedReportedDelay : 0;

  const estimatedDelay = Number(decision?.estimatedTotalDelayHours);

  const hasAdditionalDelay =
    hasDelayRecord &&
    decision?.estimatedTotalDelayHours != null &&
    Number.isFinite(estimatedDelay) &&
    estimatedDelay > totalDelayHours;

  const delayImpactLabel =
    totalDelayHours > 5
      ? t.significant || "Significant delay"
      : t.tolerable || "Tolerable delay";

  
  const options = [
    {
      key: "continue",
      icon: Route,
      title: t.continueRoute,
      detail: [
        vehicleBreakdown && "The vehicle has a reported breakdown. Do not continue until repairs or a suitable replacement vehicle are confirmed.",
        refrigerationFailed && "Refrigeration has failed. Restore temperature control or transfer cargo to verified refrigerated storage before continuing.",
        refrigerationPartial && "Cooling is partially compromised. Confirm that the required cargo temperature can be maintained.",
        blockageReported && "A road blockage is reported. Do not enter the affected segment until safe passage is verified.",
        severeWeather && "Severe weather is reported. Confirm road conditions and driver safety before continuing.",
        lowFuel && "Fuel is insufficient or low. Verify remaining range and safe refuelling before continuing.",
        batteryFailure && "A battery or electrical failure is reported. Verify vehicle and refrigeration power systems before continuing.",
      ].filter(Boolean).join(" ") ||
        "Continue on the scheduled route only when vehicle condition, cargo temperature and road conditions are confirmed safe.",
    },
    {
      key: "fuelHold",
      icon: Route,
      title: t.fuelSafetyHold || "Secure Vehicle & Verify Fuel",
      detail: [
        lowFuel
          ? `Low fuel is reported${fuelValue !== null ? ` (${fuelValue}%)` : ""}. Verify remaining range and safe refuelling availability.`
          : "Confirm available fuel and estimated route requirements before approving a detour.",
        blockageReported && "Check whether the blockage requires a longer alternative route.",
        severeWeather && "Confirm that refuelling locations and access roads are safe.",
        vehicleBreakdown && "Keep the vehicle secured until its operating condition is assessed.",
      ].filter(Boolean).join(" "),
    },
    {
      key: "reroute",
      icon: RefreshCw,
      title: t.reroute,
      detail: [
        blockageReported && "A road obstruction is reported. Identify the affected segment and verify an alternative route.",
        severeWeather && "Check weather conditions, road closures and safe alternative corridors.",
        lowFuel && "Approve only routes feasible with verified fuel range and confirmed refuelling options.",
        vehicleBreakdown && "Rerouting is not suitable until the vehicle is repaired or a replacement vehicle is arranged.",
        batteryFailure && "Verify vehicle electrical and refrigeration systems before approving movement.",
        !blockageReported && !severeWeather && !lowFuel && !vehicleBreakdown && !batteryFailure &&
          "Consider an alternative route only when the scheduled route is unsafe or blocked and the alternative is verified.",
      ].filter(Boolean).join(" "),
    },
    {
      key: "transfer",
      icon: Truck,
      title: t.transfer,
      detail: [
        vehicleBreakdown && "The vehicle cannot move. Arrange a compatible replacement refrigerated vehicle.",
        refrigerationFailed && "Cooling has failed. Restore temperature control or arrange a suitable refrigerated replacement vehicle.",
        refrigerationPartial && "Transfer cargo if the current cooling system cannot maintain the required temperature.",
        batteryFailure && "If the electrical failure affects refrigeration or vehicle operation, verify a replacement vehicle before transfer.",
        severeWeather && "Ensure the transfer location and handling conditions are safe.",
        !vehicleBreakdown && !refrigerationFailed && !refrigerationPartial && !batteryFailure &&
          "Consider transferring cargo if the current vehicle cannot safely complete the journey. Verify replacement vehicle suitability.",
      ].filter(Boolean).join(" "),
    },
    {
      key: "coldStorage",
      icon: Warehouse,
      title: t.coldStorage,
      detail: [
        refrigerationFailed && "Prioritise suitable emergency cold storage because refrigeration has failed.",
        refrigerationPartial && "If cooling cannot maintain the required temperature, move cargo to verified cold storage.",
        severeWeather && "If severe weather makes transport unsafe, consider a suitable emergency cold hub.",
        vehicleBreakdown && "If the vehicle cannot be repaired or replaced promptly, protect cargo in verified cold storage.",
        batteryFailure && "If power failure compromises cooling, prioritise verified temperature-controlled storage.",
        blockageReported && "Check whether a safe cold-storage facility is needed while the road obstruction is resolved.",
        !refrigerationFailed && !refrigerationPartial && !severeWeather && !vehicleBreakdown && !batteryFailure && !blockageReported &&
          "Consider emergency cold storage if the vehicle or route cannot protect the cargo.",
        "Confirm facility availability, capacity and required storage temperature before diversion.",
      ].filter(Boolean).join(" "),
    },
  ];

  
  const primaryRecoveryOption = options.find(
  (option) => option.key === decision?.key
);

  const handleSpeak = () => {
    if (onSpeakText && decision) {
      const speech = [
        decision.title,
        decision.reason,
        decision.aiExplanation,
        `${t.driverActionPlan}: ${decision.driverInstruction || ""}`,
      ]
        .filter(Boolean)
        .join(". ");
      onSpeakText(speech, decision.responseLanguage || language);
    }
  };

  const temperatureUnknown =
    temperatureRisk === "Unknown" || temperatureRisk === "Unavailable";
  const localizedRiskLabel = temperatureUnknown
    ? t.notRecorded || "Not recorded"
    : temperatureRisk === "Critical"
    ? t.critical
    : temperatureRisk === "Elevated"
    ? t.elevated
    : t.controlled;
  const routeVerified =
    decision?.routeRecalculation?.status === "verified";
  const routeStatusLabel = routeVerified
    ? t.yesVerified
    : decision?.roadBlockageReported
    ? t.routeUnverified || "Reported; verify"
    : t.routeNotAssessed || "Not assessed";
  const hasUncertainties = (decision?.uncertainties?.length || 0) > 0;

  return (
    <div className="space-y-6">
      {/* Upper Grid: Recommended Recovery & Human Driver Care */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recommended Recovery Decision (2 cols) */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-700/60">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider block">
                  {t.recovery}
                </span>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {t.currentStrategy}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleSpeak}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                title={t.speakPlan}
              >
                <Volume2 className="w-3.5 h-3.5 text-blue-500" />
                <span>{t.speakPlan}</span>
              </button>
              <button
                onClick={onStopSpeaking}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                title={t.stopSpeaking || "Stop speaking"}
              >
                <span>{t.stopSpeaking || "Stop"}</span>
              </button>

              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
  <ShieldCheck className="w-3.5 h-3.5" />
  {decision?.analysisStatus || "Assessment complete"}
</span>
            </div>
          </div>

          {/* Main Strategy Headline */}
          <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/50 dark:border-blue-900/40 flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-500/30">
              <Route className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
                {decision?.urgency || t.actionRequired}
              </span>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50">
                {primaryRecoveryOption?.title || decision?.title || t.noPlan}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.routeCorridor} <strong className="font-semibold text-slate-800 dark:text-slate-100">{form.sourceDistrict} ({form.sourceTaluk})</strong> → <strong className="font-semibold text-slate-800 dark:text-slate-100">{form.destinationDistrict} ({form.destinationTaluk})</strong>
              </p>
            </div>
          </div>

          {/* Justification & Why this plan */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>{t.why}</span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
              {decision?.reason || t.noPlanText}
            </p>
          </div>

                    {/* Metric Reasons Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                {t.temperatureStatus}
              </span>
              <span className={`text-xs font-bold ${
                temperatureUnknown
                  ? "text-slate-500"
                  : temperatureRisk === "Critical"
                  ? "text-rose-600"
                  : temperatureRisk === "Elevated"
                  ? "text-amber-600"
                  : "text-emerald-600"
              }`}>
                {localizedRiskLabel}
              </span>
              <p className={`text-[10px] mt-1 leading-relaxed ${
                refrigerationFailed || refrigerationPartial
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-500 dark:text-slate-400"
              }`}>
                {refrigerationFailed
                  ? "Refrigeration failure reported; inspect immediately."
                  : refrigerationPartial
                  ? "Refrigeration partially compromised; monitor closely."
                  : "Based on recorded current and required temperatures."}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                {t.capacity}
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {t.availabilityUnverified || "Not verified"}
              </span>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Facility capacity and storage temperature need confirmation.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                {t.routeFeasible}
              </span>
              <span
                className={`text-xs font-bold ${
                  routeVerified
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-amber-600 dark:text-amber-400"
                }`}
              >
                {routeStatusLabel}
              </span>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {routeVerified
                  ? "Alternative route verification completed."
                  : blockageReported
                  ? "Reported obstruction; current route status is unconfirmed."
                  : "No route verification has been completed."}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                {t.delayImpact}
              </span>
              <span className={`text-xs font-bold ${
                !hasDelayRecord
                  ? "text-slate-500"
                  : totalDelayHours > 5
                  ? "text-amber-600"
                  : "text-slate-800 dark:text-slate-200"
              }`}>
                {!hasDelayRecord
                  ? t.notRecorded || "Not recorded"
                  : `${delayImpactLabel} (${Number(totalDelayHours.toFixed(1))} h)`}
              </span>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {hasAdditionalDelay
                  ? "Includes the additional delay reported during the emergency."
                  : "Based on the recorded shipment delay."}
              </p>
            </div>
          </div>
          

          {/* Backend Recovery Assessment */}
          {decision?.riskScore !== undefined && (
            <div className="space-y-4 p-4 rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20">

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Backend Recovery Assessment
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Risk analysis based on shipment readings and fleet policy
                  </p>
                </div>

                <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  {decision.analysisStatus}
                </span>
              </div>

              {decision.uncertainties?.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50">
                  <h4 className="text-xs font-bold text-amber-800 dark:text-amber-300 mb-2">
                    {t.uncertainties || "Information not verified"}
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                    {decision.uncertainties.map((item, index) => (
                      <li key={`${index}-${item}`}>{item}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-2">
                    {t.riskScoreKnownInputs || "Risk score reflects recorded inputs only."}
                  </p>
                </div>
              )}

              {decision.inputProvenance &&
                Object.keys(decision.inputProvenance).length > 0 && (
                  <details className="p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {t.inputSources || "Input sources"}
                    </summary>
                    <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {Object.entries(decision.inputProvenance).map(
                        ([field, source]) => (
                          <li key={field}>
                            <strong>{field.replace(/_/g, " ")}:</strong>{" "}
                            {typeof source === "string" ? source : "Unknown"}
                          </li>
                        )
                      )}
                    </ul>
                  </details>
                )}

              {/* Risk Score and Level */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

                <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Risk Score
                  </span>

                  <div className="flex items-end gap-2 mt-1">
                    <span className="text-3xl font-bold text-slate-900 dark:text-white">
                      {decision.riskScore}
                    </span>
                    <span className="text-sm text-slate-500 mb-1">
                      / 100
                    </span>
                  </div>

                  <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 mt-3 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        hasUncertainties
                          ? "bg-amber-500"
                          : decision.riskLevel === "Critical"
                          ? "bg-rose-500"
                          : decision.riskLevel === "High"
                          ? "bg-orange-500"
                          : decision.riskLevel === "Medium"
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(0, Number(decision.riskScore)))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Overall Risk Level
                  </span>

                  <p className={`text-2xl font-bold mt-2 ${
                    hasUncertainties
                      ? "text-amber-600"
                      : decision.riskLevel === "Critical"
                      ? "text-rose-600"
                      : decision.riskLevel === "High"
                      ? "text-orange-600"
                      : decision.riskLevel === "Medium"
                      ? "text-amber-600"
                      : "text-emerald-600"
                  }`}>
                    {decision.riskLevel}
                  </p>
                </div>
              </div>

              {/* Backend Status Values */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">

                <div className="p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] uppercase font-bold text-slate-400">
                    Temperature Status
                  </span>
                  <p className="text-xs font-semibold mt-2 text-slate-800 dark:text-slate-100">
                    {decision.temperatureStatus || "Not available"}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] uppercase font-bold text-slate-400">
                    Battery Status
                  </span>
                  <p className="text-xs font-semibold mt-2 text-slate-800 dark:text-slate-100">
                    {decision.batteryStatus || "Not monitored"}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] uppercase font-bold text-slate-400">
                    Estimated Total Delay
                  </span>
                  <p className="text-lg font-bold mt-1 text-slate-800 dark:text-slate-100">
                    {decision.estimatedTotalDelayHours == null
  ? "Not available"
  : `${decision.estimatedTotalDelayHours} hrs`}
                  </p>
                </div>

              </div>

              {/* Recommended Action */}
              <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-900/50">
                <h4 className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase mb-2">
                  Backend Recommended Action
                </h4>

                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                  {decision.recommendedAction || "No recommendation available"}
                </p>
              </div>

                            {/* AI-Generated Recovery Explanation */}
              {decision.aiExplanation && (
                <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                  <h4 className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase mb-2">
                    <Sparkles className="w-4 h-4 inline mr-2" />
                    {decision.aiStatus === "unavailable"
                      ? t.aiFallbackGuidance || "Deterministic fallback; AI explanation unavailable"
                      : t.aiGeneratedGuidance || "AI-generated guidance; verify before action"}
                  </h4>

                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                    {decision.aiExplanation}
                  </p>

                  {decision.aiReferenceSources?.length > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-3">
                      References: {decision.aiReferenceSources.join(", ")}
                    </p>
                  )}
                </div>
              )}

              {/* Alternative Actions */}
              {decision.alternativeActions?.length > 0 && (
                <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase mb-3">
                    Alternative Recovery Actions
                  </h4>

                  <ul className="space-y-2">
                    {decision.alternativeActions.map((action, index) => (
                      <li
                        key={index}
                        className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            </div>
          )}


{/* NetworkX + OR-Tools Recovery Depot Optimization */}
{(depotOptimizationLoading ||
  depotOptimization ||
  depotOptimizationError) && (
  <div className="mt-4 p-4 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-4">

    <div className="flex items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Recovery Depot Optimization
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Karnataka corridor routing and depot selection
        </p>
      </div>

      <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
        {depotOptimizationLoading
          ? "Optimizing..."
          : depotOptimization?.depot_required === false
          ? "Not Required"
          : depotOptimization?.selected_depot
          ? "Selected"
          : "Unavailable"}
      </span>
    </div>

    {depotOptimizationLoading && (
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Evaluating eligible cold-storage depots and route distances...
      </p>
    )}

    {depotOptimizationError && !depotOptimizationLoading && (
      <p className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
        {depotOptimizationError}
      </p>
    )}

    {depotOptimization && (() => {
      const selected = depotOptimization.selected_depot;
      const message =
        typeof depotOptimization.message === "string"
          ? depotOptimization.message
          : "No suitable depot could be verified.";

      return (
        <>
          {depotOptimization.depot_required === false ? (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-900/50">
              <h4 className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                {decision?.roadBlockageReported && !routeVerified
                  ? t.noDepotRouteHeading ||
                    "No Depot Required — Verify Route Before Proceeding"
                  : "Not Required — Continue Scheduled Route"}
              </h4>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {decision?.roadBlockageReported && !routeVerified
                  ? t.noDepotRouteDetail ||
                    "Depot intervention is not indicated. This does not verify the road; confirm current conditions before proceeding."
                  : message}
              </p>
            </div>
          ) : selected ? (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-900/50 space-y-3">

            <div className="flex items-center gap-2">
              <Warehouse className="w-5 h-5 text-indigo-500" />
              <div>
                <span className="text-[10px] uppercase font-bold text-indigo-600 dark:text-indigo-400">
                  Selected Recovery Depot
                </span>
                <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {selected.depot_name}
                </h4>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              {selected.location} · {selected.taluk}, {selected.district}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-700/50">
                <span className="text-[10px] text-slate-500 block">
                  Detour
                </span>
                <strong className="text-lg text-slate-900 dark:text-white">
                  {selected.detour_distance_km} km
                </strong>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-700/50">
                <span className="text-[10px] text-slate-500 block">
                  Available Bays
                </span>
                <strong className="text-lg text-slate-900 dark:text-white">
                  {selected.free_bays}
                </strong>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-700/50">
                <span className="text-[10px] text-slate-500 block">
                  Storage Temperature
                </span>
                <strong className="text-lg text-slate-900 dark:text-white">
                  {selected.storage_temperature}°C
                </strong>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-700/50">
                <span className="text-[10px] text-slate-500 block">
                  Temperature Difference
                </span>
                <strong className="text-lg text-slate-900 dark:text-white">
                  {selected.temperature_difference}°C
                </strong>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Optimized Route
              </h4>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {[...(selected.route_to_depot || []), ...(selected.route_after_depot || []).slice(1)]
                  .join(" → ")}
              </p>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Original route: {Array.isArray(depotOptimization.original_route)
                  ? depotOptimization.original_route.join(" → ")
                  : "Unavailable"}
                {" · "}
                Original distance: {depotOptimization.original_distance_km ?? "Unavailable"} km
                {" · "}
                Total optimized distance: {selected.total_distance_km} km
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                {selected.status}
              </span>

              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Algorithm: {typeof depotOptimization.algorithm === "string"
                  ? depotOptimization.algorithm
                  : "Unavailable"}
              </span>
            </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-900/50 space-y-2">
              <h4 className="text-sm font-bold text-amber-700 dark:text-amber-300">
                Unavailable — No Suitable Depot
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {message}
              </p>
              {Array.isArray(depotOptimization.original_route) && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Original route: {depotOptimization.original_route.join(" → ")}
                  {" · "}
                  Original distance: {depotOptimization.original_distance_km ?? "Unavailable"} km
                </p>
              )}
            </div>
          )}

          {selected && depotOptimization.eligible_depots?.length > 1 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Other Eligible Depots
              </h4>

              <div className="space-y-2">
                {depotOptimization.eligible_depots
                  .filter((depot) => depot.depot_id !== selected.depot_id)
                  .map((depot) => (
                    <div
                      key={depot.depot_id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {depot.depot_name}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {depot.taluk}, {depot.district}
                          {" · "}
                          {depot.free_bays} free bays
                        </p>
                      </div>

                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        +{depot.detour_distance_km} km
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {Array.isArray(depotOptimization.rejection_details) &&
            depotOptimization.rejection_details.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Depot Rejection Details
                </h4>
                <ul className="space-y-1">
                  {depotOptimization.rejection_details.map((rejection, index) => (
                    <li
                      key={rejection.depot_id || `${rejection.depot_name}-${index}`}
                      className="text-xs text-slate-600 dark:text-slate-300"
                    >
                      <strong>
                        {typeof rejection.depot_name === "string"
                          ? rejection.depot_name
                          : "Depot"}
                        :
                      </strong>{" "}
                      {typeof rejection.reason === "string"
                        ? rejection.reason
                        : "No rejection reason was provided."}
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {Array.isArray(depotOptimization.routing_errors) &&
            depotOptimization.routing_errors.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Routing Data Warnings
                </h4>
                <ul className="space-y-1">
                  {depotOptimization.routing_errors.map((routingError, index) => (
                    <li
                      key={`${routingError.service || "route"}-${index}`}
                      className="text-xs text-slate-600 dark:text-slate-300"
                    >
                      {typeof routingError.message === "string"
                        ? routingError.message
                        : "A routing service did not return verified data."}
                      {typeof routingError.from === "string" &&
                        typeof routingError.to === "string" &&
                        ` (${routingError.from} to ${routingError.to})`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            Distance source: {typeof depotOptimization.distance_source === "string"
              ? depotOptimization.distance_source
              : t.distanceSourceUnavailable || "Verified distance source unavailable"}
            . Traffic is not included.
          </p>
        </>
      );
    })()}
  </div>
)}


        </div>


          

        {/* Human Driver & Cargo Care Card (1 col) */}
        <div className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700/60">
              <div className="flex items-center gap-2">
                <HeartHandshake className="w-5 h-5 text-blue-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {t.driverCare}
                </h3>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                {t.driverSupportActive}
              </span>
            </div>

            {/* Driver Instructions */}
            <div className="p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                <Truck className="w-4 h-4" />
                <span>{t.driverActionPlan} ({form.vehicleId}):</span>
              </div>
              <p className="text-xs text-amber-900/80 dark:text-amber-200/80 leading-relaxed">
                {decision?.driverInstruction || t.continueRouteDetail}
              </p>
            </div>

            {/* Receiving Hub Preparation */}
            {decision?.hubInstruction && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <Warehouse className="w-4 h-4 text-blue-500" />
                <span>{t.receivingHubTask}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {decision.hubInstruction}
              </p>
            </div>
            )}

            {/* Quick Contact Actions */}
            <div className="pt-2 space-y-2">
  <button
    onClick={onCallDriver}
    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold text-xs transition-all shadow-sm shadow-blue-500/20 cursor-pointer"
  >
    <PhoneCall className="w-3.5 h-3.5" />
    <span>{t.callDriver}</span>
  </button>

  <button
    onClick={onNotifyHub}
    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-semibold text-xs transition-all cursor-pointer"
  >
    <Warehouse className="w-3.5 h-3.5" />
    <span>{t.notifyHub}</span>
  </button>

  {/* Recovery Plan Approval */}
  <button
    type="button"
    onClick={onApproveRecovery}
    disabled={approvalLoading || recoveryApproval?.status === "Approved"}
    className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-semibold text-xs transition-all ${
      recoveryApproval?.status === "Approved"
        ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 cursor-not-allowed"
        : "bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 cursor-pointer"
    } disabled:opacity-80`}
  >
    <ShieldCheck className="w-4 h-4" />
    <span>
      {approvalLoading
        ? "Approving..."
        : recoveryApproval?.status === "Approved"
        ? "Recovery Plan Approved"
        : "Approve Recovery Plan"}
    </span>
  </button>

  {recoveryApproval?.status === "Approved" && (
    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 space-y-1">
      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
        <Check className="w-3.5 h-3.5 inline mr-1" />
        Approval Confirmed
      </p>
      <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
        {recoveryApproval.recommended_action}
      </p>
      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
        {recoveryApproval.approved_at
          ? `Approved: ${new Date(recoveryApproval.approved_at).toLocaleString()}`
          : "Approval recorded"}
      </p>
    </div>
  )}
</div>
          </div>
        </div>
      </div>

      {/* Middle Grid: Interactive Leaflet Map & Operational State */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Interactive Map (2 cols) */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {t.map}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                {t.illustrativeRoute || "Illustrative corridor; not a verified road route"}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600">
  {t.liveOSM}
</span>
            </div>
          </div>

          {/* Leaflet Container */}
          <div className="relative w-full h-[320px] rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-700/80 z-0">
            <MapContainer
              center={routeCenter}
              zoom={8}
              scrollWheelZoom={false}
              className="w-full h-full"
            >
              <MapCenter center={routeCenter} />
              <TileLayer
                attribution="&copy; OpenStreetMap contributors"
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              {/* Route Polyline */}
              <Polyline
                positions={routeCoordinates}
                pathOptions={{
                  color: "#2563eb",
                  weight: 5,
                  opacity: 0.85,
                  dashArray: "8, 4",
                }}
              />

              {/* Origin Marker */}
              <CircleMarker
                center={routeCoordinates[0]}
                radius={9}
                pathOptions={{
                  color: "#2563eb",
                  fillColor: "#3b82f6",
                  fillOpacity: 0.9,
                  weight: 3,
                }}
              >
                <Popup>
                  <div className="text-xs font-sans space-y-1">
                    <strong className="text-blue-600 font-bold block">{t.originPoint}</strong>
                    <span>{form.sourceDistrict} ({form.sourceTaluk})</span>
                    <p className="text-slate-500">{form.sourceLocation}</p>
                  </div>
                </Popup>
              </CircleMarker>

              {/* Destination Marker */}
              <CircleMarker
                center={routeCoordinates[routeCoordinates.length - 1]}
                radius={9}
                pathOptions={{
                  color: "#059669",
                  fillColor: "#10b981",
                  fillOpacity: 0.9,
                  weight: 3,
                }}
              >
                <Popup>
                  <div className="text-xs font-sans space-y-1">
                    <strong className="text-emerald-600 font-bold block">{t.destinationDepot}</strong>
                    <span>{form.destinationDistrict} ({form.destinationTaluk})</span>
                    <p className="text-slate-500">{form.destinationLocation}</p>
                  </div>
                </Popup>
              </CircleMarker>

              {/* Cold Hub Markers */}
              {warehouses.map((hub) => {
                const hubName = hub.names?.[language] || hub.name;
                return (
                  <CircleMarker
                    key={hub.id}
                    center={hub.position}
                    radius={7}
                    pathOptions={{
                      color: selectedWarehouse === hub.id ? "#d97706" : "#64748b",
                      fillColor: selectedWarehouse === hub.id ? "#f59e0b" : "#94a3b8",
                      fillOpacity: 0.85,
                      weight: 2,
                    }}
                    eventHandlers={{
                      click: () => setSelectedWarehouse(hub.id),
                    }}
                  >
                    <Popup>
                      <div className="text-xs font-sans space-y-1">
                        <strong className="text-amber-600 font-bold block">{hubName}</strong>
                        <p>{t.availabilityUnverified || "Availability not verified"}</p>
                      </div>
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>

            {/* Floating Quick Route Card */}
            <div className="absolute bottom-3 left-3 z-[1000] p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-md border border-slate-200/80 dark:border-slate-700/80 text-xs flex items-center gap-3">
              <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Route className="w-4 h-4" />
              </div>
              <div>
                <strong className="block text-slate-800 dark:text-slate-100 font-bold">
                  {form.sourceDistrict} → {form.destinationDistrict}
                </strong>
                <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                  {t.currentDelay}: {decision?.reportedTotalDelayHours != null ? `${decision.reportedTotalDelayHours} hrs` : form.delay === "" || form.delay == null ? "Not recorded" : `${form.delay} hrs`} | {t.fuel}: {decision?.reportedFuelPercent != null ? `${decision.reportedFuelPercent}%` : form.fuel === "" || form.fuel == null ? "Not recorded" : `${form.fuel}%`}
                </span>
              </div>
            </div>
          </div>

          {/* Warehouse Selection Bar */}
          <div className="space-y-2 pt-1">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              {t.regionalHubs}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {warehouses.map((hub) => {
                const hubName = hub.names?.[language] || hub.name;
                const hubCity = hub.cities?.[language] || hub.city;
                return (
                  <button
                    key={hub.id}
                    onClick={() => setSelectedWarehouse(hub.id)}
                    className={`p-2.5 rounded-xl text-left border text-xs transition-all cursor-pointer ${
                      selectedWarehouse === hub.id
                        ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 font-semibold"
                        : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/50 dark:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{hubCity}</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">
                        {t.availabilityUnverified || "Not verified"}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{hubName}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Operational State & Temperature Gauge (1 col) */}
        <div className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm space-y-6 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700/60">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-blue-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {t.operationalState}
                </h3>
              </div>
              <span className="text-xs font-semibold text-slate-500">
  Recorded Shipment Data
</span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                <span className="text-slate-500 dark:text-slate-400">{t.vehicleId}:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">{form.vehicleId}</span>
              </div>
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                <span className="text-slate-500 dark:text-slate-400">{t.product}:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">{form.product}</span>
              </div>
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
  <span className="text-slate-500 dark:text-slate-400">{t.temperature}:</span>
  <span className={`font-bold ${
    temperatureUnknown
      ? "text-slate-500"
      : temperatureRisk === "Critical"
      ? "text-rose-600"
      : temperatureRisk === "Elevated"
      ? "text-amber-600"
      : "text-emerald-600"
  }`}>
    {temperatureUnknown
      ? t.notRecorded || "Not recorded"
      : `${form.currentTemp}°C (${t.targetLabel} ${form.requiredTemp}°C)`}
  </span>
</div>
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
  <span className="text-slate-500 dark:text-slate-400">{t.currentDelay}:</span>
  <span className="font-semibold text-slate-800 dark:text-slate-100">
    {decision?.reportedTotalDelayHours != null
  ? `${decision.reportedTotalDelayHours} hrs`
  : form.delay === "" || form.delay == null
    ? "Not recorded"
    : `${form.delay} hrs`}
  </span>
</div>
              <div className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                <span className="text-slate-500 dark:text-slate-400">{t.fuel}:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {decision?.reportedFuelPercent != null
  ? `${decision.reportedFuelPercent}%`
  : form.fuel === "" || form.fuel == null
    ? t.notRecorded || "Not recorded"
    : `${form.fuel}%`}
                </span>
              </div>
            </div>

            {/* Human Temperature Visualizer */}
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">{t.temperatureStatus}</span>
                <span className={`font-bold ${
  temperatureUnknown
    ? "text-slate-500"
    : temperatureRisk === "Critical"
    ? "text-rose-600"
    : temperatureRisk === "Elevated"
    ? "text-amber-600"
    : "text-emerald-600"
}`}>
  {localizedRiskLabel}
</span>
              </div>

              {/* Visual Bar */}
              <div className="h-3 w-full bg-slate-100 dark:bg-slate-700/60 rounded-full overflow-hidden p-0.5">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    temperatureUnknown
                      ? "bg-slate-300 dark:bg-slate-600"
                      : temperatureRisk === "Critical"
                      ? "bg-rose-500"
                      : temperatureRisk === "Elevated"
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(15, ((Number(form.currentTemp) + 30) / 35) * 100)
                    )}%`,
                  }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] text-slate-400 font-medium">
                <span>{t.deepFreeze}</span>
                <span className="font-bold text-blue-500">{form.requiredTemp}°C {t.targetLabel}</span>
                <span>{t.chilled}</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => navigate("simulation")}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <span>{t.openScenarioTester}</span>
          </button>
        </div>
      </div>

            {/* General Recovery Possibilities */}
      <div className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <Route className="w-4 h-4 text-blue-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            General Recovery Possibilities
          </h3>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
           These explanations consider the reported shipment situation.
          They describe possible actions, not confirmed decisions.
          Follow the Backend Recommended Action and verify route conditions,
          vehicle availability and facility capacity before taking action.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {options.map((opt) => {
            const Icon = opt.icon;

            return (
              <div
                key={opt.key}
                className="p-4 rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/40 dark:bg-slate-800/40"
              >
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 mb-2">
                  <Icon className="w-4 h-4" />
                </div>

                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 mb-1">
                  {opt.title}
                </h4>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {opt.detail}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
