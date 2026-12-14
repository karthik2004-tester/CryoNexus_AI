
import networkx as nx
from ortools.sat.python import cp_model

from app.route_optimizer import build_karnataka_graph


# Map actual database depot IDs to nodes in our road graph.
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
    required_temp_c,
    blocked_roads=None
):
    graph = build_karnataka_graph(blocked_roads)

    candidates = []

    for depot in depots:
        graph_node = DEPOT_GRAPH_NODES.get(depot.id)

        if not graph_node or graph_node not in graph:
            continue

        if depot.free_bays <= 0:
            continue

        # Require chilled storage within 1.5 degrees
        # of the shipment's required temperature.
        temperature_difference = abs(
            depot.temp_chilled - required_temp_c
        )

        if temperature_difference > 1.5:
            continue

        try:
            route = nx.dijkstra_path(
                graph,
                origin,
                graph_node,
                weight="weight"
            )

            distance = nx.dijkstra_path_length(
                graph,
                origin,
                graph_node,
                weight="weight"
            )

        except (nx.NetworkXNoPath, nx.NodeNotFound):
            continue

        # Warning depots remain eligible but receive a penalty.
        status_penalty = 1000 if depot.status.lower() != "optimal" else 0

        temperature_penalty = round(
            temperature_difference * 100
        )

        objective_cost = (
            round(distance * 10)
            + status_penalty
            + temperature_penalty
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
            "route": route,
            "distance_km": round(distance, 2),
            "objective_cost": objective_cost
        })

    if not candidates:
        return {
            "success": False,
            "message": "No suitable recovery depot was found."
        }

    # OR-Tools CP-SAT optimisation.
    model = cp_model.CpModel()

    depot_choices = []

    for index, candidate in enumerate(candidates):
        choice = model.NewBoolVar(f"depot_{index}")
        depot_choices.append(choice)

    # Select exactly one suitable recovery depot.
    model.Add(sum(depot_choices) == 1)

    model.Minimize(
        sum(
            candidates[index]["objective_cost"] * depot_choices[index]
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
        index
        for index, choice in enumerate(depot_choices)
        if solver.Value(choice) == 1
    )

    selected = candidates[selected_index]

    return {
        "success": True,
        "algorithm": "OR-Tools CP-SAT",
        "selected_depot": selected,
        "eligible_depots": candidates,
        "message": "Recovery depot selected successfully."
    }
