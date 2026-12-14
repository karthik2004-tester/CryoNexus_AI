import math
import networkx as nx
from ortools.sat.python import cp_model

from app.route_optimizer import (
    build_karnataka_graph,
    normalize_road_pair
)


DEPOT_TALUK_GRAPH_NODES = {
    "nelamangala": "Nelamangala",
    "mysuru": "Mysuru",
    "hubballi": "Hubballi",
    "belagavi": "Belagavi",
    "kalaburagi": "Kalaburagi",
    "mangaluru": "Mangaluru",
}


def get_value(item, key, default=None):
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def get_depot_graph_node(depot):
    taluk = (
        get_value(depot, "taluk", "") or ""
    ).strip().lower()

    return DEPOT_TALUK_GRAPH_NODES.get(taluk)


def get_route(graph, origin, destination):
    try:
        route = nx.dijkstra_path(
            graph,
            origin,
            destination,
            weight="weight"
        )

        distance = nx.dijkstra_path_length(
            graph,
            origin,
            destination,
            weight="weight"
        )

        return route, float(distance)

    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return None, None


def optimize_recovery_depot(
    depots,
    origin,
    destination,
    required_temp_c,
    road_edges,
    depot_required=False,
    blocked_roads=None,
    max_detour_km=80,
    shipment_weight_kg=None,
    routing_errors=None,
):
    """
    Select a suitable recovery depot using verified OSRM road distances.

    Set depot_required=True only when the recovery assessment determines
    that a depot transfer/storage intervention is necessary.

    road_edges must contain verified OSRM road distances.
    """

    try:
        required_temperature = float(required_temp_c)

        if not math.isfinite(required_temperature):
            raise ValueError("Invalid temperature")

    except (TypeError, ValueError):
        return {
            "success": False,
            "depot_required": True,
            "status": "invalid_required_temperature",
            "selected_depot": None,
            "eligible_depots": [],
            "rejection_details": [],
            "message": "A valid required storage temperature must be provided.",
        }



    if not depot_required:
        return {
            "success": True,
            "depot_required": False,
            "status": "not_required",
            "selected_depot": None,
            "eligible_depots": [],
            "original_route": None,
            "original_distance_km": None,
            "algorithm": "Not run; depot intervention is not required",
            "distance_source": "OSRM verified road-edge distances",
            "rejection_details": [],
            "message": "Not Required — Continue Scheduled Route",
        }

    original_graph = build_karnataka_graph(
        road_edges,
        blocked_roads=[]
    )

    recovery_graph = build_karnataka_graph(
        road_edges,
        blocked_roads=blocked_roads
    )

    original_route, original_distance = get_route(
        original_graph,
        origin,
        destination
    )

    candidates = []
    rejection_details = []

    for depot in depots:
        depot_name = get_value(depot, "name", "Unknown depot")
        depot_id = get_value(depot, "id")

        graph_node = get_depot_graph_node(depot)

        def reject(reason_code, reason):
            rejection_details.append({
                "depot_id": depot_id,
                "depot_name": depot_name,
                "reason_code": reason_code,
                "reason": reason
            })

        if not graph_node:
            reject(
                "taluk_mapping_unavailable",
                "Depot taluk is not mapped to a graph node."
            )
            continue

        if graph_node not in recovery_graph:
            reject(
                "depot_graph_node_missing",
                "Depot is missing from the verified road graph."
            )
            continue

        depot_status = (
            get_value(depot, "status", "") or ""
        ).strip().lower()

        if depot_status != "optimal":
            reject(
                "depot_status_not_optimal",
                "Depot is not operational."
            )
            continue

        free_bays = get_value(depot, "free_bays", 0) or 0

        if free_bays <= 0:
            reject("no_free_bays", "No free storage bays available.")
            continue

        required_temperature = float(required_temp_c)

        if required_temperature <= 0:
            depot_temperature = get_value(depot, "temp_deep", None)
            temperature_type = "deep"
        else:
            depot_temperature = get_value(depot, "temp_chilled", None)
            temperature_type = "chilled"

        if depot_temperature is None:
            reject(
                "storage_temperature_unavailable",
                "Required storage temperature is unavailable."
            )
            continue

        try:
            depot_temperature = float(depot_temperature)
        except (TypeError, ValueError):
            reject(
                "storage_temperature_unavailable",
                "Required storage temperature is unavailable."
            )
            continue

        temperature_difference = abs(depot_temperature - required_temperature)

        if temperature_difference > 1.5:
            reject(
                "temperature_mismatch",
                f"Temperature difference {temperature_difference:.2f}°C "
                "exceeds the allowed 1.5°C."
            )
            continue

        route_to_depot, distance_to_depot = get_route(
            recovery_graph, origin, graph_node
        )

        route_after_depot, distance_after_depot = get_route(
            recovery_graph, graph_node, destination
        )

        if route_to_depot is None or route_after_depot is None:
            reject(
                "no_verified_route",
                "A verified route to or from this depot is unavailable."
            )
            continue

        if original_distance is None:
            reject(
                "no_verified_route",
                "A verified original route is unavailable for detour comparison."
            )
            continue

        total_distance = distance_to_depot + distance_after_depot

        detour_distance = max(
            0,
            total_distance - original_distance
        )

        if detour_distance > max_detour_km:
            reject(
                "detour_exceeds_maximum",
                f"Detour of {detour_distance:.2f} km exceeds "
                f"the configured limit of {max_detour_km:.2f} km."
            )
            continue

        objective_cost = (
            round(detour_distance * 100)
            + round(temperature_difference * 100)
            + round(1000 / free_bays)
        )

        candidates.append({
            "depot_id": depot_id,
            "depot_name": depot_name,
            "location": get_value(depot, "location"),
            "district": get_value(depot, "district"),
            "taluk": get_value(depot, "taluk"),
            "latitude": get_value(depot, "latitude"),
            "longitude": get_value(depot, "longitude"),
            "status": get_value(depot, "status"),
            "free_bays": free_bays,
            "storage_temperature": depot_temperature,
            "temperature_type": temperature_type,
            "temperature_difference": round(
                temperature_difference, 2
            ),
            "route_to_depot": route_to_depot,
            "route_after_depot": route_after_depot,
            "original_distance_km": round(original_distance, 2),
            "total_distance_km": round(total_distance, 2),
            "detour_distance_km": round(detour_distance, 2),
            "distance_source": "OSRM verified road-edge distances",
            "objective_cost": objective_cost
        })

    if not candidates:
        original_route_available = original_route is not None
        return {
            "success": False,
            "depot_required": True,
            "status": (
                "no_suitable_depot"
                if original_route_available
                else "road_data_unavailable"
            ),
            "original_route": original_route,
            "original_distance_km": (
                round(original_distance, 2)
                if original_distance is not None
                else None
            ),
            "selected_depot": None,
            "eligible_depots": [],
            "max_detour_km": max_detour_km,
            "algorithm": (
                "NetworkX Dijkstra; OR-Tools CP-SAT not run (no eligible depots)"
            ),
            "distance_source": "OSRM verified road-edge distances",
            "rejection_details": rejection_details,
            "routing_errors": routing_errors or [],
            "message": (
                "No suitable operational depot was found within the "
                "configured temperature, availability and detour limits."
                if original_route_available
                else "No suitable depot can be verified because OSRM route data is unavailable."
            ),
        }

    model = cp_model.CpModel()

    choices = [
        model.NewBoolVar(f"depot_{index}")
        for index in range(len(candidates))
    ]

    model.Add(sum(choices) == 1)

    model.Minimize(
        sum(
            candidates[index]["objective_cost"] * choices[index]
            for index in range(len(candidates))
        )
    )

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 5

    status = solver.Solve(model)

    if status not in (
        cp_model.OPTIMAL,
        cp_model.FEASIBLE
    ):
        return {
            "success": False,
            "depot_required": True,
            "status": "optimization_failed",
            "algorithm": "NetworkX Dijkstra + OR-Tools CP-SAT",
            "original_route": original_route,
            "original_distance_km": round(original_distance, 2),
            "selected_depot": None,
            "eligible_depots": candidates,
            "distance_source": "OSRM verified road-edge distances",
            "rejection_details": rejection_details,
            "routing_errors": routing_errors or [],
            "message": "OR-Tools could not find a valid depot selection.",
        }

    selected_index = next(
        index
        for index, choice in enumerate(choices)
        if solver.Value(choice) == 1
    )

    return {
        "success": True,
        "depot_required": True,
        "status": "selected",
        "algorithm": "NetworkX Dijkstra + OR-Tools CP-SAT",
        "original_route": original_route,
        "original_distance_km": round(
            original_distance, 2
        ),
        "selected_depot": candidates[selected_index],
        "eligible_depots": candidates,
        "distance_source": "OSRM verified road-edge distances",
        "rejection_details": rejection_details,
        "routing_errors": routing_errors or [],
        "message": "A suitable recovery depot was selected using verified road distances and depot constraints."
    }
