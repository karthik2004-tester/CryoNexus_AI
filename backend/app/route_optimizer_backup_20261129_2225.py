
import networkx as nx


# Karnataka road corridor graph.
# Distances are illustrative graph weights, not live road measurements.
def build_karnataka_graph(blocked_roads=None):
    graph = nx.Graph()

    corridors = [
        ("Bengaluru", "Nelamangala", 28),
        ("Nelamangala", "Kunigal", 45),
        ("Kunigal", "Maddur", 48),
        ("Maddur", "Mysuru", 45),
        ("Bengaluru", "Ramanagara", 50),
        ("Ramanagara", "Maddur", 35),
        ("Bengaluru", "Tumakuru", 70),
        ("Tumakuru", "Tiptur", 65),
        ("Tiptur", "Hassan", 65),
        ("Hassan", "Mysuru", 115),
        ("Bengaluru", "Chitradurga", 200),
        ("Chitradurga", "Hubballi", 190),
        ("Hubballi", "Dharwad", 20),
        ("Dharwad", "Belagavi", 90),
        ("Bengaluru", "Kalaburagi", 575),
        ("Bengaluru", "Mangaluru", 350),
        ("Mangaluru", "Hassan", 170),
    ]

    blocked_roads = blocked_roads or []

    for start, end, distance in corridors:
        graph.add_node(start)
        graph.add_node(end)

        road = frozenset((start, end))

        if road not in blocked_roads:
            graph.add_edge(start, end, weight=distance)

    return graph


def find_shortest_route(origin, destination, blocked_roads=None):
    graph = build_karnataka_graph(blocked_roads)

    if origin not in graph:
        return {
            "success": False,
            "message": "Origin is not available in the Karnataka road graph."
        }

    if destination not in graph:
        return {
            "success": False,
            "message": "Destination is not available in the Karnataka road graph."
        }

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

        return {
            "success": True,
            "algorithm": "Dijkstra",
            "route": route,
            "distance_km": round(distance, 2),
            "message": "Shortest available graph route calculated successfully."
        }

    except nx.NetworkXNoPath:
        return {
            "success": False,
            "message": "No available route between the selected locations."
        }
