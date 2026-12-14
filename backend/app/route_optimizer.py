import networkx as nx

def normalize_road_pair(start, end):
    return frozenset((
        str(start).strip().lower(),
        str(end).strip().lower()
    ))


def build_karnataka_graph(road_edges, blocked_roads=None):
    """
    Build a road graph using only verified road distances.

    road_edges format:
    [
        {
            "from": "Tumakuru",
            "to": "Bengaluru",
            "distance_km": 70.5,
            "verified": True,
            "provider": "OSRM"
        }
    ]

    The distance must come from the backend road-routing service.
    Illustrative or straight-line distances are not accepted.
    """
    graph = nx.DiGraph()
    blocked = {
        normalize_road_pair(pair[0], pair[1])
        for pair in (blocked_roads or [])
        if isinstance(pair, (list, tuple, set, frozenset))
        and len(pair) == 2
    }

    for edge in road_edges or []:
        start = str(edge.get("from", "")).strip()
        end = str(edge.get("to", "")).strip()
        distance = edge.get("distance_km")

        if not start or not end or start == end:
            continue

        if edge.get("verified") is not True:
            continue

        if edge.get("provider") != "OSRM":
            continue

        if not isinstance(distance, (int, float)):
            continue

        if distance <= 0:
            continue

        if normalize_road_pair(start, end) in blocked:
            continue

        graph.add_edge(
            start,
            end,
            weight=float(distance),
            distance_km=float(distance),
            provider="OSRM"
        )

    return graph


def find_shortest_route(
    origin,
    destination,
    road_edges,
    blocked_roads=None
):
    graph = build_karnataka_graph(
        road_edges,
        blocked_roads
    )

    if origin not in graph:
        return {
            "success": False,
            "status": "origin_unavailable",
            "message": "Origin has no verified road-distance data."
        }

    if destination not in graph:
        return {
            "success": False,
            "status": "destination_unavailable",
            "message": "Destination has no verified road-distance data."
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

    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return {
            "success": False,
            "status": "no_verified_route",
            "message": "No verified route is available with the supplied road data."
        }

    return {
        "success": True,
        "status": "verified",
        "algorithm": "NetworkX Dijkstra",
        "route": route,
        "distance_km": round(distance, 2),
        "distance_source": "OSRM verified road-edge distances",
        "message": "Shortest route calculated using verified road distances."
    }
