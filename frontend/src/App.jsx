import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock3,
  HeartHandshake,
  Package,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  Thermometer,
  Truck,
  Volume2,
  Warehouse,
} from "lucide-react";

import { LANGUAGES, TEXT } from "./data/translations";
import {
  createShipment,
  analyzeShipmentRecovery,
  createHubPreAlert,
  optimizeRecoveryDepot,
  approveRecoveryPlan,
  getRecoveryApproval,
  createDecisionHistory,
  getDecisionHistory,
  recalculateShipmentRoute,
} from "./api";
import {
  districtCoordinates,
  initialForm,
  warehouses,
} from "./data/mockData";
import karnatakaLocations from "./data/karnatakaLocations";
import { calculateRecovery } from "./utils/decisionEngine";
import {
  classifyDisruption,
  hasRouteBlockage,
} from "./utils/classifyDisruption";

import Header from "./components/Header";
import Sidebar from "./components/Sidebar";
import MetricCard from "./components/MetricCard";
import Overview from "./components/Overview";
import SituationPanel from "./components/SituationPanel";
import AnalysisPanel from "./components/AnalysisPanel";
import SimulationPanel from "./components/SimulationPanel";
import HistoryPanel from "./components/HistoryPanel";
import AIAssistant from "./components/AIAssistant";
import EmergencyModal from "./components/EmergencyModal";
import DriverCallModal from "./components/DriverCallModal";
import AuthModal from "./components/AuthModal";
import UserDashboard from "./components/UserDashboard";
import AdminDashboard from "./components/AdminDashboard";

function getRecoveryOptionKey(analysis) {
  const disruptionType = analysis?.disruption_type;
    // Protect cargo first when refrigeration has completely failed.
  if (
    analysis?.refrigeration_status === "Complete refrigeration failure"
  ) {
    return "transfer";
  }

  // Fuel safety takes priority over continuing or rerouting.
  if (
    ["routine_monitoring", "shipment_delay", "route_blockage"].includes(
      disruptionType
    ) &&
    (
      analysis?.fuel_status === "Critically low fuel" ||
      analysis?.fuel_status === "Fuel level is low"
    )
  ) {
    return "fuelHold";
  }

  if (
    disruptionType === "routine_monitoring" ||
    disruptionType === "shipment_delay"
  ) {
    return "continue";
  }

  if (disruptionType === "route_blockage") {
    return "reroute";
  }

  if (
    disruptionType === "vehicle_breakdown" ||
    disruptionType === "battery_drop"
  ) {
    return "transfer";
  }

  if (
    disruptionType === "refrigeration_failure" ||
    disruptionType === "depot_unavailable"
  ) {
    return "coldStorage";
  }

  if (disruptionType === "temperature_rise") {
    return analysis?.temperature_status === "Temperature excursion detected"
      ? "coldStorage"
      : "continue";
  }

  return null;
}

