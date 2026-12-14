import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app import ai_engine, main
from app.schemas import RecoveryAnalysisRequest


DISRUPTION_DESCRIPTION = (
    "Major road blockage following heavy monsoon rainfall, "
    "combined with critically low fuel."
)


class RecordingModel:
    def __init__(self):
        self.messages = None

    def create_chat_completion(self, *, messages, **kwargs):
        self.messages = messages
        return {
            "choices": [
                {"message": {"content": "The deterministic assessment is unchanged."}}
            ]
        }


class EmptyDatabase:
    def scalar(self, statement):
        return None

    def get(self, model, key):
        return None


def make_recovery_request(description=DISRUPTION_DESCRIPTION):
    return RecoveryAnalysisRequest(
        shipment_code="CNX-VOICE-TEST-202",
        disruption_type="route_blockage",
        disruption_description=description,
        analysis_mode="emergency",
        allow_unsaved_analysis=True,
        product="Insulin",
        vehicle_id="TRK-KA-TEST-202",
        origin_district="Bengaluru Urban",
        origin_taluk="Bengaluru South",
        destination_district="Mysuru",
        simulated_temperature_c=-5,
        simulated_required_temp_c=-5,
        simulated_fuel_percent=18,
        simulated_delay_hours=3,
        simulated_refrigeration_status="Operational",
    )


