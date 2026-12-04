#!/usr/bin/env python3
"""
Hämtar dina löppass och hälsodata från intervals.icu och sparar dem i
data/activities.json, som landningssidan läser.

Körs automatiskt av GitHub Actions. Kräver miljövariabeln INTERVALS_API_KEY
(skapas på intervals.icu under Settings → Developer Settings).

Bara Pythons standardbibliotek används, inget behöver installeras.
"""
import base64
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "activities.json"
HISTORY_FILE = DATA_FILE.parent / "history.json"
API = "https://intervals.icu/api/v1"
ATHLETE = "0"                # "0" = kontot som API-nyckeln tillhör

RUN_TYPES = {"Run", "TrailRun", "VirtualRun"}
ROUTES_TO_KEEP = 6           # rutt (karta) sparas bara för de senaste passen
PRIVACY_RADIUS_M = 300       # meter som klipps bort runt start och mål på kartorna
WELLNESS_DAYS = 365
PB_DISTANCES = {"1K": 1000, "5K": 5000, "10K": 10000, "Half-Marathon": 21097.5, "Marathon": 42195, "100K": 100000}


# --------------------------------------------------------------------------- API

def auth_header():
    key = os.environ.get("INTERVALS_API_KEY")
    if not key:
        sys.exit("Saknar miljövariabeln INTERVALS_API_KEY. Se README.md.")
    return "Basic " + base64.b64encode(f"API_KEY:{key}".encode()).decode()


AUTH = None


