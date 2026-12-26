import os
import time
import unicodedata
from pathlib import Path

import json
import requests
from flask import Flask, render_template, request, jsonify

app = Flask(__name__)

# Path relative to this file, so the app runs from any folder
DATA_FILE = Path(__file__).with_name("locations.json")

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"

CACHE_SECONDS = 600
CACHE_LIMIT = 500
_cache = {}


def normalize(text):
    """Treat 'Visākhapatnam' and 'visakhapatnam' as the same."""
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()


def load_database():
    if not DATA_FILE.exists():
        return {"states": [], "districts": [], "places": []}

    with open(DATA_FILE, encoding="utf-8") as file:
        return json.load(file)


DB = load_database()
STATE_NAMES = {s["code"]: s["name"] for s in DB["states"]}
PLACE_INDEX = [(normalize(p["name"]), p) for p in DB["places"]]


def fetch_json(url, params):
    """API call with a 10 minute cache."""
    key = (url, tuple(sorted(params.items())))
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    response = requests.get(url, params=params, timeout=12)
    response.raise_for_status()
    data = response.json()

    if len(_cache) >= CACHE_LIMIT:
        _cache.clear()
    _cache[key] = (time.time(), data)
    return data


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/states")
def get_states():
    return jsonify(sorted(DB["states"], key=lambda s: normalize(s["name"])))


@app.route("/api/districts")
def get_districts():
    state = request.args.get("state", "")
    districts = [d for d in DB["districts"] if d["state_code"] == state]
    districts.sort(key=lambda d: normalize(d["name"]))
    return jsonify(districts)


@app.route("/api/places")
def get_places():
    state = request.args.get("state", "")
    district = request.args.get("district", "")

    places = [
        p for p in DB["places"]
        if p["state_code"] == state and p["district_code"] == district
    ]
    places.sort(key=lambda p: normalize(p["name"]))
    return jsonify(places[:1000])


@app.route("/api/search")
def search_location():
    query = request.args.get("q", "").strip()
    if len(query) < 2:
        return jsonify([])

    wanted = normalize(query)

    # Exact matches first, then prefix, then substring
    matches = [(name, p) for name, p in PLACE_INDEX if wanted in name]
    matches.sort(key=lambda m: (m[0] != wanted, not m[0].startswith(wanted), m[0]))

    results = [
        {
            "name": p["name"],
            "state": STATE_NAMES.get(p["state_code"], ""),
            "district": "",
            "latitude": p["latitude"],
            "longitude": p["longitude"],
        }
        for _, p in matches[:15]
    ]

    try:
        data = fetch_json(GEOCODE_URL, {
            "name": query,
            "count": 100,
            "countryCode": "IN",
            "language": "en",
            "format": "json",
        })
        for item in data.get("results", []):
            results.append({
                "name": item["name"],
                "state": item.get("admin1", ""),
                "district": item.get("admin2", ""),
                "latitude": item["latitude"],
                "longitude": item["longitude"],
            })
    except (requests.RequestException, ValueError, KeyError):
        if not results:
            return jsonify({"error": "Search service unavailable"}), 503

    unique, seen = [], set()
    for item in results:
        key = (round(item["latitude"], 3), round(item["longitude"], 3))
        if key not in seen:
            seen.add(key)
            unique.append(item)

    return jsonify(unique[:30])


@app.route("/api/weather")
def get_weather():
    try:
        latitude = float(request.args.get("latitude"))
        longitude = float(request.args.get("longitude"))
    except (ValueError, TypeError):
        return jsonify({"error": "Invalid location coordinates"}), 400

    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        return jsonify({"error": "Invalid location coordinates"}), 400

    try:
        data = fetch_json(FORECAST_URL, {
            "latitude": latitude,
            "longitude": longitude,
            "current": "temperature_2m,relative_humidity_2m,apparent_temperature,"
                       "weather_code,wind_speed_10m,wind_direction_10m,"
                       "surface_pressure,is_day",
            "hourly": "temperature_2m,weather_code,precipitation_probability,"
                      "visibility,is_day",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,"
                     "precipitation_probability_max,sunrise,sunset,uv_index_max",
            "timezone": "auto",
            "forecast_days": 7,
        })
        current = data["current"]
        hourly = data["hourly"]
        daily = data["daily"]
    except (requests.RequestException, ValueError):
        return jsonify({"error": "Weather service unavailable"}), 503
    except KeyError:
        return jsonify({"error": "Weather data unavailable"}), 502

    # AQI is optional: weather still shows if it fails
    air = None
    try:
        air = fetch_json(AIR_URL, {
            "latitude": latitude,
            "longitude": longitude,
            "current": "us_aqi,pm2_5,pm10",
            "timezone": "auto",
        }).get("current")
    except (requests.RequestException, ValueError):
        pass

    return jsonify({
        "city": request.args.get("name", "Selected Location"),
        "state": request.args.get("state", ""),
        "latitude": latitude,
        "longitude": longitude,
        "temperature": current.get("temperature_2m"),
        "feels_like": current.get("apparent_temperature"),
        "humidity": current.get("relative_humidity_2m"),
        "wind_speed": current.get("wind_speed_10m"),
        "wind_direction": current.get("wind_direction_10m"),
        "pressure": current.get("surface_pressure"),
        "weather_code": current.get("weather_code"),
        "is_day": current.get("is_day"),
        "time": current.get("time"),
        "hourly": hourly,
        "daily": daily,
        "air": air,
    })


if __name__ == "__main__":
    if not DB["states"]:
        print("Please run prepare_data.py first!")
    elif not DB["places"]:
        print("Warning: locations.json has no places. Run prepare_data.py again.")

    # Debug only when FLASK_DEBUG=1
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1")