class RecoveryPromptTests(unittest.TestCase):
    def test_recovery_analysis_route_is_registered(self):
        self.assertTrue(
            any(
                getattr(route, "path", None)
                == "/shipments/{shipment_code}/analyze-recovery"
                for route in main.app.routes
            )
        )

    def test_rag_is_budgeted_without_truncating_the_user_message(self):
        message = "x" * 3500
        references = [
            {"source": "highest.txt", "content": "a" * 1000, "score": 0.9},
            {"source": "lower.txt", "content": "b" * 1000, "score": 0.5},
            {"source": "lowest.txt", "content": "c" * 1000, "score": 0.1},
        ]
        model = RecordingModel()

        with (
            patch.object(ai_engine, "search_knowledge", return_value=references),
            patch.object(ai_engine, "get_model", return_value=model),
        ):
            response = ai_engine.generate_response(message, language="en")

        user_prompt = model.messages[1]["content"]
        self.assertLessEqual(len(user_prompt), ai_engine.MAX_MESSAGE_CHARS)
        self.assertIn(message, user_prompt)
        self.assertIn("highest.txt", response)
        self.assertNotIn("lowest.txt", response)

    def test_rag_uses_one_highest_ranked_passage_per_source(self):
        context, sources = ai_engine._build_reference_context(
            [
                {"source": "guide.txt", "content": "first passage", "score": 0.9},
                {"source": "guide.txt", "content": "duplicate passage", "score": 0.8},
                {"source": "policy.txt", "content": "another source", "score": 0.7},
            ],
            500,
        )

        self.assertEqual(context.count("[guide.txt]"), 1)
        self.assertEqual(sources, ["guide.txt", "policy.txt"])

    def test_rejects_prompt_overhead_without_dropping_user_content(self):
        message = "x" * 3990

        with (
            patch.object(ai_engine, "search_knowledge") as search,
            patch.object(ai_engine, "get_model") as get_model,
        ):
            with self.assertRaisesRegex(ValueError, "no user-provided content"):
                ai_engine.generate_response(message)

        search.assert_not_called()
        get_model.assert_not_called()

    def test_reported_scenario_keeps_readings_and_provenance_in_compact_prompt(self):
        captured = {}

        def capture_prompt(message, max_tokens=256, language="en"):
            captured["message"] = message
            return "The deterministic assessment is unchanged."

        with patch.object(main, "generate_response", side_effect=capture_prompt):
            result = main.analyze_shipment_recovery(
                "CNX-VOICE-TEST-202",
                make_recovery_request(),
                EmptyDatabase(),
                SimpleNamespace(),
            )

        prompt = json.loads(captured["message"])
        self.assertLessEqual(len(captured["message"]), ai_engine.MAX_MESSAGE_CHARS)
        self.assertEqual(result["risk_score"], 46)
        self.assertEqual(result["battery_status"], "Not monitored")
        self.assertEqual(
            prompt["operator_report"]["description"],
            DISRUPTION_DESCRIPTION,
        )
        self.assertEqual(prompt["readings"]["cargo_temperature_c"], -5)
        self.assertEqual(prompt["readings"]["fuel_percent"], 18)
        self.assertEqual(prompt["readings"]["delay_hours"], 3)
        self.assertEqual(
            prompt["readings"]["refrigeration_status"],
            "Operational",
        )
        self.assertEqual(prompt["readings"]["battery_status"], "Not monitored")
        self.assertIn("not independently verified", prompt["route_verification"])

    def test_reported_scenario_reaches_the_prompt_bounded_model_call(self):
        model = RecordingModel()

        with (
            patch.object(ai_engine, "search_knowledge", return_value=[]),
            patch.object(ai_engine, "get_model", return_value=model),
        ):
            result = main.analyze_shipment_recovery(
                "CNX-VOICE-TEST-202",
                make_recovery_request(),
                EmptyDatabase(),
                SimpleNamespace(),
            )

        user_prompt = model.messages[1]["content"]
        self.assertEqual(result["ai_status"], "generated")
        self.assertLessEqual(len(user_prompt), ai_engine.MAX_MESSAGE_CHARS)
        self.assertIn(DISRUPTION_DESCRIPTION, user_prompt)
        self.assertIn("not independently verified", user_prompt)

    def test_long_operator_description_is_preserved(self):
        description = "Reported blockage after heavy rainfall. " + ("x" * 950)
        captured = {}

        def capture_prompt(message, max_tokens=256, language="en"):
            captured["message"] = message
            return "Mock response."

        with patch.object(main, "generate_response", side_effect=capture_prompt):
            main.analyze_shipment_recovery(
                "CNX-VOICE-TEST-202",
                make_recovery_request(description),
                EmptyDatabase(),
                SimpleNamespace(),
            )

        prompt = json.loads(captured["message"])
        self.assertEqual(prompt["operator_report"]["description"], description)
        self.assertLessEqual(len(captured["message"]), ai_engine.MAX_MESSAGE_CHARS)

    def test_ai_failure_returns_scenario_specific_deterministic_fallback(self):
        with patch.object(
            main,
            "generate_response",
            side_effect=ValueError("The complete prompt exceeds 4000 characters."),
        ):
            result = main.analyze_shipment_recovery(
                "CNX-VOICE-TEST-202",
                make_recovery_request(),
                EmptyDatabase(),
                SimpleNamespace(),
            )

        fallback = result["ai_explanation"]
        self.assertEqual(result["ai_status"], "unavailable")
        self.assertIn(DISRUPTION_DESCRIPTION, fallback)
        self.assertIn("-5 °C", fallback)
        self.assertIn("18%", fallback)
        self.assertIn("3 hours", fallback)
        self.assertIn("Not monitored", fallback)
        self.assertIn("not been independently verified", fallback)
        self.assertIn("Bengaluru Urban", fallback)
        self.assertIn("Medium (46/100)", fallback)
        self.assertIn(result["recommended_action"], fallback)
        self.assertIn("verified safe refueling option", fallback)

    def test_unsupported_overall_safe_claim_is_replaced_with_fallback(self):
        with patch.object(
            main,
            "generate_response",
            return_value=(
                "The shipment is currently safe because its temperature "
                "is within range."
            ),
        ):
            result = main.analyze_shipment_recovery(
                "CNX-VOICE-TEST-202",
                make_recovery_request(),
                EmptyDatabase(),
                SimpleNamespace(),
            )

        self.assertEqual(result["ai_status"], "unavailable")
        self.assertNotIn("shipment is currently safe", result["ai_explanation"])
        self.assertIn("Critically low fuel", result["ai_explanation"])
        self.assertIn("deterministic assessment remains authoritative", result["ai_explanation"])


if __name__ == "__main__":
    unittest.main()
