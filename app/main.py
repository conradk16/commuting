from pathlib import Path
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
import httpx
from app.config import GEOAPIFY_API_KEY
from app.services.geocoder import geocode
from app.services.isochrone import get_isochrones_and_intersection

app = FastAPI()

STATIC_DIR = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


class Destination(BaseModel):
    address: str
    max_minutes: int
    bike: bool = False


class FindHomesRequest(BaseModel):
    destinations: list[Destination]


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/autocomplete")
async def autocomplete(text: str = Query(min_length=2)):
    params = {
        "text": text,
        "apiKey": GEOAPIFY_API_KEY,
        "limit": 5,
        "format": "json",
    }
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(
                "https://api.geoapify.com/v1/geocode/autocomplete", params=params
            )
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as e:
        raise HTTPException(502, f"Geocoding API error: {e.response.status_code}")
    except httpx.RequestError as e:
        raise HTTPException(502, f"Geocoding API unreachable: {e}")
    return [
        {"formatted": r.get("formatted", ""), "lat": r["lat"], "lon": r["lon"]}
        for r in data.get("results", [])
    ]


@app.post("/api/find-homes")
async def find_homes(req: FindHomesRequest):
    if not req.destinations:
        raise HTTPException(400, "At least one destination is required")

    # Geocode all destinations
    geocoded = []
    for dest in req.destinations:
        try:
            geo = await geocode(dest.address)
            geocoded.append({
                "lat": geo["lat"],
                "lon": geo["lon"],
                "display_name": geo["display_name"],
                "max_minutes": dest.max_minutes,
                "bike": dest.bike,
            })
        except ValueError as e:
            raise HTTPException(400, str(e))

    # Get isochrones and intersection
    result = await get_isochrones_and_intersection(geocoded)

    # Add destination markers
    for g in geocoded:
        result["features"].append({
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [g["lon"], g["lat"]],
            },
            "properties": {
                "type": "marker",
                "name": g["display_name"],
                "max_minutes": g["max_minutes"],
            },
        })

    return result
