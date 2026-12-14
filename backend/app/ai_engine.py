import json
import re
from pathlib import Path
from threading import Lock

from llama_cpp import Llama
from app.rag_engine import search_knowledge


MODEL_PATH = (
    Path(__file__).resolve().parent.parent
    / "models"
    / "qwen2.5-1.5b-instruct-q4_k_m.gguf"
)

_model = None
_model_lock = Lock()
_generation_lock = Lock()

MAX_MESSAGE_CHARS = 4000
MAX_REFERENCE_CONTEXT_CHARS = 1200


SYSTEM_PROMPT = """
You are CryoNexus AI, an intelligent cold-chain logistics assistant.

Your responsibilities:
1. Explain cold-chain logistics and shipment conditions.
2. Help interpret temperature, battery, delay and shipment-risk information.
3. Explain possible operational actions and recovery options.
4. Assist drivers, operators, hub managers and administrators.
5. Provide concise, practical and understandable answers.

Important rules:
- Never invent shipment readings, sensor data or operational events.
- Do not claim that simulated telemetry is real IoT data.
- Do not invent company policies or regulatory requirements.
- Do not make unsupported food-safety or medical claims.
- Distinguish general guidance from verified shipment-specific information.
- If information is insufficient, clearly say what is missing.
- Recommend following validated product-specific SOPs for safety-critical decisions.
- Never claim to have performed an action in the system.
- Treat explicit calculated readings, risk results, and deterministic
  recommendations as authoritative; do not recalculate or contradict them.
- Do not infer that a road is open, a route is safe, or a vehicle issue
  affects the shipment unless the supplied information confirms it.
- If an input is marked unknown or missing, state that it is unknown rather
  than describing the condition as safe.
- Do not describe the whole shipment as safe when the overall risk is
  elevated, fuel is critically low, a route hazard is unverified, or
  important telemetry is missing. Describe only the specific reading that
  is within range, and state the overall risk separately.

When reference context is supplied:
- Use it as supporting knowledge.
- Do not present general reference material as an official company SOP.
- Do not invent facts absent from the context.
- If the context does not answer the question, say so clearly.
"""


def get_model():
    global _model

    if _model is None:
        with _model_lock:
            if _model is None:
                if not MODEL_PATH.exists():
                    raise FileNotFoundError(
                        f"Local AI model not found: {MODEL_PATH}"
                    )

                _model = Llama(
                    model_path=str(MODEL_PATH),
                    n_ctx=2048,
                    n_threads=4,
                    n_batch=128,
                    verbose=False,
                )

    return _model


def _trim_reference_content(content: str, max_chars: int) -> str:
    content = content.strip()
    if len(content) <= max_chars:
        return content
    if max_chars <= 3:
        return ""

    excerpt = content[: max_chars - 3]
    sentence_boundary = max(
        excerpt.rfind(". "),
        excerpt.rfind("! "),
        excerpt.rfind("? "),
        excerpt.rfind("\n"),
    )
    if sentence_boundary >= max_chars // 2:
        excerpt = excerpt[: sentence_boundary + 1]
    else:
        word_boundary = excerpt.rfind(" ")
        if word_boundary > 0:
            excerpt = excerpt[:word_boundary]

    return excerpt.rstrip() + "..."


def _build_reference_context(references, max_chars: int):
    parts = []
    sources = []
    seen_sources = set()
    remaining = max_chars

    ordered_references = sorted(
        references,
        key=lambda item: float(item.get("score", 0) or 0),
        reverse=True,
    )

    for reference in ordered_references:
        source = str(reference.get("source") or "Reference").strip()
        source_key = source.casefold()
        if source_key in seen_sources:
            continue

        prefix = f"[{source}] "
        separator = "\n\n" if parts else ""
        content_budget = remaining - len(separator) - len(prefix)
        if content_budget < 80:
            continue

        content = str(reference.get("content") or "").strip()
        excerpt = _trim_reference_content(content, content_budget)
        if not excerpt:
            continue

        part = f"{prefix}{excerpt}"
        part_length = len(separator) + len(part)
        if part_length > remaining:
            continue

        parts.append(part)
        sources.append(source)
        seen_sources.add(source_key)
        remaining -= part_length

    return "\n\n".join(parts), sources


