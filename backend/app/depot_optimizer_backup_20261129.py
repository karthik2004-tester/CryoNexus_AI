
import networkx as nx
from ortools.sat.python import cp_model

from app.route_optimizer import build_karnataka_graph


DEPOT_GRAPH_NODES = {
    "hub1": "Nelamangala",
    "hub2": "Mysuru",
    "hub3": "Hubballi",
    "hub4": "Belagavi",
    "hub5": "Kalaburagi",
    "hub6": "Mangaluru",
}


def optimize_recovery_depot(
    depots,
    origin,
    destination,
    required_temp_c,
    blocked_roads=None
):
    graph = build_karnataka_graph(blocked_roads)

    try:
        original_route = nx.dijkstra_path(
            graph, origin, destination, weight="weight"
        )
        original_distance = nx.dijkstra_path_length(
            graph, origin, destination, weight="weight"
        )
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return {
            "success": False,
            "message": "Original shipment route is unavailable."
        }

    candidates = []

    for depot in depots:
        graph_node = DEPOT_GRAPH_NODES.get(depot.id)

        if not graph_node or graph_node not in graph:
            continue

        if depot.status.lower() != "optimal":
            continue

        if depot.free_bays <= 0:
            continue

        temperature_difference = abs(
            depot.temp_chilled - required_temp_c
        )

        if temperature_difference > 1.5:
            continue

        try:
            route_to_depot = nx.dijkstra_path(
                graph, origin, graph_node, weight="weight"
            )

            depot_to_destination = nx.dijkstra_path(
                graph, graph_node, destination, weight="weight"
            )

            distance_to_depot = nx.dijkstra_path_length(
                graph, origin, graph_node, weight="weight"
            )

            distance_after_depot = nx.dijkstra_path_length(
                graph, graph_node, destination, weight="weight"
            )

        except (nx.NetworkXNoPath, nx.NodeNotFound):
            continue

        total_distance = distance_to_depot + distance_after_depot

        detour_distance = max(
            0, total_distance - original_distance
        )

        objective_cost = (
            round(detour_distance * 100)
            + round(temperature_difference * 100)
            + round(1000 / depot.free_bays)
        )

        candidates.append({
            "depot_id": depot.id,
            "depot_name": depot.name,
            "location": depot.location,
            "status": depot.status,
            "free_bays": depot.free_bays,
            "chilled_temperature": depot.temp_chilled,
            "temperature_difference": round(
                temperature_difference, 2
            ),
            "route_to_depot": route_to_depot,
            "route_after_depot": depot_to_destination,
            "original_distance_km": round(original_distance, 2),
            "total_distance_km": round(total_distance, 2),
            "detour_distance_km": round(detour_distance, 2),
            "objective_cost": objective_cost
        })

    if not candidates:
        return {
            "success": False,
            "message": "No suitable recovery depot found."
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

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {
            "success": False,
            "message": "OR-Tools could not find a depot selection."
        }

    selected_index = next(
        index for index, choice in enumerate(choices)
        if solver.Value(choice) == 1
    )

    return {
        "success": True,
        "algorithm": "OR-Tools CP-SAT",
        "original_route": original_route,
        "original_distance_km": round(original_distance, 2),
        "selected_depot": candidates[selected_index],
        "eligible_depots": candidates,
        "message": "Recovery depot optimised for the complete shipment journey."
    }
