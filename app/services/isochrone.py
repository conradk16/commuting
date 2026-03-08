import httpx
from shapely.geometry import shape, mapping
from shapely.ops import unary_union
from app.config import GEOAPIFY_API_KEY

ISOLINE_URL = "https://api.geoapify.com/v1/isoline"


async def fetch_isochrone(lat: float, lon: float, max_seconds: int, mode: str = "transit") -> dict:
    params = {
        "type": "time",
        "mode": mode,
        "range": max_seconds,
        "lat": lat,
        "lon": lon,
        "apiKey": GEOAPIFY_API_KEY,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.get(ISOLINE_URL, params=params)
        resp.raise_for_status()
        return resp.json()


def extract_polygon(isochrone_geojson: dict):
    features = isochrone_geojson.get("features", [])
    if not features:
        return None
    return shape(features[0]["geometry"])


async def get_isochrones_and_intersection(
    destinations: list[dict],
) -> dict:
    """
    destinations: list of {"lat": float, "lon": float, "max_minutes": int, "display_name": str}
    Returns GeoJSON FeatureCollection with individual isochrones + intersection.
    """
    polygons = []
    individual_features = []
    colors = ["#e74c3c", "#3498db", "#f39c12", "#9b59b6", "#1abc9c", "#e67e22", "#2ecc71", "#e84393"]

    for i, dest in enumerate(destinations):
        max_seconds = dest["max_minutes"] * 60
        bike = dest.get("bike", False)

        # Always fetch transit isochrone
        transit_geojson = await fetch_isochrone(dest["lat"], dest["lon"], max_seconds, mode="transit")
        poly = extract_polygon(transit_geojson)

        # If bike is enabled, also fetch bicycle isochrone and union them
        if bike:
            bike_geojson = await fetch_isochrone(dest["lat"], dest["lon"], max_seconds, mode="bicycle")
            bike_poly = extract_polygon(bike_geojson)
            if poly and bike_poly:
                poly = unary_union([poly, bike_poly])
            elif bike_poly:
                poly = bike_poly

        if poly is None:
            continue

        color = colors[i % len(colors)]
        label = "transit + bike" if bike else "transit"
        individual_features.append({
            "type": "Feature",
            "geometry": mapping(poly),
            "properties": {
                "type": "isochrone",
                "destination": dest["display_name"],
                "max_minutes": dest["max_minutes"],
                "mode": label,
                "color": color,
            },
        })
        polygons.append(poly)

    # Compute intersection of all polygons
    intersection_geom = None
    if len(polygons) >= 2:
        intersection_geom = polygons[0]
        for p in polygons[1:]:
            intersection_geom = intersection_geom.intersection(p)
            if intersection_geom.is_empty:
                break
    elif len(polygons) == 1:
        intersection_geom = polygons[0]

    features = list(individual_features)

    if intersection_geom and not intersection_geom.is_empty:
        features.append({
            "type": "Feature",
            "geometry": mapping(intersection_geom),
            "properties": {
                "type": "intersection",
                "color": "#2ecc71",
            },
        })

    return {
        "type": "FeatureCollection",
        "features": features,
        "properties": {
            "has_intersection": intersection_geom is not None and not intersection_geom.is_empty,
        },
    }
