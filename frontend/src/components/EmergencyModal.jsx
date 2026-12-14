
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Radio,
  RefreshCw,
  Route,
  Truck,
  Warehouse,
  X,
} from "lucide-react";
import VoiceDictationControl from "./VoiceDictationControl";
import { hasNonNegatedMatch } from "../utils/classifyDisruption";

export default function EmergencyModal({
  t,
  open,
  onClose,
  emergencyText,
  setEmergencyText,
  replanning,
  onSubmit,
  onTranscription,
}) {
  const [voiceProcessing, setVoiceProcessing] = useState(false);

  useEffect(() => {
    if (!open) setVoiceProcessing(false);
  }, [open]);

  if (!open) return null;

  const quickIncidents = t.incidents || [];

  // Available preliminary recovery possibilities
  const recoveryOptions = [
    {
      key: "continue",
      icon: Route,
      title: t.continueRoute || "Continue Scheduled Route",
      detail:
        t.continueRouteDetail ||
        "Proceed only after verifying road conditions.",
    },
    {
  key: "fuelHold",
  icon: AlertTriangle,
  title: t.fuelSafetyHold || "Secure Vehicle & Verify Fuel",
  detail:
    t.fuelSafetyHoldDetail ||
    "Do not begin a detour until fuel range and safe refuelling options are verified.",
},
    {
      key: "reroute",
      icon: RefreshCw,
      title: t.reroute || "Evaluate Alternative Route",
      detail:
        t.rerouteDetail ||
        "Consider only after verifying the alternative route and detour.",
    },
    {
      key: "transfer",
      icon: Truck,
      title: t.transfer || "Cross-Dock / Transfer Vehicle",
      detail:
        t.transferDetail ||
        "Requires a confirmed backup vehicle and safe transfer site.",
    },
    {
      key: "coldStorage",
      icon: Warehouse,
      title: t.coldStorage || "Divert to Emergency Cold Hub",
      detail:
        t.coldStorageDetail ||
        "Requires verified depot temperature, availability and detour.",
    },
    {
      key: "weather",
      icon: AlertTriangle,
      title: t.weatherAssessment || "Weather Safety Assessment",
      detail:
        t.weatherAssessmentDetail ||
        "Review rainfall intensity, visibility, road conditions and safe driving speed before continuing.",
    },
  ];

  // Identify a preliminary recovery possibility from the emergency description
  const normalizedEmergencyText = (emergencyText || "").toLowerCase();

  let selectedRecoveryKey = null;

// Extract fuel percentage from the emergency description
const fuelMatch = normalizedEmergencyText.match(
  /\b(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s*)?fuel\b|\bfuel\b[^.]{0,40}?\b(\d{1,3}(?:\.\d+)?)\s*%/i
);

const reportedFuelPercent = fuelMatch
  ? Number(fuelMatch[1] ?? fuelMatch[2])
  : null;

// 1. Low fuel takes priority over continuing or rerouting
if (
  reportedFuelPercent !== null &&
  reportedFuelPercent >= 0 &&
  reportedFuelPercent < 35
) {
  selectedRecoveryKey = "fuelHold";
}

// 2. Refrigeration, cooling failure or cargo warming
else if (
  hasNonNegatedMatch(
    normalizedEmergencyText,
    /refrigeration failure|refrigeration unit failure|refrigeration unit has failed|cooling failure|cooling system failed|cooling system cannot maintain|cooling unit (is )?(not working|failed)|temperature rising|rapid temperature spike|cargo warming|cargo temperature rising|compressor overheat|compressor overheating|overheat alarm|cold storage required|no refrigeration|refrigerator stopped/i
  )
) {
  selectedRecoveryKey = "transfer";
}

// 3. Vehicle breakdown or transfer requirement
else if (
  hasNonNegatedMatch(
    normalizedEmergencyText,
    /vehicle breakdown|vehicle broke down|truck broke down|engine failure|engine stopped|truck breakdown|vehicle immobilized|vehicle cannot move|vehicle stopped|backup vehicle|transfer vehicle/i
  )
) {
  selectedRecoveryKey = "transfer";
}

// 4. Road blockage or traffic disruption
else if (
  hasNonNegatedMatch(
    normalizedEmergencyText,
    /roadblock|road block|road blockage|road is blocked|blocked road|blockage|obstruction|traffic jam|traffic blockage|traffic standstill|road accident|accident on (the )?road|bridge closure|highway closure|road closed|route blocked|diversion|bypass/i
  )
) {
  selectedRecoveryKey = "reroute";
}

// 5. Severe weather or reduced driving safety
else if (
  hasNonNegatedMatch(
    normalizedEmergencyText,
    /severe monsoon|heavy rain|heavy rainfall|extreme rainfall|flooding|flooded road|poor visibility|low visibility|reduced safe driving speed|safe driving speed reduced|weather warning|storm conditions/i
  )
) {
  selectedRecoveryKey = "weather";
}

  // 4. Explicit confirmation that the scheduled route is clear
  else if (
    /road is clear|route is clear|road clear|route clear|proceed on scheduled route|continue scheduled route/.test(
      normalizedEmergencyText
    )
  ) {
    selectedRecoveryKey = "continue";
  }

  const selectedRecoveryOption = recoveryOptions.find(
    (option) => option.key === selectedRecoveryKey
  );

  const SelectedRecoveryIcon = selectedRecoveryOption?.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm transition-all">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xl p-6 sm:p-8 space-y-6 animate-in fade-in zoom-in-95 duration-150">
        {replanning ? (
          /* Replanning Animated State */
          <div className="py-8 text-center space-y-6">
            <div className="w-16 h-16 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto shadow-md">
              <RefreshCw className="w-8 h-8 animate-spin" />
            </div>

            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                <Radio className="w-3.5 h-3.5 animate-pulse" />
                {t.dynamic}
              </span>
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {t.replanTitle}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                {t.replanText}
              </p>
            </div>

            <div className="max-w-xs mx-auto space-y-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>{t.replanStep1}</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>{t.replanStep2}</span>
              </div>
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{t.replanStep3}</span>
              </div>
            </div>
          </div>
        ) : (
          /* Input State */
          <>
            <div className="flex items-start justify-between pb-3 border-b border-slate-100 dark:border-slate-700/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider block">
                    {t.emergency}
                  </span>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    {t.emergencyTitle}
                  </h3>
                </div>
              </div>

              <button
                onClick={onClose}
                className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t.emergencyDescription}
            </p>

            {/* Quick incident suggestions */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                {t.commonIncidents}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {quickIncidents.map((txt, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setEmergencyText(txt)}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/60 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer text-left"
                  >
                    + {txt}
                  </button>
                ))}
              </div>
            </div>

            {/* Voice & Textarea */}
            <div className="space-y-2">
              <div className="relative">
                <textarea
                  rows="4"
                  value={emergencyText}
                  onChange={(e) => setEmergencyText(e.target.value)}
                  className="w-full p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500/50 leading-relaxed pr-12"
                  placeholder={t.emergencyPlaceholder}
                />
              </div>

              <VoiceDictationControl
                voiceLabel={t.voice}
                onStatusChange={setVoiceProcessing}
                onTranscription={onTranscription}
              />
            </div>

            {/* Relevant Recovery Possibility */}
            {selectedRecoveryOption && (
              <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/20 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Route className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Relevant Recovery Possibility
                  </h3>
                </div>

                <div className="rounded-xl border border-blue-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <SelectedRecoveryIcon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {selectedRecoveryOption.title}
                    </h4>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {selectedRecoveryOption.detail}
                  </p>
                </div>

                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 border-t border-blue-200 dark:border-blue-900/60 pt-3">
                  This is a preliminary possibility identified from the
                  reported emergency, not an approved recovery action. Follow
                  the Backend Recommended Action and verify operational
                  conditions before acting.
                </p>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                {t.cancel}
              </button>

              <button
                type="button"
                onClick={onSubmit}
                disabled={voiceProcessing}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold shadow-md shadow-rose-600/30 transition-all cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{t.submitEmergency}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
