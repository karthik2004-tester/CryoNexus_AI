import unittest

from app.route_optimizer import find_shortest_route
from app.depot_optimizer import optimize_recovery_depot


def make_edge(start, end, distance, verified=True):
    return {
        "from": start,
        "to": end,
        "distance_km": distance,
        "verified": verified,
        "provider": "OSRM",
    }


def make_depot(
    depot_id,
    name,
    taluk,
    free_bays=5,
    temperature=4.0,
    status="optimal",
):
    return {
        "id": depot_id,
        "name": name,
        "taluk": taluk,
        "location": taluk,
        "district": taluk,
        "free_bays": free_bays,
        "temp_chilled": temperature,
        "temp_deep": -20.0,
        "status": status,
    }


class RouteOptimizerTests(unittest.TestCase):

    def test_dijkstra_selects_shortest_route(self):
        edges = [
            make_edge("A", "B", 5),
            make_edge("B", "D", 5),
            make_edge("A", "D", 20),
        ]

        result = find_shortest_route("A", "D", edges)

        self.assertTrue(result["success"])
        self.assertEqual(result["algorithm"], "NetworkX Dijkstra")
        self.assertEqual(result["route"], ["A", "B", "D"])
        self.assertEqual(result["distance_km"], 10)

    def test_unverified_road_is_ignored(self):
        edges = [
            make_edge("A", "B", 5, verified=False),
            make_edge("A", "D", 20),
        ]

        result = find_shortest_route("A", "D", edges)

        self.assertTrue(result["success"])
        self.assertEqual(result["route"], ["A", "D"])
        self.assertEqual(result["distance_km"], 20)

    def test_blocked_road_is_not_used(self):
        edges = [
            make_edge("A", "B", 5),
            make_edge("B", "D", 5),
            make_edge("A", "D", 20),
        ]

        result = find_shortest_route(
            "A",
            "D",
            edges,
            blocked_roads=[("A", "B")],
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["route"], ["A", "D"])
        self.assertEqual(result["distance_km"], 20)

    def test_missing_road_data_returns_failure(self):
        result = find_shortest_route("A", "D", [])

        self.assertFalse(result["success"])
        self.assertEqual(result["status"], "origin_unavailable")

    def test_one_way_road_cannot_be_travelled_in_reverse(self):
        edges = [
            make_edge("A", "B", 10),
        ]

        result = find_shortest_route("B", "A", edges)

        self.assertFalse(result["success"])
        self.assertEqual(result["status"], "no_verified_route")


class DepotOptimizerTests(unittest.TestCase):

    def test_invalid_required_temperature_returns_controlled_error(self):
        result = optimize_recovery_depot(
            depots=[],
            origin="A",
            destination="D",
            required_temp_c=None,
            road_edges=[],
            depot_required=True,
        )

        self.assertFalse(result["success"])
        self.assertEqual(
            result["status"],
            "invalid_required_temperature",
        )

    def test_depot_not_required_skips_optimization(self):
        result = optimize_recovery_depot(
            depots=[],
            origin="A",
            destination="D",
            required_temp_c=4.0,
            road_edges=[],
            depot_required=False,
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["status"], "not_required")
        self.assertIsNone(result["selected_depot"])

    def test_ortools_selects_lowest_objective_cost_depot(self):
        edges = [
            make_edge("A", "D", 100),
            make_edge("A", "Nelamangala", 50),
            make_edge("Nelamangala", "D", 55),
            make_edge("A", "Mysuru", 60),
            make_edge("Mysuru", "D", 60),
        ]

        depots = [
            make_depot(
                "hub1",
                "Nelamangala Depot",
                "Nelamangala",
                free_bays=1,
                temperature=4.0,
            ),
            make_depot(
                "hub2",
                "Mysuru Depot",
                "Mysuru",
                free_bays=10,
                temperature=4.0,
            ),
        ]

        result = optimize_recovery_depot(
            depots=depots,
            origin="A",
            destination="D",
            required_temp_c=4.0,
            road_edges=edges,
            depot_required=True,
            max_detour_km=30,
        )

        self.assertTrue(result["success"])
        self.assertEqual(result["status"], "selected")
        self.assertEqual(
            result["selected_depot"]["depot_id"],
            "hub1",
        )
        self.assertEqual(
            result["selected_depot"]["objective_cost"],
            1500,
        )
        self.assertEqual(
            result["algorithm"],
            "NetworkX Dijkstra + OR-Tools CP-SAT",
        )

    def test_depot_with_no_free_bays_is_rejected(self):
        edges = [
            make_edge("A", "D", 100),
            make_edge("A", "Nelamangala", 50),
            make_edge("Nelamangala", "D", 55),
        ]

        depot = make_depot(
            "hub1",
            "Nelamangala Depot",
            "Nelamangala",
            free_bays=0,
        )

        result = optimize_recovery_depot(
            depots=[depot],
            origin="A",
            destination="D",
            required_temp_c=4.0,
            road_edges=edges,
            depot_required=True,
        )

        self.assertFalse(result["success"])
        self.assertEqual(result["status"], "no_suitable_depot")
        self.assertEqual(
            result["rejection_details"][0]["reason_code"],
            "no_free_bays",
        )

    def test_non_optimal_depot_is_rejected(self):
        edges = [
            make_edge("A", "D", 100),
            make_edge("A", "Kalaburagi", 50),
            make_edge("Kalaburagi", "D", 55),
        ]

        depot = make_depot(
            "hub5",
            "Kalaburagi Hub",
            "Kalaburagi",
            status="warning",
        )

        result = optimize_recovery_depot(
            depots=[depot],
            origin="A",
            destination="D",
            required_temp_c=4.0,
            road_edges=edges,
            depot_required=True,
        )

        self.assertFalse(result["success"])
        self.assertEqual(result["status"], "no_suitable_depot")
        self.assertEqual(
            result["rejection_details"][0]["reason_code"],
            "depot_status_not_optimal",
        )

    def test_temperature_mismatch_is_rejected(self):
        edges = [
            make_edge("A", "D", 100),
            make_edge("A", "Mysuru", 50),
            make_edge("Mysuru", "D", 55),
        ]

        depot = make_depot(
            "hub2",
            "Mysuru Depot",
            "Mysuru",
            temperature=7.0,
        )

        result = optimize_recovery_depot(
            depots=[depot],
            origin="A",
            destination="D",
            required_temp_c=4.0,
            road_edges=edges,
            depot_required=True,
        )

        self.assertFalse(result["success"])
        self.assertEqual(result["status"], "no_suitable_depot")
        self.assertEqual(
            result["rejection_details"][0]["reason_code"],
            "temperature_mismatch",
        )


if __name__ == "__main__":
    unittest.main()