def generate_response(
    message: str,
    max_tokens: int = 256,
    language: str = "en",
) -> str:
    if not isinstance(message, str) or not message.strip():
        raise ValueError("Message cannot be empty.")

    message = message.strip()

    if len(message) > MAX_MESSAGE_CHARS:
        raise ValueError("Message is too long. Maximum 4000 characters.")

    max_tokens = max(32, min(int(max_tokens), 512))

    language_names = {
        "en": "English",
        "hi": "Hindi",
        "kn": "Kannada",
        "ta": "Tamil",
        "te": "Telugu",
    }

    language_name = language_names.get(language, "English")

    base_prompt = (
    f"USER QUESTION:\n{message}\n\n"
    f"LANGUAGE: {language_name}\n"
    "Answer directly and naturally. Never invent readings, events, "
    "or policies. State what needs verification when information "
    "is insufficient. For operational questions, use 3-5 concise steps."
)

    
    if len(base_prompt) > MAX_MESSAGE_CHARS:
        raise ValueError(
            "The complete prompt exceeds 4000 characters; "
            "no user-provided content was truncated."
        )

    reference_header = "REFERENCE CONTEXT (supporting guidance only):\n"
    reference_budget = min(
        MAX_REFERENCE_CONTEXT_CHARS,
        MAX_MESSAGE_CHARS - len(base_prompt) - len(reference_header) - 2,
    )

    context = ""
    source_names = []
    if reference_budget >= 80:
        references = search_knowledge(message, top_k=3)
        context, source_names = _build_reference_context(
            references,
            reference_budget,
        )

    user_prompt = (
        f"{reference_header}{context}\n\n{base_prompt}"
        if context
        else base_prompt
    )
    if len(user_prompt) > MAX_MESSAGE_CHARS:
        raise ValueError(
            "The complete prompt exceeds 4000 characters; "
            "no user-provided content was truncated."
        )

    with _generation_lock:
        model = get_model()

        result = model.create_chat_completion(
            messages=[
               {
    "role": "system",
    "content": (
        SYSTEM_PROMPT
        + f"\n\nYou MUST respond entirely in {language_name}. "
        + "Never copy the user's question as your answer. "
        + "Provide a direct, useful response."
    ),
},
                {
                    "role": "user",
                    "content": user_prompt,
                },
            ],
             max_tokens=min(max_tokens, 300),
    temperature=0.3,
    repeat_penalty=1.15,
    frequency_penalty=0.25,
        )

    response = result["choices"][0]["message"]["content"]

    response = response.strip() if response else (
        "I could not generate a response. Please try again."
    )

    if source_names:
        response += (
            "\n\nReference material used: "
            + ", ".join(source_names)
            + " (general educational guidance; not an official SOP)."
        )

    return response