def api_get(path, params=None):
    url = f"{API}{path}"
    if params:
        url += "?" + urllib.parse.urlencode(params, doseq=True)
    req = urllib.request.Request(url, headers={
        "Authorization": AUTH,
        "Accept": "application/json",
        # intervals.icu ligger bakom Cloudflare, som blockerar Pythons standard-User-Agent
        "User-Agent": "Mozilla/5.0 (compatible; personal-running-page/1.0)",
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as err:
            if err.code == 429 and attempt < 2:
                time.sleep(int(err.headers.get("Retry-After", "30")))
                continue
            if err.code in (401, 403):
                sys.exit(f"intervals.icu nekade åtkomst ({err.code}). Kontrollera INTERVALS_API_KEY.")
            raise


# ------------------------------------------------------------------- kartor

def distance_m(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


def private_route(points, max_points=150):
    """Tar bort punkter nära start och mål (t.ex. hemma) och glesar ut rutten."""
    pts = [(p[0], p[1]) for p in points or [] if p and p[0] is not None and p[1] is not None]
    if len(pts) < 2:
        return None
    start, end = pts[0], pts[-1]
    kept = [p for p in pts if distance_m(p, start) > PRIVACY_RADIUS_M and distance_m(p, end) > PRIVACY_RADIUS_M]
    if len(kept) < 2:
        return None
    step = max(1, len(kept) // max_points)
    return [[round(lat, 5), round(lng, 5)] for lat, lng in kept[::step]]


def fetch_route(activity_id):
    data = api_get(f"/activity/{activity_id}/map")
    points = (data or {}).get("latlngs")
    return private_route(points)


# --------------------------------------------------------------------- mappning

def summarize(act):
    cadence = act.get("average_cadence")
    if cadence and cadence < 120:   # per ben → steg per minut
        cadence *= 2
    return {
        "id": act["id"],
        "name": act.get("name") or "Löppass",
        "date": act["start_date_local"],
        "type": act.get("type"),
        "distance_m": round(act.get("distance") or 0),
        "moving_s": act.get("moving_time") or 0,
        "elapsed_s": act.get("elapsed_time") or 0,
        "elev_m": round(act.get("total_elevation_gain") or 0),
        "avg_hr": act.get("average_heartrate"),
        "max_hr": act.get("max_heartrate"),
        "cadence_spm": round(cadence) if cadence else None,
        "load": act.get("icu_training_load"),
        "source": "intervals",
    }


def fetch_pbs(today):
    """Snabbaste tid på varje distans, från intervals.icu:s tempokurvor.
    Returnerar (personbästa totalt, {pass-id: {distans: sekunder}})."""
    try:
        data = api_get(f"/athlete/{ATHLETE}/activity-pace-curves", {
            "oldest": "2000-01-01", "newest": today.isoformat(), "type": "Run",
            "distances": ",".join(str(d) for d in PB_DISTANCES.values()),
        })
    except urllib.error.HTTPError as err:
        print(f"Kunde inte hämta personbästa ({err.code}).")
        return None, {}
    pbs = parse_pace_curves(data)
    if not pbs:
        print("Personbästa: okänt svarsformat, hoppar över. Början av svaret:", json.dumps(data)[:400])
    per_run = {}
    if isinstance(data, dict):
        names = {meters: name for name, meters in PB_DISTANCES.items()}
        for curve in data.get("curves") or []:
            best = {names[m]: round(t) for m, t in zip(data.get("distances") or [], curve.get("secs") or []) if t and m in names}
            if best:
                per_run[curve.get("id")] = best
    return pbs, per_run


def parse_pace_curves(data):
    """
    Svaret ser ut så här:
      {"distances": [1000.0, 5000.0, ...],
       "curves": [{"id": "i123", "start_date_local": "...", "secs": [228, 1172, 2380]}, ...]}
    En kurva per pass. secs[i] är snabbaste tiden på distances[i] i det passet
    (listan är kortare om passet var kortare än distansen).
    """
    if not isinstance(data, dict):
        return None
    names = {meters: name for name, meters in PB_DISTANCES.items()}
    dists = data.get("distances") or []
    pbs = {}
    for curve in data.get("curves") or []:
        for meters, secs in zip(dists, curve.get("secs") or []):
            name = names.get(meters)
            if name and secs and (name not in pbs or secs < pbs[name]["secs"]):
                pbs[name] = {"secs": round(secs), "activity_id": curve.get("id"),
                             "date": curve.get("start_date_local")}
    return pbs or None


def fetch_wellness(today):
    rows = api_get(f"/athlete/{ATHLETE}/wellness", {
        "oldest": (today - timedelta(days=WELLNESS_DAYS)).isoformat(), "newest": today.isoformat(),
    }) or []
    # Diagnostik: vilka fält har värden alls (inga värden skrivs ut)
    filled = sorted({k for r in rows for k, v in r.items() if v not in (None, 0, "", [], {})})
    print(f"Hälsodata: {len(rows)} dagar, fält med värden: {', '.join(filled) or 'inga'}")
    fields =["restingHR", "hrv", "sleepSecs", "sleepScore", "vo2max", "ctl", "atl", "readiness"]
    out = []
    for r in rows:
        row = {"date": r.get("id")} | {f: r.get(f) for f in fields}
        if any(row[f] is not None for f in fields):
            out.append(row)
    return out


# --------------------------------------------------------------------- main

def main():
    global AUTH
    AUTH = auth_header()
    today = date.today()

    existing = {"activities": []}
    if DATA_FILE.exists():
        existing = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    old = [a for a in existing.get("activities", []) if not a.get("sample")]
    by_id = {a["id"]: a for a in old if a.get("source") == "intervals"}
    # Äldre pass från CSV-import (scripts/importera_csv.rb)
    csv_runs = json.loads(HISTORY_FILE.read_text(encoding="utf-8")) if HISTORY_FILE.exists() else []

    # Nya och ändrade pass: allt första gången, sedan de senaste 14 dagarna
    oldest = "2000-01-01"
    if by_id:
        newest = max(a["date"] for a in by_id.values())[:10]
        oldest = (date.fromisoformat(newest) - timedelta(days=14)).isoformat()

    acts = api_get(f"/athlete/{ATHLETE}/activities", {"oldest": oldest, "newest": today.isoformat()}) or []
    stubs = [a for a in acts if not a.get("start_date_local")]
    runs_found = 0
    for act in acts:
        if act.get("type") not in RUN_TYPES or not act.get("start_date_local"):
            continue
        summary = summarize(act)
        summary["route"] = by_id.get(act["id"], {}).get("route")
        summary["route_checked"] = by_id.get(act["id"], {}).get("route_checked", False)
        by_id[act["id"]] = summary
        runs_found += 1
    print(f"Hämtade {len(acts)} aktiviteter, varav {runs_found} löppass.")
    if stubs:
        print(f"VARNING: {len(stubs)} aktiviteter kom tillbaka tomma. intervals.icu lämnar inte ut "
              "data som kommer från Strava (och kanske snart inte från Garmin) via API:t.")
    if acts and len(stubs) == len(acts):
        sys.exit("Alla aktiviteter var tomma, så ingen data uppdaterades. Se README.md under 'Om Garmin-data blockeras'.")

    runs = sorted(by_id.values(), key=lambda a: a["date"], reverse=True)

    # Kartor för de senaste passen
    for run in runs[:ROUTES_TO_KEEP]:
        if not run.get("route_checked"):
            try:
                run["route"] = fetch_route(run["id"])
            except Exception as err:   # en trasig karta ska inte stoppa hela uppdateringen
                print(f"Ingen karta för {run['id']} ({err}).")
                run["route"] = None
            run["route_checked"] = True
    for run in runs[ROUTES_TO_KEEP:]:
        run["route"] = None

    # Äldre pass från CSV, bara de som ligger före intervals.icu-historiken
    if csv_runs and runs:
        first = min(a["date"] for a in runs)[:10]
        csv_runs = [a for a in csv_runs if a["date"][:10] < first]
    all_runs = sorted(runs + csv_runs, key=lambda a: a["date"], reverse=True)

    pbs, per_run = fetch_pbs(today)
    pbs = pbs or existing.get("pbs")
    for run in runs:   # bästa tid per distans i varje pass, för prognosgrafen
        if run["id"] in per_run:
            run["best"] = per_run[run["id"]]
    if pbs:
        dates = {a["id"]: a["date"] for a in all_runs}
        for pb in pbs.values():
            pb["date"] = dates.get(pb.get("activity_id"), pb.get("date"))

    try:
        wellness = fetch_wellness(today)
    except urllib.error.HTTPError as err:
        print(f"Kunde inte hämta hälsodata ({err.code}).")
        wellness = existing.get("wellness", [])

    out = {
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "athlete": existing.get("athlete", {"name": ""}),
        "pbs": pbs,
        "wellness": wellness,
        "activities": all_runs,
    }
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    DATA_FILE.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Sparade {len(all_runs)} pass ({len(csv_runs)} från CSV) och {len(wellness)} dagar hälsodata.")


if __name__ == "__main__":
    main()