function parseOptionalNumber(value) {
  const text = String(value ?? "").trim();
  if (!text || text === "—") return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export default function App() {
  // Theme state
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem("cryo_theme") || "light";
  });

  useEffect(() => {
    localStorage.setItem("cryo_theme", theme);

    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  // Language and role state
  const [language, setLanguage] = useState("en");
  const [operator, setOperator] = useState("manager");

  const t = TEXT[language] || TEXT.en;

  const selectedLanguage =
    LANGUAGES.find((item) => item.code === language) || LANGUAGES[0];

  // User authentication state
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem("cryo_user");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState("login");
  const [authAccountType, setAuthAccountType] = useState("user");

  // Navigation state
  const [activeView, setActiveView] = useState(() => {
    const user = (() => {
      try {
        const saved = localStorage.getItem("cryo_user");
        return saved ? JSON.parse(saved) : null;
      } catch {
        return null;
      }
    })();

    if (user?.accountType === "admin") return "admin_dashboard";
    if (user) return "user_dashboard";
    return "overview";
  });

  const [mobileMenu, setMobileMenu] = useState(false);

  // Toast notification
  const [toast, setToast] = useState("");

  const showToast = useCallback((message) => {
    setToast(message);
    window.clearTimeout(window.__cryoToast);

    window.__cryoToast = window.setTimeout(() => {
      setToast("");
    }, 3500);
  }, []);

  // Login and signup
  const handleLogin = (user) => {
    setCurrentUser(user);

    if (user.role) {
      setOperator(user.role);
    }

    localStorage.setItem("cryo_user", JSON.stringify(user));

    if (user.accountType === "admin") {
      setActiveView("admin_dashboard");
    } else {
      setActiveView("user_dashboard");
    }
  };

  const handleSignup = (user) => {
    setCurrentUser(user);

    if (user.role) {
      setOperator(user.role);
    }

    localStorage.setItem("cryo_user", JSON.stringify(user));

    if (user.accountType === "admin") {
      setActiveView("admin_dashboard");
    } else {
      setActiveView("user_dashboard");
    }
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setActiveView("overview");
    localStorage.removeItem("cryo_user");
    showToast(t.toastLogoutSuccess);
  };

  const openAuth = (mode = "login", accountType = "user") => {
    setAuthInitialMode(mode);
    setAuthAccountType(accountType);
    setAuthModalOpen(true);
  };

  // Sync operator role from user
  useEffect(() => {
    if (currentUser?.role) {
      setOperator(currentUser.role);
    }
  }, [currentUser]);

  // Shipment and situation state
  const [form, setForm] = useState(initialForm);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState(-1);
  const [hasAnalysis, setHasAnalysis] = useState(false);
  const [decision, setDecision] = useState(null);
  const [situationResponseLanguage, setSituationResponseLanguage] =
    useState(null);

  // What-if simulation state
  // Restore the last What-If Simulation after a browser refresh
const [savedSimulation] = useState(() => {
  try {
    const saved = localStorage.getItem("cryo_simulation_state");
    return saved ? JSON.parse(saved) : {};
  } catch {
    return {};
  }
});

// What-if simulation state
const [simulationTemp, setSimulationTemp] = useState(
  () => savedSimulation.simulationTemp ?? 0
);

const [simulationDelay, setSimulationDelay] = useState(
  () => savedSimulation.simulationDelay ?? 4
);

const [simulationRunning, setSimulationRunning] = useState(false);

const [simulationResult, setSimulationResult] = useState(
  () => savedSimulation.simulationResult ?? null
);

// Save simulation inputs and results whenever they change
useEffect(() => {
  localStorage.setItem(
    "cryo_simulation_state",
    JSON.stringify({
      simulationTemp,
      simulationDelay,
      simulationResult,
    })
  );
}, [simulationTemp, simulationDelay, simulationResult]);

  // Recovery approval state
  const [recoveryApproval, setRecoveryApproval] = useState(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const approvalRequestVersion = useRef(0);
  const [depotOptimization, setDepotOptimization] = useState(null);
const [depotOptimizationLoading, setDepotOptimizationLoading] =
  useState(false);
const [depotOptimizationError, setDepotOptimizationError] = useState("");

  // Emergency modal state
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [emergencyText, setEmergencyText] = useState("");
  const [emergencyResponseLanguage, setEmergencyResponseLanguage] =
    useState(null);
  const [replanning, setReplanning] = useState(false);

  // Driver call modal state
  const [driverModalOpen, setDriverModalOpen] = useState(false);

  // Decision history state
  const [decisionHistory, setDecisionHistory] = useState([]);

  // Save decision to backend history
  const saveDecisionRecord = async (
    shipmentCode,
    result,
    source = "local"
  ) => {
    try {
      if (!shipmentCode || !result) return;

      const savedRecord = await createDecisionHistory(shipmentCode, {
        decision: result.title,
        reason: result.reason,
        source,
        risk_level: result.riskLevel ?? result.risk_level ?? null,
        risk_score: result.riskScore ?? result.risk_score ?? null,
      });

      setDecisionHistory((prev) => [
        {
          id: savedRecord.id,
          shipmentCode: savedRecord.shipment_code,
          decision: savedRecord.decision,
          reason: savedRecord.reason,
          source: savedRecord.source,
          riskLevel: savedRecord.risk_level,
          riskScore: savedRecord.risk_score,
          userId: savedRecord.user_id,
          time: new Date(savedRecord.created_at).toLocaleString(),
          createdAt: savedRecord.created_at,
        },
        ...prev,
      ]);
    } catch (error) {
      console.error("Decision history save failed:", error);
      showToast("Decision generated, but history could not be saved.");
    }
  };

  // Load decision history for the logged-in user
  useEffect(() => {
    if (!currentUser) {
      setDecisionHistory([]);
      return;
    }

    let cancelled = false;

    const loadHistory = async () => {
      try {
        const records = await getDecisionHistory();

        if (!cancelled) {
          setDecisionHistory(records);
        }
      } catch (error) {
        console.error("Failed to load decision history:", error);
      }
    };

    loadHistory();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.accountType]);

  // Load recovery approval when shipment changes
  useEffect(() => {
    let cancelled = false;

    const loadApproval = async () => {
      const shipmentCode = String(form.shipmentId || "").trim();
      const requestVersion = ++approvalRequestVersion.current;

      setRecoveryApproval(null);

      if (!shipmentCode) return;

      try {
        const approval = await getRecoveryApproval(shipmentCode);

        if (
          !cancelled &&
          requestVersion === approvalRequestVersion.current
        ) {
          setRecoveryApproval(approval);
        }
      } catch (error) {
        console.error("Could not load recovery approval:", error);
      }
    };

    loadApproval();

    return () => {
      cancelled = true;
    };
  }, [form.shipmentId]);

  // Recalculate localized decision text without losing backend results
  useEffect(() => {
    if (hasAnalysis) {
      setDecision((previous) => {
        const localDecision = calculateRecovery(form, language);

        if (previous?.riskScore === undefined) {
          return localDecision;
        }

        return {
          ...localDecision,
          ...previous,
          title: previous.title,
          reason: previous.reason,
          riskScore: previous.riskScore,
          riskLevel: previous.riskLevel,
          recommendedAction: previous.recommendedAction,
          alternativeActions: previous.alternativeActions,
          temperatureStatus: previous.temperatureStatus,
          batteryStatus: previous.batteryStatus,
          estimatedTotalDelayHours: previous.estimatedTotalDelayHours,
          analysisStatus: previous.analysisStatus,
            aiExplanation: previous.aiExplanation,
            aiStatus: previous.aiStatus,
            aiReferenceSources: previous.aiReferenceSources,
        };
      });
    }
  }, [language]);

  // Selected cold hub
  const [selectedWarehouse, setSelectedWarehouse] = useState("B");

  // Quick select shipment from User Dashboard
  const handleSelectShipment = (shipment) => {
    console.log("Selected shipment:", shipment);

    const updated = {
      ...form,
      shipmentId: shipment.id,
      product: shipment.product,
      cargoCategory: shipment.category || form.cargoCategory,
      sourceDistrict: shipment.originDistrict || "",
      sourceTaluk: shipment.originTaluk || "",
      sourceLocation: shipment.originLocation || "",
      destinationDistrict: shipment.destinationDistrict || "",
      destinationTaluk: shipment.destinationTaluk || "",
      destinationLocation: shipment.destinationLocation || "",
      currentTemp: shipment.temp ?? "",
      requiredTemp: shipment.targetTemp ?? "",
      fuel: shipment.fuel ?? "",
      delay: shipment.delay ?? "",
      refrigeration: shipment.refrigeration || "",
      disruption: shipment.disruption || "",
      vehicleId: shipment.vehicleId || form.vehicleId,
      driverName: shipment.driver || form.driverName,
      distanceKm: shipment.distanceKm ?? null,
    };

    setForm(updated);
    setHasAnalysis(false);
    setDecision(null);
    approvalRequestVersion.current += 1;
    setRecoveryApproval(null);

    setSimulationTemp(
      shipment.temp !== null && shipment.temp !== undefined
        ? Number(shipment.temp)
        : 0
    );

    setSimulationResult(null);
setDepotOptimization(null);
setDepotOptimizationError("");
setDepotOptimizationLoading(false);

    setActiveView("overview");
    showToast(`Loaded shipment ${shipment.id} for recovery analysis.`);
  };

  
  // Sync shipment data with the top metric strip
  const handleShipmentDataLoaded = (shipment) => {
    console.log("APP CALLBACK FUNCTION EXECUTED", shipment);

    // Check whether the selected shipment has actually changed.
    const shipmentChanged = form.shipmentId !== shipment.id;

    setForm((prev) => ({
      ...prev,
      shipmentId: shipment.id,
      product: shipment.product,
      cargoCategory: shipment.category || prev.cargoCategory,
      sourceDistrict: shipment.originDistrict || "",
      sourceTaluk: shipment.originTaluk || "",
      sourceLocation: shipment.originLocation || "",
      destinationDistrict: shipment.destinationDistrict || "",
      destinationTaluk: shipment.destinationTaluk || "",
      destinationLocation: shipment.destinationLocation || "",
      currentTemp: shipment.temp ?? "",
      requiredTemp: shipment.targetTemp ?? "",
      fuel: shipment.fuel ?? prev.fuel,
      delay: shipment.delay ?? "",
      refrigeration: shipment.refrigeration || prev.refrigeration,
      disruption: shipment.disruption || "",
      vehicleId: shipment.vehicleId || prev.vehicleId,
      driverName: shipment.driver || prev.driverName,
    }));

    // Reset simulation only when a different shipment is loaded.
    if (shipmentChanged) {
      setHasAnalysis(false);
      setDecision(null);
      approvalRequestVersion.current += 1;
      setRecoveryApproval(null);
      setSimulationTemp(
        shipment.temp !== null && shipment.temp !== undefined
          ? Number(shipment.temp)
          : 0
      );

      setSimulationResult(null);
      setDepotOptimization(null);
      setDepotOptimizationError("");
      setDepotOptimizationLoading(false);
    }
  };

  

  // Load latest form changes
  const updateForm = (key, value) => {
    console.log("FORM FIELD UPDATED:", key, "=", value);
    invalidateAnalysis();

    setForm((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const invalidateAnalysis = () => {
    setHasAnalysis(false);
    setDecision(null);
    setAnalysisStep(-1);
    setDepotOptimization(null);
    setDepotOptimizationError("");
    setDepotOptimizationLoading(false);
    approvalRequestVersion.current += 1;
    setRecoveryApproval(null);
  };

  // Text-to-speech
  const speakText = (textToSpeak, speechLanguageCode = language) => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();

      const speechLanguage =
        LANGUAGES.find((item) => item.code === speechLanguageCode) ||
        selectedLanguage;
      const utterance = new SpeechSynthesisUtterance(textToSpeak);
      utterance.lang = speechLanguage.speech || "en-IN";
      utterance.rate = 0.95;

      const voices = window.speechSynthesis.getVoices();
      const voice =
        voices.find(
          (item) =>
            item.lang.toLowerCase() === utterance.lang.toLowerCase()
        ) ||
        voices.find((item) =>
          item.lang.toLowerCase().startsWith(speechLanguage.code)
        );
      if (voice) utterance.voice = voice;

      window.speechSynthesis.speak(utterance);
      showToast(t.toastReadingAloud);
    } else {
      showToast(t.toastTtsUnsupported);
    }
  };

  const stopSpeaking = () => {
    window.speechSynthesis?.cancel();
  };
  // Geographic calculations
  const sourceDistricts = Object.keys(karnatakaLocations || {});
  const sourceTaluks = karnatakaLocations?.[form.sourceDistrict] || [];
  const destinationTaluks =
    karnatakaLocations?.[form.destinationDistrict] || [];

  const changeDistrict = (type, value) => {
    const taluks = karnatakaLocations?.[value] || [];

    if (type === "source") {
      invalidateAnalysis();
      setForm((prev) => ({
        ...prev,
        sourceDistrict: value,
        sourceTaluk: taluks[0] || "",
      }));
    } else {
      invalidateAnalysis();
      setForm((prev) => ({
        ...prev,
        destinationDistrict: value,
        destinationTaluk: taluks[0] || "",
      }));
    }
  };

  // Save shipment to backend
  const handleSaveShipment = async () => {
    const shipmentCode = String(form.shipmentId ?? "").trim();
    const product = String(form.product ?? "").trim();

    const currentTempText = String(form.currentTemp ?? "").trim();
    const requiredTempText = String(form.requiredTemp ?? "").trim();

    const currentTemp =
      currentTempText === "" ? Number.NaN : Number(currentTempText);

    const requiredTemp =
      requiredTempText === "" ? Number.NaN : Number(requiredTempText);

    const parseOptionalNumber = (value) => {
      const text = String(value ?? "").trim();

      if (!text || text === "—") return null;

      const number = Number(text);
      return Number.isFinite(number) ? number : Number.NaN;
    };

    const quantityKg = parseOptionalNumber(form.quantity);
    const fuelLevelPercent = parseOptionalNumber(form.fuel);
    const estimatedDelayHours = parseOptionalNumber(form.delay);

    if (
      !shipmentCode ||
      !product ||
      !Number.isFinite(currentTemp) ||
      !Number.isFinite(requiredTemp)
    ) {
      showToast("Enter a shipment ID, product, and valid temperatures.");
      return;
    }

    if (
      Number.isNaN(quantityKg) ||
      Number.isNaN(fuelLevelPercent) ||
      Number.isNaN(estimatedDelayHours) ||
      (quantityKg !== null && quantityKg <= 0) ||
      (fuelLevelPercent !== null &&
        (fuelLevelPercent < 0 || fuelLevelPercent > 100)) ||
      (estimatedDelayHours !== null && estimatedDelayHours < 0)
    ) {
      showToast("Check quantity, fuel level, and delay values.");
      return;
    }

    const rawVehicle = form.vehicleId?.trim() || "";
    const driverMatch = rawVehicle.match(/\(Driver:\s*([^)]+)\)/i);

    const vehicleId = rawVehicle
      .replace(/\s*\(Driver:\s*[^)]+\)/i, "")
      .trim();

    try {
      const savedShipment = await createShipment({
        shipment_code: shipmentCode,
        product,
        current_temp_c: currentTemp,
        required_temp_c: requiredTemp,
        status: "active",
        vehicle_id: vehicleId || null,
        driver_name: driverMatch?.[1]?.trim() || null,
        product_category: form.productCategory || null,
        quantity_kg: quantityKg,
        fuel_level_percent: fuelLevelPercent,
        estimated_delay_hours: estimatedDelayHours,
        refrigeration_status: form.refrigeration || null,
        origin_district: form.sourceDistrict || null,
        origin_taluk: form.sourceTaluk || null,
        origin_location: form.sourceLocation || null,
        destination_district: form.destinationDistrict || null,
        destination_taluk: form.destinationTaluk || null,
        destination_location: form.destinationLocation || null,
        disruption_description: form.disruption?.trim() || null,
      });

      showToast(`Shipment ${savedShipment.shipment_code} saved.`);
      setActiveView("user_dashboard");
    } catch (error) {
      if (error.response?.status === 401) {
        showToast("Please sign in again before saving a shipment.");
      } else if (error.response?.status === 409) {
        showToast("That shipment ID already exists. Enter a different ID.");
      } else {
        showToast(
          "Could not save shipment. Check that the backend is running."
        );
      }
    }
  };

  // Temperature risk assessment
  const temperatureRisk = useMemo(() => {
    if (
      form.currentTemp === "" ||
      form.currentTemp == null ||
      form.requiredTemp === "" ||
      form.requiredTemp == null
    ) {
      return "Unknown";
    }

    const current = Number(form.currentTemp);
    const required = Number(form.requiredTemp);

    if (!Number.isFinite(current) || !Number.isFinite(required)) {
      return "Unknown";
    }

    if (current <= required) return "Controlled";
    if (current <= required + 6) return "Elevated";

    return "Critical";
  }, [form.currentTemp, form.requiredTemp]);

  // Leaflet map center and coordinates
  const routeCenter = useMemo(() => {
    const source =
      districtCoordinates[form.sourceDistrict] || districtCoordinates.Tumakuru;

    const destination =
      districtCoordinates[form.destinationDistrict] ||
      districtCoordinates["Bengaluru Urban"];

    return [
      (source[0] + destination[0]) / 2,
      (source[1] + destination[1]) / 2,
    ];
  }, [form.sourceDistrict, form.destinationDistrict]);

  const routeCoordinates = useMemo(() => {
    const source =
      districtCoordinates[form.sourceDistrict] || districtCoordinates.Tumakuru;

    const destination =
      districtCoordinates[form.destinationDistrict] ||
      districtCoordinates["Bengaluru Urban"];

    const mid = [
      (source[0] + destination[0]) / 2 + 0.12,
      (source[1] + destination[1]) / 2,
    ];

    return [source, mid, destination];
  }, [form.sourceDistrict, form.destinationDistrict]);

  // Step-by-step recovery analysis
  const startAnalysis = () => {
    if (
      !form.shipmentId ||
      !form.product ||
      !form.sourceDistrict ||
      !form.destinationDistrict
    ) {
      showToast(t.toastRequiredFields);
      setActiveView("input");
      return;
    }

    setAnalyzing(true);
    setHasAnalysis(false);
    setDecision(null);
    approvalRequestVersion.current += 1;
    setRecoveryApproval(null);
    setAnalysisStep(0);
    setActiveView("analysis");

    const totalStages = t.stages?.length || 9;
    let step = 0;

    const timer = window.setInterval(() => {
      step += 1;

      if (step < totalStages) {
        setAnalysisStep(step);
      } else {
        window.clearInterval(timer);

        window.setTimeout(async () => {
          try {
            console.log("FORM VALUES BEFORE RECOVERY:", {
              currentTemp: form.currentTemp,
              requiredTemp: form.requiredTemp,
              refrigeration: form.refrigeration,
              delay: form.delay,
              fuel: form.fuel,
            });

            const responseLanguage = LANGUAGES.some(
              (item) => item.code === situationResponseLanguage
            )
              ? situationResponseLanguage
              : language;
            const localDecision = calculateRecovery(form, responseLanguage);
            const description = String(form.disruption || "").trim();

const descriptionFuelMatch = description.match(
  /\b(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s*)?fuel\b|\bfuel\b[^.]{0,30}?\b(\d{1,3}(?:\.\d+)?)\s*%/i
);

const descriptionFuelPercent = descriptionFuelMatch
  ? Number(descriptionFuelMatch[1] ?? descriptionFuelMatch[2])
  : null;

const effectiveFuelPercent =
  descriptionFuelPercent !== null &&
  descriptionFuelPercent >= 0 &&
  descriptionFuelPercent <= 100
    ? descriptionFuelPercent
    : parseOptionalNumber(form.fuel);

const disruptionType =
  classifyDisruption(description) || "routine_monitoring";
            const analysis = await analyzeShipmentRecovery(
              form.shipmentId,
              {
                analysis_mode: "situation",
                allow_unsaved_analysis: true,
                language: responseLanguage,
                disruption_type: disruptionType,
                disruption_description:
                  description || "No disruption was reported.",
                product: form.product.trim(),
                product_category: form.productCategory || null,
                vehicle_id: form.vehicleId || null,
                driver_name: form.driverName || null,
                quantity_kg: parseOptionalNumber(form.quantity),
                origin_district: form.sourceDistrict || null,
                origin_taluk: form.sourceTaluk || null,
                origin_location: form.sourceLocation || null,
                destination_district: form.destinationDistrict || null,
                destination_taluk: form.destinationTaluk || null,
                destination_location: form.destinationLocation || null,
                additional_delay_hours: 0,
                simulated_battery_percent: null,
                simulated_temperature_c: parseOptionalNumber(form.currentTemp),
                simulated_required_temp_c: parseOptionalNumber(form.requiredTemp),
                simulated_fuel_percent: effectiveFuelPercent,
                simulated_refrigeration_status:
                  form.refrigeration || null,
                simulated_delay_hours: parseOptionalNumber(form.delay),
              }
            );

            const roadBlockageReported = hasRouteBlockage(description);
            const completedResult = {
              ...localDecision,
              key: getRecoveryOptionKey(analysis),
              urgency:
                disruptionType === "routine_monitoring"
                  ? "Routine monitoring"
                  : `${analysis.risk_level} risk assessment`,
              title: analysis.uncertainties?.length
                ? "Assessment Incomplete — Missing Data"
                : disruptionType === "routine_monitoring" &&
                  analysis.risk_score === 0
                  ? localDecision.title
                  : `${analysis.risk_level} Risk Recovery Plan`,
              reason: analysis.recommendation_reason,
              driverInstruction: analysis.recommended_action,
              hubInstruction: null,
              recommendedAction: analysis.recommended_action,
              alternativeActions: analysis.alternative_actions,
              riskLevel: analysis.risk_level,
              riskScore: analysis.risk_score,
              temperatureStatus: analysis.temperature_status,
              batteryStatus: analysis.battery_status,
              fuelStatus: analysis.fuel_status,
              refrigerationStatus: analysis.refrigeration_status,
              estimatedTotalDelayHours:
                analysis.estimated_total_delay_hours,
              analysisStatus: analysis.analysis_status,
              aiExplanation: analysis.ai_explanation,
              aiStatus: analysis.ai_status,
              aiReferenceSources: analysis.ai_reference_sources || [],
              uncertainties: analysis.uncertainties || [],
              inputProvenance: analysis.input_provenance || {},
              responseLanguage,
              disruptionDescription: description,
              disruptionType,
              additionalDelayHours: 0,
              roadBlockageReported,
              routeRecalculation: roadBlockageReported
                ? {
                    status: "avoidance_unverified",
                    message:
                      "A road obstruction was reported; its exact location and current route status are unverified.",
                  }
                : null,
            };

// Run depot optimization independently.
// A depot optimization failure must not cancel recovery analysis.
setDepotOptimization(null);
setDepotOptimizationError("");
setDepotOptimizationLoading(true);

try {
  const disruption = (form.disruption || "").toLowerCase();
  const explicitlyRequiresDepot =
    /\b(?:recovery\s+)?depot\s+(?:is\s+)?required\b|\bcold[- ]storage\s+(?:is\s+)?required\b/.test(disruption)
    && !/\bno\s+(?:recovery\s+)?depot\b|\bdepot\s+(?:is\s+)?not\s+required\b|\bcold[- ]storage\s+(?:is\s+)?not\s+required\b/.test(disruption);
  const depotRequired =
    ["transfer", "coldStorage"].includes(completedResult.key) ||
    explicitlyRequiresDepot;
  const depotResult = await optimizeRecoveryDepot(
    form.shipmentId,
    depotRequired
  );
  setDepotOptimization(depotResult);
} catch (depotError) {
  console.error("Depot optimization unavailable:", depotError);

  const detail = depotError.response?.data?.detail;

  setDepotOptimizationError(
    typeof detail === "string"
      ? detail
      : typeof detail?.message === "string"
      ? detail.message
      : "Depot optimization is unavailable for this shipment."
  );
} finally {
  setDepotOptimizationLoading(false);
}

setDecision(completedResult);
setHasAnalysis(true);
setAnalysisStep(totalStages - 1);
setAnalyzing(false);

saveDecisionRecord(form.shipmentId, completedResult, "local");

            setActiveView("overview");
            showToast("Recovery assessment completed.");
          } catch (error) {
            console.error("Recovery plan generation failed:", error);

            setAnalyzing(false);
            setHasAnalysis(false);
            setAnalysisStep(-1);
            setActiveView("input");

            showToast("Recovery plan generation failed. Please try again.");
          }
        }, 420);
      }
    }, 380);
  };

  // Backend-connected what-if simulation
  const runSimulation = async () => {
    if (!form.shipmentId) {
      showToast("Select a shipment before running the simulation.");
      return;
    }

    setSimulationRunning(true);
    setSimulationResult(null);

    try {
      const result = await analyzeShipmentRecovery(form.shipmentId, {
                language: language,
        disruption_type: "temperature_rise",
        disruption_description:
          "What-if simulation: evaluating a hypothetical shipment temperature and additional delivery delay.",
        additional_delay_hours: Number(simulationDelay),
        simulated_battery_percent: null,
        simulated_temperature_c: Number(simulationTemp),
      });

      setSimulationResult({
        ...result,
        isHighExposure:
          result.risk_level === "High" ||
          result.risk_level === "Critical",
      });
    } catch (error) {
      console.error("Simulation failed:", error);

      setSimulationResult({
        error:
          error.response?.data?.detail ||
          "Unable to complete the simulation. Please try again.",
      });
    } finally {
      setSimulationRunning(false);
    }
  };

  
  // Approve the currently generated recovery plan
  const handleApproveRecovery = async () => {
    const shipmentCode = String(form.shipmentId || "").trim();

    const recommendedAction = String(
      decision?.recommendedAction || decision?.title || ""
    ).trim();

    if (!shipmentCode || !recommendedAction) {
      showToast("Generate a recovery plan before approving it.");
      return;
    }

    if (recoveryApproval?.status === "Approved") {
      showToast("This recovery plan is already approved.");
      return;
    }

    // Keep the approval action within the backend's 200-character limit.
    const conciseAction =
      (recommendedAction.match(/^[\s\S]*?[.!?](?:\s|$)/)?.[0]?.trim() ||
        recommendedAction).slice(0, 200);

    // Preserve the complete generated recommendation in the approval notes.
    const approvalNotes = (
      "Approved from the CryoNexus recovery dashboard.\n\n" +
      "Full recovery recommendation: " +
      recommendedAction
    ).slice(0, 1000);

    setApprovalLoading(true);

    try {
      const approval = await approveRecoveryPlan(
        shipmentCode,
        conciseAction,
        approvalNotes
      );

      setRecoveryApproval(approval);
      showToast("Recovery plan approved successfully.");
      // Record the approval in Decision History.
await saveDecisionRecord(
  shipmentCode,
  {
    title: "Recovery Plan Approved",
    reason: `Approved recovery action: ${conciseAction}\n\nFull recommendation: ${recommendedAction}`,
    riskLevel: decision?.riskLevel ?? decision?.risk_level ?? null,
    riskScore: decision?.riskScore ?? decision?.risk_score ?? null,
  },
  "backend"
);

    } catch (error) {
      console.error("Recovery approval failed:", error);

      if (error.response?.status === 401) {
        showToast("Session expired. Please sign in again.");
      } else if (error.response?.status === 403) {
        showToast("You are not authorized to approve this shipment.");
      } else if (error.response?.status === 404) {
        showToast("Shipment not found.");
      } else {
        const detail = error.response?.data?.detail;

        const errorMessage = Array.isArray(detail)
          ? detail
              .map((item) =>
                typeof item === "object"
                  ? `${(Array.isArray(item.loc) ? item.loc : []).join(".")}: ${item.msg || "Invalid value"}`
                  : String(item)
              )
              .join("; ")
          : typeof detail === "string"
            ? detail
            : "Could not approve the recovery plan.";

        showToast(errorMessage);
      }
    } finally {
      setApprovalLoading(false);
    }
  };


  // Backend-connected emergency replanning
  const handleEmergency = async () => {
    const description = emergencyText.trim();
   
if (!description) {
  showToast("Please describe the emergency.");
  return;
}

// Add the 1000-character validation here
if (description.length > 1000) {
  showToast(
    "Emergency description is too long. Please keep it within 1000 characters."
  );
  return;
}


    const text = description.toLowerCase();
    const disruptionType = classifyDisruption(description);
    if (!disruptionType) {
      showToast(
        "Describe the disruption clearly, such as vehicle breakdown, refrigeration failure, battery drop, or route blockage."
      );
      return;
    }

    // Extract additional delay
    const delayMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)/i);

    const additionalDelay = delayMatch ? Number(delayMatch[1]) : 0;

    // Extract battery percentage
    const batteryMatch = description.match(
      /(?:reefer|vehicle)?\s*battery\D{0,20}(\d+(?:\.\d+)?)\s*%/i
    );

    const simulatedBattery = batteryMatch
      ? Number(batteryMatch[1])
      : null;

    // Extract fuel percentage from emergency description
const fuelMatch = description.match(
  /\b(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s*)?fuel\b|\bfuel\b[^.]{0,40}?\b(\d{1,3}(?:\.\d+)?)\s*%/i
);

const extractedFuel = fuelMatch
  ? Number(fuelMatch[1] ?? fuelMatch[2])
  : null;

const simulatedFuel =
  extractedFuel !== null &&
  extractedFuel >= 0 &&
  extractedFuel <= 100
    ? extractedFuel
    : parseOptionalNumber(form.fuel);

console.log("Emergency fuel extraction debug:", {
  fuelMatch,
  extractedFuel,
  savedFuel: form.fuel,
  simulatedFuel,
});  

    console.log("Battery extraction debug:", {
      description,
      batteryMatch,
      simulatedBattery,
    });

    const shipmentCode = String(form.shipmentId || "").trim();
    const recoveryLanguage = LANGUAGES.some(
      (item) => item.code === emergencyResponseLanguage
    )
      ? emergencyResponseLanguage
      : language;

    if (!shipmentCode) {
      showToast("Select or enter a valid shipment ID first.");
      return;
    }

   console.log("EMERGENCY CLASSIFICATION:", {
  description,
  disruptionType,
});

    setReplanning(true);
    setDepotOptimization(null);
    setDepotOptimizationError("");
    setDepotOptimizationLoading(true);

    try {
      const analysis = await analyzeShipmentRecovery(shipmentCode, {
        analysis_mode: "emergency",
        allow_unsaved_analysis: true,
        language: recoveryLanguage,
        disruption_type: disruptionType,
        disruption_description: description,
        product: form.product || null,
        product_category: form.productCategory || null,
        vehicle_id: form.vehicleId || null,
        driver_name: form.driverName || null,
        origin_district: form.sourceDistrict || null,
        origin_taluk: form.sourceTaluk || null,
        origin_location: form.sourceLocation || null,
        destination_district: form.destinationDistrict || null,
        destination_taluk: form.destinationTaluk || null,
        destination_location: form.destinationLocation || null,
        additional_delay_hours: additionalDelay,
        simulated_battery_percent: simulatedBattery,
        simulated_temperature_c:
          parseOptionalNumber(form.currentTemp),
        simulated_required_temp_c:
          parseOptionalNumber(form.requiredTemp),
        simulated_fuel_percent:
  simulatedFuel,
        simulated_refrigeration_status:
          form.refrigeration || null,
        simulated_delay_hours:
          parseOptionalNumber(form.delay),
      });

      // Recalculate only when an obstruction is reported and both segment
      // endpoints can be identified from the operator's description.
      // The blocked road must be identifiable in the description.
      const roadBlockageReported = hasRouteBlockage(description);
      let routeRecalculation = roadBlockageReported
        ? {
            status: "avoidance_unverified",
            message:
              "A road obstruction was reported; its exact location and current route status are unverified.",
          }
        : null;
      let routeSummary = "";

      if (roadBlockageReported) {
        const betweenMatch = description.match(
          /(?:between|from)\s+([A-Za-z][A-Za-z .'-]{1,40}?)\s+(?:and|to)\s+([A-Za-z][A-Za-z .'-]{1,40}?)(?=\s+(?:highway|road|route|stretch|section)\b|[,.;]|$)/i
        );

        const blockedRoadMatch = betweenMatch;

        if (blockedRoadMatch) {
          const blockedRoadStart = blockedRoadMatch[1].trim();
          const blockedRoadEnd = blockedRoadMatch[2].trim();
          const normalizeLocation = (value) =>
            String(value || "").trim().toLowerCase();
          const originNames = [
            normalizeLocation(form.sourceDistrict),
            normalizeLocation(form.sourceTaluk),
          ];
          const destinationNames = [
            normalizeLocation(form.destinationDistrict),
            normalizeLocation(form.destinationTaluk),
          ];
          const startName = normalizeLocation(blockedRoadStart);
          const endName = normalizeLocation(blockedRoadEnd);
          const isWholeShipmentCorridor =
            (originNames.includes(startName) &&
              destinationNames.includes(endName)) ||
            (destinationNames.includes(startName) &&
              originNames.includes(endName));

          if (isWholeShipmentCorridor) {
            routeSummary =
              "Route recalculation was not performed because only the full shipment corridor was identified. Provide verified landmarks at both ends of the blocked road segment.";
          } else try {
            routeRecalculation = await recalculateShipmentRoute(
              shipmentCode,
              blockedRoadStart,
              blockedRoadEnd
            );

            const originalDistance =
              routeRecalculation.original_distance_km;

            const alternativeDistance =
              routeRecalculation.alternative_distance_km;

            const detourDistance =
              routeRecalculation.detour_distance_km;

            routeSummary = [
              "Route recalculation: " +
                (routeRecalculation.message || routeRecalculation.status),

              originalDistance != null
                ? `Original road distance: ${originalDistance} km`
                : null,

              alternativeDistance != null
                ? `Alternative road distance: ${alternativeDistance} km`
                : null,

              detourDistance != null
                ? `Calculated detour: ${detourDistance} km`
                : null,

              routeRecalculation.detour_permitted === false
                ? "Warning: Detour exceeds the configured fleet policy limit."
                : null,

              routeRecalculation.status === "avoidance_unverified"
                ? "Warning: The alternative route has not been confirmed to avoid the blocked road."
                : null,
            ]
              .filter(Boolean)
              .join("\n");
          } catch (routeError) {
            console.error("Route recalculation failed:", routeError);

            routeRecalculation = {
              status: "unavailable",
              message:
                "The route could not be recalculated; current road conditions remain unverified.",
            };
            routeSummary =
              "Route recalculation is currently unavailable. " +
              "The emergency recovery assessment was completed, but an alternative route could not be confirmed.";
          }
        } else {
          routeSummary =
            "Route recalculation was not performed because the blocked road segment could not be identified. Provide verified landmarks at both ends of the obstruction.";
        }
      }

      const updated = {
        ...form,
        disruption: `${form.disruption || ""} | ${description}`,
      };

      // Preserve dashboard decision fields and add backend assessment
      const existingDecision = calculateRecovery(updated, recoveryLanguage);

      const result = {
        ...existingDecision,
        key: getRecoveryOptionKey(analysis),
        urgency:
          analysis.disruption_type === "routine_monitoring"
            ? "Routine monitoring"
            : `${analysis.risk_level} risk assessment`,
        title: analysis.uncertainties?.length
          ? "Assessment Incomplete — Missing Data"
          : `${analysis.risk_level} Risk Recovery Plan`,
        reason: [
  analysis.recommendation_reason,
  routeSummary,
]
  .filter(Boolean)
  .join("\n\n"),

routeRecalculation,
        recommendedAction: analysis.recommended_action,
        alternativeActions: analysis.alternative_actions,
        driverInstruction: analysis.recommended_action,
        hubInstruction: null,
        riskLevel: analysis.risk_level,
        riskScore: analysis.risk_score,
        temperatureStatus: analysis.temperature_status,
        batteryStatus: analysis.battery_status,
        fuelStatus: analysis.fuel_status,
        reportedFuelPercent: simulatedFuel,
        reportedTotalDelayHours: analysis.estimated_total_delay_hours,
        refrigerationStatus: analysis.refrigeration_status,
        estimatedTotalDelayHours: analysis.estimated_total_delay_hours,
        analysisStatus: analysis.analysis_status,
        aiExplanation: analysis.ai_explanation,
        aiStatus: analysis.ai_status,
        aiReferenceSources: analysis.ai_reference_sources || [],
        uncertainties: analysis.uncertainties || [],
        inputProvenance: analysis.input_provenance || {},
        responseLanguage: recoveryLanguage,
        disruptionDescription: description,
        disruptionType,
        additionalDelayHours: additionalDelay,
        roadBlockageReported,
      };

      setForm(updated);
      setDecision(result);
      setHasAnalysis(true);
      approvalRequestVersion.current += 1;
      setRecoveryApproval(null);
      setEmergencyOpen(false);

      try {
        const depotRequired = ["transfer", "coldStorage"].includes(result.key);
        const depotResult = await optimizeRecoveryDepot(
          shipmentCode,
          depotRequired
        );
        setDepotOptimization(depotResult);
      } catch (depotError) {
        console.error("Emergency depot optimization unavailable:", depotError);
        const detail = depotError.response?.data?.detail;
        setDepotOptimizationError(
          typeof detail === "string"
            ? detail
            : typeof detail?.message === "string"
            ? detail.message
            : "Depot optimization is unavailable for this shipment."
        );
      } finally {
        setDepotOptimizationLoading(false);
      }

      await saveDecisionRecord(shipmentCode, result, "backend");

      setEmergencyText("");
      setEmergencyResponseLanguage(null);
      setActiveView("overview");
      showToast("Backend recovery assessment completed successfully.");
   
    } catch (error) {
      setDepotOptimizationLoading(false);
      console.error("Recovery analysis failed:", error);
      console.error("Backend validation details:", error.response?.data);

      const detail = error.response?.data?.detail;

      const errorMessage = Array.isArray(detail)
        ? detail
            .map((item) =>
              typeof item === "object"
                ? `${(item.loc || []).join(".")}: ${item.msg || "Invalid value"}`
                : String(item)
            )
            .join("; ")
        : typeof detail === "string"
        ? detail
        : "Recovery analysis failed. Check the backend and try again.";

      if (error.response?.status === 401) {
        showToast("Session expired. Please sign in again.");
      } else if (error.response?.status === 403) {
        showToast("You are not authorized to analyze this shipment.");
      } else if (error.response?.status === 404) {
        showToast("Shipment not found. Check the shipment ID.");
      } else {
        showToast(errorMessage);
      }
    } finally {
      setReplanning(false);
    }
  };

     return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-sans transition-colors duration-200">
      {/* Top Header */}
      <Header
        t={t}
        language={language}
        setLanguage={setLanguage}
        operator={operator}
        currentUser={currentUser}
        onOpenAuth={openAuth}
        onLogout={handleLogout}
        onNavigate={setActiveView}
        theme={theme}
        toggleTheme={toggleTheme}
        onOpenEmergency={() => setEmergencyOpen(true)}
        mobileMenu={mobileMenu}
        setMobileMenu={setMobileMenu}
        onShowToast={showToast}
      />

      {/* Main Layout */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 flex gap-6">
        {/* Sidebar */}
        <Sidebar
          t={t}
          activeView={activeView}
          setActiveView={setActiveView}
          form={form}
          hasAnalysis={hasAnalysis}
          analyzing={analyzing}
          mobileMenu={mobileMenu}
          setMobileMenu={setMobileMenu}
          onCallDriver={() => setDriverModalOpen(true)}
          currentUser={currentUser}
          onOpenAuth={openAuth}
          onLogout={handleLogout}
        />

        {/* Content */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* Top Metric Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <MetricCard
              icon={<Truck className="w-4 h-4" />}
              label={t.activeShipment}
              value={form.shipmentId}
              detail={form.product}
              accent="blue"
            />

            <MetricCard
              icon={<Thermometer className="w-4 h-4" />}
              label={t.temperature}
              value={
                parseOptionalNumber(form.currentTemp) === null
                  ? t.notRecorded
                  : `${form.currentTemp}°C`
              }
              detail={
                parseOptionalNumber(form.requiredTemp) === null
                  ? `${t.targetLabel} ${t.notRecorded}`
                  : `${t.targetLabel} ${form.requiredTemp}°C`
              }
              accent={
                temperatureRisk === "Unknown"
                  ? "orange"
                  : temperatureRisk === "Critical"
                    ? "rose"
                    : temperatureRisk === "Elevated"
                      ? "orange"
                      : "green"
              }
              status={
                temperatureRisk === "Unknown"
                  ? "Unknown"
                  : temperatureRisk === "Critical"
                    ? t.critical
                    : temperatureRisk === "Elevated"
                      ? t.elevated
                      : t.controlled
              }
            />

            <MetricCard
              icon={<Clock3 className="w-4 h-4" />}
              label={t.currentDelay}
              value={
  decision?.reportedTotalDelayHours != null
    ? `${decision.reportedTotalDelayHours} hrs`
    : parseOptionalNumber(form.delay) === null
      ? t.notRecorded
      : `${form.delay} hrs`
}
detail={
  (decision?.reportedTotalDelayHours != null
    ? Number(decision.reportedTotalDelayHours)
    : Number(form.delay)) > 5
      ? t.significantJam
      : "Reported delay under 5 hours"
}
              accent="purple"
            />

            <MetricCard
              icon={<ShieldCheck className="w-4 h-4" />}
              label={t.planStatus}
              value={hasAnalysis ? t.verified : t.awaiting}
              detail={hasAnalysis ? t.actionReady : t.awaitingInput}
              accent={hasAnalysis ? "green" : "orange"}
            />
          </div>

          {/* User Dashboard */}
          {activeView === "user_dashboard" && (
            <UserDashboard
              t={t}
              language={language}
              currentUser={currentUser}
              operator={operator}
              decision={decision}
              form={form}
              onSelectShipment={handleSelectShipment}
              onShipmentDataLoaded={handleShipmentDataLoaded}
              onCallDriver={() => setDriverModalOpen(true)}
              onShowToast={showToast}
              navigate={setActiveView}
            />
          )}

          {/* Admin Dashboard - role protected */}
          {currentUser?.accountType === "admin" &&
            activeView === "admin_dashboard" && (
              <AdminDashboard
                t={t}
                language={language}
                currentUser={currentUser}
                onShowToast={showToast}
                navigate={setActiveView}
              />
            )}

          {/* Overview */}
          {activeView === "overview" && (
            <Overview
              t={t}
              language={language}
              form={form}
              decision={decision}
              selectedWarehouse={selectedWarehouse}
              setSelectedWarehouse={setSelectedWarehouse}
              routeCenter={routeCenter}
              routeCoordinates={routeCoordinates}
              temperatureRisk={temperatureRisk}
              navigate={setActiveView}
              hasAnalysis={hasAnalysis}
              onCallDriver={() => setDriverModalOpen(true)}
              onNotifyHub={async () => {
                try {
                  const hubName =
                    depotOptimization?.selected_depot?.depot_name;

                  if (!hubName) {
                    showToast(
                      "No verified recovery depot is selected; no hub pre-alert was sent."
                    );
                    return;
                  }

                  const message = [
                    "RECEIVING HUB PRE-ALERT",
                    `Shipment: ${form.shipmentId}`,
                    `Receiving Hub: ${hubName}`,
                    `Product: ${form.product}`,
                    `Current Temperature: ${form.currentTemp}°C`,
                    `Required Temperature: ${form.requiredTemp}°C`,
                    `Estimated Delay: ${form.delay || "Not specified"} hours`,
                    `Recovery Recommendation: ${
                      decision?.title || "Pending assessment"
                    }`,
                    `Reason: ${decision?.reason || "Not available"}`,
                  ].join("\n");

                  await createHubPreAlert(form.shipmentId, message);

                  showToast(`${t.toastHubNotified} (${hubName})`);
                } catch (error) {
                  console.error("Hub pre-alert failed:", error);

                  showToast(
                    error.response?.data?.detail ||
                      "Could not create hub pre-alert."
                  );
                }
              }}
              onSpeakText={speakText}
              onStopSpeaking={stopSpeaking}
              onApproveRecovery={handleApproveRecovery}
              recoveryApproval={recoveryApproval}
              approvalLoading={approvalLoading}
              depotOptimization={depotOptimization}
              depotOptimizationLoading={depotOptimizationLoading}
              depotOptimizationError={depotOptimizationError}
            />
          )}

          {/* Situation Input */}
          {activeView === "input" && (
            <SituationPanel
              t={t}
              form={form}
              setForm={setForm}
              updateForm={updateForm}
              changeDistrict={changeDistrict}
              sourceDistricts={sourceDistricts}
              sourceTaluks={sourceTaluks}
              destinationTaluks={destinationTaluks}
              startAnalysis={startAnalysis}
              saveShipment={handleSaveShipment}
              onShowToast={showToast}
              onFormChange={invalidateAnalysis}
              onVoiceLanguageChange={setSituationResponseLanguage}
            />
          )}

          {/* Analysis */}
          {activeView === "analysis" && (
            <AnalysisPanel
              t={t}
              analysisStep={analysisStep}
              analyzing={analyzing}
            />
          )}

          {/* Simulation */}
          {activeView === "simulation" && (
            <SimulationPanel
              t={t}
              form={form}
              simulationTemp={simulationTemp}
              simulationDelay={simulationDelay}
              setSimulationTemp={setSimulationTemp}
              setSimulationDelay={setSimulationDelay}
              simulationRunning={simulationRunning}
              simulationResult={simulationResult}
              runSimulation={runSimulation}
            />
          )}

          {/* Decision History */}
          {activeView === "history" && (
            <HistoryPanel
              t={t}
              history={decisionHistory}
              onShowToast={showToast}
            />
          )}
          {/* AI Assistant */}
          {activeView === "ai_assistant" && currentUser && (
            <AIAssistant language={language} />
          )}
        </main>
      </div>

      {/* Authentication Modal */}
      <AuthModal
        t={t}
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        initialMode={authInitialMode}
        initialAccountType={authAccountType}
        onLogin={handleLogin}
        onSignup={handleSignup}
        onShowToast={showToast}
      />

      {/* Emergency Replanning Modal */}
      <EmergencyModal
        t={t}
        open={emergencyOpen}
        onClose={() => setEmergencyOpen(false)}
        emergencyText={emergencyText}
        setEmergencyText={setEmergencyText}
        replanning={replanning}
        onSubmit={handleEmergency}
        onTranscription={({ text, detectedLanguage, requestedLanguage }) => {
          setEmergencyText((previous) =>
            previous.trim() ? `${previous.trim()}\n${text}` : text
          );
          const voiceLanguage = requestedLanguage || detectedLanguage;
          setEmergencyResponseLanguage(
            LANGUAGES.some((item) => item.code === voiceLanguage)
              ? voiceLanguage
              : null
          );
        }}
      />

      {/* Driver Contact Modal */}
      <DriverCallModal
        t={t}
        open={driverModalOpen}
        onClose={() => setDriverModalOpen(false)}
        vehicleId={form.vehicleId}
        driverName={form.driverName}
        onShowToast={showToast}
      />

      {/* Toast Banner */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xl border border-slate-700/40 text-xs sm:text-sm font-semibold animate-in slide-in-from-bottom-5 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