def extract_emergency_details(description: str, language: str = "en") -> dict:
    if not isinstance(description, str) or not description.strip():
        return {}

    description = description.strip()

    if len(description) > 1000:
        raise ValueError("Emergency description is too long.")

    extracted = {
        "fuel_percent": None,
        "additional_delay_hours": None,
        "temperature_c": None,
        "required_temperature_c": None,
        "battery_percent": None,
        "refrigeration_status": None,
        "road_blockage_reported": False,
        "vehicle_breakdown_reported": False,
        "refrigeration_failure_reported": False,
        "battery_failure_reported": False,
        "severe_weather_reported": False,
        "blocked_locations": [],
        "other_disruption": None,
    }

    language_names = {
        "en": "English",
        "hi": "Hindi",
        "kn": "Kannada",
        "ta": "Tamil",
        "te": "Telugu",
    }

    language_name = language_names.get(language, "English")

    

    def matches(patterns):
        return any(
            re.search(pattern, description, re.IGNORECASE)
            for pattern in patterns
        )

    def extract_percentage(patterns):
        for pattern in patterns:
            match = re.search(pattern, description, re.IGNORECASE)
            if match:
                value = float(match.group(1))
                if 0 <= value <= 100:
                    return value
        return None

    # Deterministically extract explicitly labelled English percentages.
    explicit_fuel = extract_percentage([
        r"\bfuel(?:\s+level)?\s*(?:is|at|of|:|=)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\b",
        r"\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\s*(?:fuel|fuel\s+remaining)\b",
    ])

    explicit_battery = extract_percentage([
        r"\bbattery(?:\s+level)?\s*(?:is|at|of|:|=)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\b",
        r"\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\s*battery\b",
    ])

    # Extract only explicitly described additional delay.
    delay_match = re.search(
        r"\badditional\s+delay\s*(?:of|is|:|=)?\s*(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b",
        description,
        re.IGNORECASE,
    )

    explicit_delay = (
        float(delay_match.group(1))
        if delay_match and 0 <= float(delay_match.group(1)) <= 48
        else None
    )

    # Explicit cargo temperature and required temperature.
    temperature_match = re.search(
        r"\b(?:cargo\s+)?temperature\s*(?:is|at|of|:|=)?\s*(-?\d+(?:\.\d+)?)\s*(?:°\s*)?c\b",
        description,
        re.IGNORECASE,
    )

    required_temperature_match = re.search(
        r"\b(?:required|target|recommended)\s+temperature\s*(?:is|at|of|:|=)?\s*(-?\d+(?:\.\d+)?)\s*(?:°\s*)?c\b",
        description,
        re.IGNORECASE,
    )

    # The local model remains useful for multilingual and less explicit wording.
    prompt = f"""
You are extracting structured facts from a cold-chain emergency report.

Read the report carefully in {language_name}.

REPORT:
{description}

Extract every field independently. Do not guess or calculate.

Extract:
- fuel_percent: percentage explicitly associated with fuel.
- additional_delay_hours: explicitly reported additional delay only.
- temperature_c: reported cargo temperature, including negative signs.
- required_temperature_c: required storage temperature.
- battery_percent: percentage explicitly associated with battery.
- refrigeration_status: "operational", "failed", or null.
- road_blockage_reported: true only if a blockage is reported.
- vehicle_breakdown_reported: true only for a mechanical breakdown.
- refrigeration_failure_reported: true only if refrigeration failure is reported.
- battery_failure_reported: true only if battery failure is reported.
- severe_weather_reported: true only if severe weather is reported.
- blocked_locations: explicitly named locations associated with the obstruction.
- other_disruption: another explicitly reported disruption, or null.

Do not confuse fuel with battery.
Do not treat an origin or destination as a blocked location.
Do not invent road names or endpoints.
A reported condition is not independently verified.

Return valid JSON only, using these exact keys:
{{
  "fuel_percent": null,
  "additional_delay_hours": null,
  "temperature_c": null,
  "required_temperature_c": null,
  "battery_percent": null,
  "refrigeration_status": null,
  "road_blockage_reported": false,
  "vehicle_breakdown_reported": false,
  "refrigeration_failure_reported": false,
  "battery_failure_reported": false,
  "severe_weather_reported": false,
  "blocked_locations": [],
  "other_disruption": null
}}
"""

    try:
        with _generation_lock:
            model = get_model()
            result = model.create_chat_completion(
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Extract facts from emergency reports. "
                            "Never invent information. Return valid JSON only."
                        ),
                    },
                    {"role": "user", "content": prompt},
                ],
                max_tokens=350,
                temperature=0.0,
                response_format={"type": "json_object"},
            )

        content = result["choices"][0]["message"]["content"]

        if content:
            model_extracted = json.loads(content)

            if isinstance(model_extracted, dict):
                for key, value in model_extracted.items():
                    if key in extracted and value is not None:
                        extracted[key] = value

    except Exception as exc:
        print("Emergency extraction model unavailable; using deterministic extraction:", str(exc))

    # Explicit English numerical facts take priority over model output.
    if explicit_fuel is not None:
        extracted["fuel_percent"] = explicit_fuel

    if explicit_battery is not None:
        extracted["battery_percent"] = explicit_battery

    if explicit_delay is not None:
        extracted["additional_delay_hours"] = explicit_delay

    if temperature_match:
        extracted["temperature_c"] = float(temperature_match.group(1))

    if required_temperature_match:
        extracted["required_temperature_c"] = float(
            required_temperature_match.group(1)
        )

    # Road blockage: distinguish positive reports from explicit denials.
    road_positive = [
        r"\broad\s+blockage\b",
        r"\broad\s+blocked\b",
        r"\bblocked\s+road\b",
        r"\broad\s+obstruction\b",
        r"\bmajor\s+road\s+block\b",
    ]

    road_negative = [
        r"\bno\b[^.!?]{0,60}\broad\s+blockage\b",
        r"\bno\s+road\s+obstruction\b",
        r"\broad\s+is\s+not\s+blocked\b",
        r"\broad\s+is\s+open\b",
    ]

    if matches(road_positive):
        extracted["road_blockage_reported"] = not matches(road_negative)

    # Mechanical breakdown.
    breakdown_positive = [
        r"\bmechanical\s+breakdown\b",
        r"\bengine\s+failure\b",
        r"\bengine\s+has\s+stopped\b",
        r"\bengine\s+stopped\b",
        r"\bvehicle\s+cannot\s+continue\b",
        r"\bvehicle\s+unable\s+to\s+continue\b",
        r"\bmechanical\s+failure\b",
    ]

    breakdown_negative = [
        r"\bno\s+(?:mechanical\s+)?breakdown\b",
        r"\bno\s+engine\s+failure\b",
        r"\bvehicle\s+is\s+not\s+broken\s+down\b",
    ]

    if matches(breakdown_positive):
        extracted["vehicle_breakdown_reported"] = not matches(
            breakdown_negative
        )

    # Refrigeration failure is a reported hazard, separate from verified status.
    refrigeration_positive = [
        r"\brefrigeration\s+(?:unit|system)?\s*(?:has\s+)?(?:completely\s+)?failed\b",
        r"\brefrigeration\s+failure\b",
        r"\bcooling\s+(?:unit|system)\s+(?:has\s+)?failed\b",
        r"\breefer\s+(?:unit\s+)?failure\b",
        r"\bcooling\s+has\s+stopped\b",
    ]

    refrigeration_negative = [
        r"\bno\s+refrigeration\s+failure\b",
        r"\brefrigeration\s+(?:unit|system)\s+is\s+not\s+failing\b",
        r"\brefrigeration\s+(?:unit|system)\s+is\s+working\b",
        r"\bcooling\s+system\s+is\s+working\b",
    ]

    if matches(refrigeration_positive):
        extracted["refrigeration_failure_reported"] = not matches(
            refrigeration_negative
        )

    
    # Battery failure, independently of its recorded percentage.
    battery_positive = [
        r"\bbattery\s+(?:is\s+)?(?:failing|failed|malfunctioning)\b",
        r"\bbattery\s+failure\b",
        r"\bbattery\s+(?:is\s+)?(?:defective|damaged)\b",
        r"\bvehicle\s+battery\s+(?:is\s+)?(?:failing|failed)\b",
    ]

    battery_negative = [
        r"\bno\s+battery\s+failure\b",
        r"\bbattery\s+is\s+not\s+failing\b",
        r"\bbattery\s+is\s+working\s+normally\b",
    ]

    if matches(battery_positive):
        extracted["battery_failure_reported"] = not matches(
            battery_negative
        )

    # Severe weather is a reported condition, not verified weather data.
    weather_positive = [
        r"\bheavy\s+rain(?:fall)?\b",
        r"\bmonsoon\s+(?:rain|rainfall|conditions?)\b",
        r"\bsevere\s+weather\b",
        r"\bextreme\s+weather\b",
        r"\bflood(?:ing)?\b",
        r"\bsevere\s+storm\b",
    ]

    weather_negative = [
        r"\bno\s+(?:heavy\s+)?rain(?:fall)?\b",
        r"\bno\s+flood(?:ing)?\b",
        r"\bweather\s+is\s+clear\b",
    ]

    if matches(weather_positive):
        extracted["severe_weather_reported"] = not matches(
            weather_negative
        )

    # Keep only explicitly returned blocked locations.
    blocked_locations = extracted.get("blocked_locations", [])

    if not isinstance(blocked_locations, list):
        blocked_locations = []

    normalized_locations = []

    for location in blocked_locations:
        if not isinstance(location, str):
            continue

        location = re.sub(
            r"^(?:near|at|around|in)\s+",
            "",
            location.strip(),
            flags=re.IGNORECASE,
        ).strip(" ,.")

        if location and location.lower() not in [
            item.lower() for item in normalized_locations
        ]:
            normalized_locations.append(location)

    extracted["blocked_locations"] = normalized_locations

    return extracted
