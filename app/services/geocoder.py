import httpx
from app.config import GEOAPIFY_API_KEY

GEOCODE_URL = "https://api.geoapify.com/v1/geocode/search"


async def geocode(address: str) -> dict:
    params = {
        "text": address,
        "apiKey": GEOAPIFY_API_KEY,
        "limit": 1,
        "format": "json",
    }
    async with httpx.AsyncClient() as client:
        resp = await client.get(GEOCODE_URL, params=params)
        resp.raise_for_status()
        data = resp.json()

    results = data.get("results", [])
    if not results:
        raise ValueError(f"Could not geocode address: {address}")

    r = results[0]
    return {
        "lat": r["lat"],
        "lon": r["lon"],
        "display_name": r.get("formatted", address),
    }
