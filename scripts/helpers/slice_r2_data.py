# File: scripts/helpers/slice_r2_data.py
"""
Builds the per-entity JSON slices under slices/ in the R2 data bucket.

Runs from push_r2_data.py right after the full-file upload. The full files in
data/ are the source of truth; slices are small derived copies (one city, one
school district, one team, one program ...) that the user dashboard and the
user MCP read through the mss-public worker.

Rules:
  * Which slice types get built comes from the slice_catalog table in the
    mss-public D1 database (build_enabled = 1). The splitting rules live here,
    keyed by slice_type.
  * A slice is written only when its bytes changed (MD5 vs the R2 ETag).
  * Slicing can never break the harvest: run_slicing() catches everything and
    returns a result dict. The full-file upload has already finished by then.
"""
import hashlib
import json
import os
import re
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

SLICE_PREFIX = "slices/"
NEWS_CAP = 20
UPLOAD_THREADS = 8

PATH_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*){0,4}\.json$")


# ---------------------------------------------------------------- helpers

def slug(value):
    """City/district/team slug. Lowercase, hyphen separated (matches Eleventy slugify for plain names)."""
    s = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode("ascii")
    s = s.lower().replace("'", "").replace("\u2019", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def key_slug(value):
    """Like slug() but keeps underscores (used for file-style keys such as category names)."""
    s = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode("ascii")
    s = s.lower().replace("'", "").replace("\u2019", "")
    return re.sub(r"[^a-z0-9_]+", "-", s).strip("-")


def norm(name):
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


def pick(row, *names):
    """Case/space/underscore-insensitive field lookup. Returns None when no name matches."""
    if not isinstance(row, dict):
        return None
    lookup = {norm(k): k for k in row}
    for n in names:
        k = lookup.get(norm(n))
        if k is not None:
            return row[k]
    return None


def rows_of(data):
    """The list of row dicts in a file: the file itself, or the first list of dicts inside it."""
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for k in ("data", "rows", "items", "records", "results"):
            if isinstance(data.get(k), list):
                return data[k]
        for v in data.values():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                return v
    return []


def newest_first(items):
    for field in ("date", "published", "published_at", "pubdate", "timestamp", "datetime", "created_at"):
        if any(isinstance(i, dict) and pick(i, field) for i in items):
            return sorted(items, key=lambda i: str(pick(i, field) or ""), reverse=True)
    return list(items)


# ---------------------------------------------------------------- catalog

def fetch_enabled_types():
    """Read slice_catalog from the mss-public D1 database. Returns a set of slice_type, or None if unavailable."""
    account = (os.environ.get("CF_MASTER_ACCOUNT_ID") or os.environ.get("CF_ACCOUNT_ID") or "").strip()
    token = (os.environ.get("CF_MASTER_API_TOKEN") or "").strip()
    db_id = (os.environ.get("CF_DATABASE_PUBLIC_ID") or "").strip()
    if not (account and token and db_id):
        print("   ⚠️ Slicing skipped: missing CF_MASTER_ACCOUNT_ID / CF_MASTER_API_TOKEN / CF_DATABASE_PUBLIC_ID.")
        return None
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{db_id}/query"
    body = json.dumps({"sql": "SELECT slice_type FROM slice_catalog WHERE build_enabled = 1"}).encode("utf-8")
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "User-Agent": "mss-slicer/1.0 (github-actions)",
    }
    waits = [0, 10, 30, 60, 90]  # seconds before each attempt; 429 and 5xx are retried
    last = None
    for attempt, wait in enumerate(waits, start=1):
        if wait:
            time.sleep(wait)
        req = urllib.request.Request(url, data=body, method="POST", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            if not payload.get("success"):
                print(f"   ⚠️ Slicing skipped: D1 query failed: {payload.get('errors')}")
                return None
            rows = payload["result"][0].get("results", [])
            return {r["slice_type"] for r in rows}
        except urllib.error.HTTPError as exc:
            last = f"HTTP {exc.code}"
            retry_after = exc.headers.get("Retry-After") if exc.headers else None
            print(f"   ⚠️ slice_catalog read attempt {attempt}/{len(waits)} failed: {last}"
                  + (f" (Retry-After {retry_after}s)" if retry_after else ""))
            if exc.code not in (429, 500, 502, 503, 504):
                break
            if retry_after and retry_after.isdigit() and attempt < len(waits):
                waits[attempt] = max(waits[attempt], min(int(retry_after), 120))
        except Exception as exc:  # network, bad JSON
            last = str(exc)
            print(f"   ⚠️ slice_catalog read attempt {attempt}/{len(waits)} failed: {last}")
    print(f"   ⚠️ Slicing skipped: could not read slice_catalog ({last}).")
    return None


# ---------------------------------------------------------------- context

class Ctx:
    def __init__(self, data_dir, enabled):
        self.data_dir = data_dir
        self.enabled = enabled
        self.files = {}
        for root, dirs, names in os.walk(data_dir):
            dirs[:] = [d for d in dirs if d not in ("staging", "data")]
            for n in names:
                if n.endswith(".json"):
                    self.files.setdefault(n, os.path.join(root, n))
        self._cache = {}
        self.out = {}          # path -> object
        self.counts = {}       # slice_type -> number of slices
        self.warnings = []
        self.cities = {}       # slug -> {"name":..., "row":...}
        self.district_cities = {}  # district slug -> [city slugs]

    # -- loading
    def load(self, name):
        if name in self._cache:
            return self._cache[name]
        path = self.files.get(name)
        data = None
        if path:
            try:
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception as exc:
                self.warn(f"{name}: unreadable ({exc})")
        self._cache[name] = data
        return data

    def warn(self, msg):
        self.warnings.append(msg)

    # -- output
    def wants(self, slice_type):
        return slice_type in self.enabled

    def emit(self, slice_type, path, obj):
        if slice_type not in self.enabled:
            return
        if not PATH_RE.match(path):
            self.warn(f"{slice_type}: skipped invalid path {path!r}")
            return
        if path in self.out:
            self.warn(f"{slice_type}: path written twice {path}")
        self.out[path] = obj
        self.counts[slice_type] = self.counts.get(slice_type, 0) + 1

    def any_wanted(self, *types):
        return any(t in self.enabled for t in types)

    # -- city index
    def build_city_index(self):
        data = self.load("city_data.json")
        for row in rows_of(data):
            name = pick(row, "City", "city", "name")
            s = slug(name)
            if s:
                self.cities[s] = {"name": name, "row": row}
                d = pick(row, "SchoolDistrict", "School District", "district", "district_name")
                if d:
                    self.district_cities.setdefault(slug(d), []).append(s)
        if not self.cities:
            self.warn("city_data.json missing or empty: city filters are off, every key is accepted")

    def is_city(self, s):
        return (not self.cities) or s in self.cities


# ---------------------------------------------------------------- handlers: generic

# slice_type -> (source file, key columns, mode)   mode: "one" = one row per key, "many" = rows grouped by key
ROW_GROUPS = {
    "entertainment/video_channel_schedules": ("video_channel_schedules.json", ["ChannelID"], "many"),
    "entertainment/video_channels": ("video_channels.json", ["ChannelID"], "one"),
    "entertainment/video_library": ("video_library.json", ["PlaylistID"], "many"),
    "realestate/dpa_programs": ("dpa_programs.json", ["Program Name", "ProgramName"], "one"),
    "realestate/guide_faqs": ("guide_faqs.json", ["FAQID"], "one"),
    "realestate/hourly_rates": ("hourly_rates.json", ["Date"], "many"),
    "realestate/professionals": ("professionals.json", ["ProID", "Pro ID", "ID"], "one"),
    "realestate/team": ("team.json", ["Team ID", "TeamID"], "one"),
    "realestate/thirdpartyprograms": ("thirdpartyprograms.json", ["Program ID", "ProgramID"], "one"),
    "regional/transit/transit_data": ("transit_data.json", ["Feed ID", "FeedID"], "many"),
    "regional/weather/weather_mountain_passes": ("weather_mountain_passes.json", ["slug", "id"], "one"),
    "regional/weather/river_gauges": ("river_gauges.json", ["site_id", "SiteID", "id"], "one"),
}


def do_row_group(ctx, slice_type):
    source, key_cols, mode = ROW_GROUPS[slice_type]
    rows = rows_of(ctx.load(source))
    groups = {}
    missing = 0
    for row in rows:
        raw = pick(row, *key_cols)
        if raw in (None, ""):
            missing += 1
            continue
        key = str(raw)[:10] if slice_type == "realestate/hourly_rates" else str(raw)
        groups.setdefault(key_slug(key), []).append(row)
    if missing:
        ctx.warn(f"{slice_type}: {missing} rows had no {key_cols[0]} and were skipped")
    for key, items in groups.items():
        if mode == "one":
            if len(items) > 1:
                ctx.warn(f"{slice_type}: {len(items)} rows share key {key}; written as a list")
                payload = items
            else:
                payload = items[0]
        else:
            payload = items
        ctx.emit(slice_type, f"{slice_type}/{key}.json", payload)


# types that are a top-level dict keyed by city (slug or Title Case)
CITY_DICTS = {
    "neighborhoods/city_amenities": "city_amenities.json",
    "neighborhoods/city_businesses": "city_businesses.json",
    "neighborhoods/city_commute_baseline": "city_commute_baseline.json",
    "neighborhoods/city_construction": "city_construction.json",
    "neighborhoods/city_demographics": "city_demographics.json",
    "neighborhoods/city_ev_scores": "city_ev_scores.json",
    "neighborhoods/city_events": "city_events.json",
    "neighborhoods/city_tax_trends": "city_tax_trends.json",
    "neighborhoods/city_traffic_cams": "city_traffic_cams.json",
    "neighborhoods/city_weather": "city_weather.json",
    "neighborhoods/climate_comfort": "climate_comfort.json",
    "neighborhoods/crime_stats": "crime_stats.json",
    "neighborhoods/public_safety_emergency": "public_safety_emergency.json",
    "neighborhoods/surveillance_stats": "surveillance_stats.json",
    "neighborhoods/transit_radar_history": "transit_radar_history.json",
    "neighborhoods/transit_radar_live": "transit_radar_live.json",
    "neighborhoods/walk_transit_bike_scores": "walk_transit_bike_scores.json",
    "neighborhoods/school_ratings": "school_ratings.json",
}


def city_container(ctx, data):
    """The dict whose keys are cities: the file itself, or one level down."""
    if not isinstance(data, dict):
        return {}
    def hits(d):
        return sum(1 for k in d if slug(k) in ctx.cities) if ctx.cities else len(d)
    best, best_hits = data, hits(data)
    for v in data.values():
        if isinstance(v, dict):
            h = hits(v)
            if h > best_hits:
                best, best_hits = v, h
    return best


def do_city_dict(ctx, slice_type):
    source = CITY_DICTS[slice_type]
    data = ctx.load(source)
    if data is None:
        return
    container = city_container(ctx, data)
    skipped = []
    for key, value in container.items():
        s = slug(key)
        if not ctx.is_city(s):
            skipped.append(key)
            continue
        if value is None:
            continue
        ctx.emit(slice_type, f"neighborhoods/{s}/{slice_type.split('/')[1]}.json", value)
    if skipped:
        ctx.warn(f"{slice_type}: {len(skipped)} keys are not in the city index (e.g. {skipped[:3]})")


# types that are an array of rows with a city column
CITY_ROWS = {
    "neighborhoods/city_data": ("city_data.json", "single"),
    "neighborhoods/commute_hub_baselines": ("commute_hub_baselines.json", "single"),
    "neighborhoods/hourly_market_historical": ("hourly_market_historical.json", "list"),
    "neighborhoods/hourly_market": ("hourly_market.json", "list"),
    "neighborhoods/redfin_stats": ("redfin_stats.json", "list"),
    "neighborhoods/events": ("events.json", "list"),
}
CITY_FIELDS = ("City", "city", "CityName", "Municipality", "Neighborhood")


def do_city_rows(ctx, slice_type):
    source, mode = CITY_ROWS[slice_type]
    rows = rows_of(ctx.load(source))
    groups = {}
    nocity = 0
    unknown = set()
    for row in rows:
        if slice_type == "neighborhoods/redfin_stats":
            rt = pick(row, "region_type", "RegionType")
            if rt is not None and str(rt).strip().lower() != "city":
                continue
        raw = pick(row, *CITY_FIELDS)
        if raw in (None, ""):
            nocity += 1
            continue
        s = slug(raw)
        if not ctx.is_city(s):
            unknown.add(str(raw))
            continue
        groups.setdefault(s, []).append(row)
    if nocity:
        ctx.warn(f"{slice_type}: {nocity} rows have no city and were skipped")
    if unknown and slice_type != "neighborhoods/redfin_stats":
        ctx.warn(f"{slice_type}: {len(unknown)} city values not in the city index (e.g. {sorted(unknown)[:3]})")
    for s, items in groups.items():
        payload = items[0] if (mode == "single" and len(items) == 1) else items
        ctx.emit(slice_type, f"neighborhoods/{s}/{slice_type.split('/')[1]}.json", payload)


# ---------------------------------------------------------------- handlers: neighborhoods, specific

def do_city_boundaries(ctx):
    t = "neighborhoods/city_boundaries"
    data = ctx.load("city_boundaries.json")
    feats = data.get("features", []) if isinstance(data, dict) else []
    unmatched = 0
    for feat in feats:
        props = feat.get("properties", {}) if isinstance(feat, dict) else {}
        s = None
        for field in ("name", "NAME", "city", "City", "CITY_NM", "CityName", "city_name", "JURISDICT_NM"):
            v = pick(props, field)
            if v and slug(v) in ctx.cities:
                s = slug(v)
                break
        if s is None:
            for v in props.values():
                if isinstance(v, str) and slug(v) in ctx.cities:
                    s = slug(v)
                    break
        if s is None:
            unmatched += 1
            continue
        ctx.emit(t, f"neighborhoods/{s}/city_boundaries.json", feat)
    if unmatched:
        ctx.warn(f"{t}: {unmatched} features did not match a city property")


def do_active_alerts(ctx):
    data = ctx.load("active_alerts.json")
    if not isinstance(data, dict):
        return
    per_city = data.get("neighborhoods", {})
    if isinstance(per_city, dict):
        for key, value in per_city.items():
            s = slug(key)
            if ctx.is_city(s):
                ctx.emit("neighborhoods/active_alerts", f"neighborhoods/{s}/active_alerts.json", value)
    gen_key = next((k for k in data if "generated" in k.lower()), None)
    glob = {"global": data.get("global"), "generated_at": data.get(gen_key) if gen_key else None}
    ctx.emit("regional/alerts/global", "regional/alerts/global.json", glob)


def do_infosparks(ctx):
    t = "neighborhoods/infosparks_stats"
    data = ctx.load("infosparks_stats.json")
    feeds = data.get("feeds", {}) if isinstance(data, dict) else {}
    per_city = {}
    for gname, group in feeds.items():
        geos = pick(group.get("meta", {}) if isinstance(group, dict) else {}, "geographies")
        if not geos:
            ctx.warn(f"{t}: {gname} lists no geographies")
            continue
        for g in geos:
            s = slug(g)
            if ctx.is_city(s):
                per_city.setdefault(s, {})[gname] = group
    for s, groups in per_city.items():
        ctx.emit(t, f"neighborhoods/{s}/infosparks_stats.json", {"feeds": groups})


def do_market_news(ctx):
    t = "neighborhoods/market_news"
    data = ctx.load("market_news.json")
    articles = [a for a in rows_of(data) if isinstance(a, dict)]
    per_city = {s: [] for s in ctx.cities}
    for a in articles:
        tags = pick(a, "tags", "cities", "city_tags", "city")
        tags = [tags] if isinstance(tags, str) else (tags or [])
        for tag in tags:
            s = slug(tag)
            if s in per_city:
                per_city[s].append(a)
    overall = newest_first(articles)[:NEWS_CAP]
    for s, items in per_city.items():
        chosen = newest_first(items)[:NEWS_CAP] or overall
        ctx.emit(t, f"neighborhoods/{s}/market_news.json", chosen)


def do_municipal_feeds(ctx):
    t = "neighborhoods/municipal_feeds"
    rows = rows_of(ctx.load("municipal_feeds.json"))
    per_city = {}
    orphan = 0
    for row in rows:
        s = slug(pick(row, *CITY_FIELDS))
        scope = str(pick(row, "Scope") or "").lower()
        if s in ctx.cities and "district" not in scope:
            per_city.setdefault(s, []).append(row)
        elif s in ctx.district_cities:
            for c in ctx.district_cities[s]:
                per_city.setdefault(c, []).append(row)
        elif s in ctx.cities:
            per_city.setdefault(s, []).append(row)
        else:
            orphan += 1
    if orphan:
        ctx.warn(f"{t}: {orphan} rows matched neither a city nor a school district")
    for s, items in per_city.items():
        ctx.emit(t, f"neighborhoods/{s}/municipal_feeds.json", items)


# ---------------------------------------------------------------- handlers: schools

def district_of(record):
    return pick(record, "district_name", "DistrictName", "district")


def do_school_ratings(ctx):
    data = ctx.load("school_ratings.json")
    if data is None:
        return
    container = city_container(ctx, data)
    first_per_district = {}
    for key in sorted(container, key=slug):
        rec = container[key]
        d = district_of(rec)
        if d and slug(d) not in first_per_district:
            first_per_district[slug(d)] = rec
    for d, rec in first_per_district.items():
        ctx.emit("regional/school/ratings", f"regional/school/{d}/ratings.json", rec)


def do_school_boundaries(ctx):
    data = ctx.load("school_boundaries.json")
    entries = data.get("district_boundaries", []) if isinstance(data, dict) else []
    items = entries.items() if isinstance(entries, dict) else ((district_of(e) or pick(e, "name"), e) for e in entries)
    for name, entry in items:
        if name:
            ctx.emit("regional/school/boundary", f"regional/school/{slug(name)}/boundary.json", entry)
        else:
            ctx.warn("regional/school/boundary: entry without a district name skipped")


def do_ospi(ctx):
    data = ctx.load("ospi_school_data.json")
    schools = data.get("schools", []) if isinstance(data, dict) else rows_of(data)
    by_district, by_city = {}, {}
    for sch in schools:
        d = district_of(sch)
        if d:
            by_district.setdefault(slug(d), []).append(sch)
        c = slug(pick(sch, "city", "City"))
        if c and ctx.is_city(c):
            by_city.setdefault(c, []).append(sch)
    for d, items in by_district.items():
        ctx.emit("regional/school/ospi_school_data", f"regional/school/{d}/ospi_school_data.json", items)
    for c, items in by_city.items():
        ctx.emit("neighborhoods/schools", f"neighborhoods/{c}/schools.json", items)
    return schools


# ---------------------------------------------------------------- handlers: sports

def team_lookup(ctx):
    """slug -> row, plus normalized name/alt name -> slug."""
    rows = rows_of(ctx.load("sports_teams.json"))
    teams, names = {}, {}
    for row in rows:
        name = pick(row, "TeamName", "Team Name", "name")
        if not name:
            continue
        s = slug(name)
        teams[s] = row
        names[norm(name)] = s
        for alt_field in ("AltName", "Alt Name", "AlternateName", "alt_name", "Alias"):
            alt = pick(row, alt_field)
            if alt:
                for a in (alt if isinstance(alt, list) else str(alt).split(";")):
                    if str(a).strip():
                        names[norm(a)] = s
    return teams, names


def do_sports(ctx):
    teams, names = team_lookup(ctx)
    for s, row in teams.items():
        ctx.emit("regional/sports/sports_teams", f"regional/sports/{s}/sports_teams.json", row)

    data = ctx.load("sports_data.json")
    for t in (data.get("teams", []) if isinstance(data, dict) else []):
        name = pick(t, "teamName", "TeamName", "name")
        if name:
            ctx.emit("regional/sports/sports_data", f"regional/sports/{slug(name)}/sports_data.json", t)

    data = ctx.load("weekly_sports.json")
    for t in (data.get("teams", []) if isinstance(data, dict) else []):
        s = slug(pick(t, "slug", "teamName", "TeamName"))
        if s:
            if teams and s not in teams:
                ctx.warn(f"regional/sports/weekly_sports: slug {s} is not in sports_teams")
            ctx.emit("regional/sports/weekly_sports", f"regional/sports/{s}/weekly_sports.json", t)

    data = ctx.load("hourly_sports.json")
    if isinstance(data, dict):
        per_team, unmatched = {}, 0
        extras = {k: v for k, v in data.items() if not isinstance(v, (list, dict))}
        for bucket in ("live_games", "upcoming_games"):
            for game in data.get(bucket, []) or []:
                hit = False
                for side in ("home_team", "away_team"):
                    s = names.get(norm(pick(game, side) or ""))
                    if s:
                        hit = True
                        slot = per_team.setdefault(s, {**extras, "live_games": [], "upcoming_games": []})
                        if game not in slot[bucket]:
                            slot[bucket].append(game)
                if not hit:
                    unmatched += 1
        if unmatched:
            ctx.warn(f"regional/sports/hourly_sports: {unmatched} games matched no team")
        for s, payload in per_team.items():
            ctx.emit("regional/sports/hourly_sports", f"regional/sports/{s}/hourly_sports.json", payload)
    return teams


# ---------------------------------------------------------------- handlers: real estate / regional

def do_redfin_migration(ctx):
    data = ctx.load("redfin_migration.json")
    if not isinstance(data, dict):
        return
    # File shape: {"last_updated_utc": ..., "data": {"latest_period": ..., "metros": {"Seattle, WA metro area": {...}}}}
    metros = data
    for step in ("data", "metros"):
        if isinstance(metros.get(step), dict):
            metros = metros[step]
    keys = [k for k, v in metros.items() if isinstance(v, dict) and "seattle" in k.lower()]
    if not keys:
        ctx.warn("realestate/redfin_migration: no Seattle metro key found; outbound and inbound not built")
        return
    key = max(keys, key=lambda k: len(metros[k].get("top_outflow", [])) + len(metros[k].get("top_inflow", [])))
    if len(keys) > 1:
        ctx.warn(f"realestate/redfin_migration: several Seattle keys {keys}; used {key!r}")
    metro = metros[key]
    ctx.emit("realestate/redfin_migration/outbound", "realestate/redfin_migration/outbound.json", metro.get("top_outflow", []))
    ctx.emit("realestate/redfin_migration/inbound", "realestate/redfin_migration/inbound.json", metro.get("top_inflow", []))


def do_redfin_monthly(ctx):
    data = ctx.load("redfin_monthly_stats.json")
    if not isinstance(data, dict):
        return
    for k, v in data.items():
        if k == "last_updated_utc":
            continue
        ctx.emit("realestate/redfin_monthly_stats", f"realestate/redfin_monthly_stats/{key_slug(k)}.json", v)


HEADER_KEYS = {"global_alerts", "trip_dates", "metadata", "meta", "generated_at", "last_updated", "last_updated_utc"}


def do_ferry(ctx):
    t = "regional/transit/ferry_schedules"
    data = ctx.load("ferry_schedules.json")
    if not isinstance(data, dict):
        return
    routes = data.get("routes")
    if isinstance(routes, list):
        routes = {pick(r, "id", "slug", "route"): r for r in routes}
    if not isinstance(routes, dict):
        routes = {k: v for k, v in data.items() if isinstance(v, dict) and k not in HEADER_KEYS}
    header = {k: v for k, v in data.items() if k not in routes and k != "routes"}
    for rid, route in routes.items():
        if rid:
            ctx.emit(t, f"{t}/{key_slug(rid)}.json", route)
    if header:
        ctx.emit(t, f"{t}/global.json", header)


# ---------------------------------------------------------------- indexes

def build_indexes(ctx, schools, teams):
    if ctx.wants("neighborhoods/index"):
        out = []
        for s, info in sorted(ctx.cities.items()):
            row = info["row"]
            out.append({
                "slug": s,
                "name": info["name"],
                "county": pick(row, "County"),
                "school_district": pick(row, "SchoolDistrict", "School District", "district_name"),
                "ospi_id": pick(row, "OSPI", "OSPI ID", "OSPI_ID", "ospi_district_id", "DistrictCode"),
            })
        ctx.emit("neighborhoods/index", "neighborhoods/index.json", out)

    if ctx.wants("regional/school/index") and schools is not None:
        districts, school_map = {}, {}
        for sch in schools:
            d = district_of(sch)
            if not d:
                continue
            ds = slug(d)
            districts.setdefault(ds, {
                "slug": ds,
                "name": d,
                "code": pick(sch, "districtcode", "district_code", "DistrictID", "ospi_district_id", "DistrictOrganizationId"),
            })
            sid = pick(sch, "schoolcode", "school_code", "SchoolID", "school_id", "SchoolOrganizationId", "id")
            if sid not in (None, ""):
                school_map[str(sid)] = ds
        ctx.emit("regional/school/index", "regional/school/index.json",
                 {"districts": [districts[k] for k in sorted(districts)], "schools": school_map})

    if ctx.wants("regional/sports/index") and teams:
        out = []
        for s, row in sorted(teams.items()):
            out.append({
                "slug": s,
                "name": pick(row, "TeamName", "Team Name", "name"),
                "level": pick(row, "Level"),
                "sport": pick(row, "Sport"),
                "gender": pick(row, "Gender"),
            })
        ctx.emit("regional/sports/index", "regional/sports/index.json", out)


# ---------------------------------------------------------------- build

def build_slices(data_dir, enabled):
    """Pure step: read local files, return (ctx). No network."""
    ctx = Ctx(data_dir, enabled)
    ctx.build_city_index()

    def guard(label, fn, *args):
        try:
            return fn(*args)
        except Exception as exc:
            ctx.warn(f"{label}: failed ({type(exc).__name__}: {exc})")
            return None

    for t in ROW_GROUPS:
        if ctx.wants(t):
            guard(t, do_row_group, ctx, t)
    for t in CITY_DICTS:
        if ctx.wants(t) and t != "neighborhoods/school_ratings":
            guard(t, do_city_dict, ctx, t)
    for t in CITY_ROWS:
        if ctx.wants(t):
            guard(t, do_city_rows, ctx, t)

    if ctx.wants("neighborhoods/city_boundaries"):
        guard("city_boundaries", do_city_boundaries, ctx)
    if ctx.any_wanted("neighborhoods/active_alerts", "regional/alerts/global"):
        guard("active_alerts", do_active_alerts, ctx)
    if ctx.wants("neighborhoods/infosparks_stats"):
        guard("infosparks_stats", do_infosparks, ctx)
    if ctx.wants("neighborhoods/market_news"):
        guard("market_news", do_market_news, ctx)
    if ctx.wants("neighborhoods/municipal_feeds"):
        guard("municipal_feeds", do_municipal_feeds, ctx)

    if ctx.any_wanted("neighborhoods/school_ratings", "regional/school/ratings"):
        if ctx.wants("neighborhoods/school_ratings"):
            guard("school_ratings", do_city_dict, ctx, "neighborhoods/school_ratings")
        if ctx.wants("regional/school/ratings"):
            guard("school_ratings (district)", do_school_ratings, ctx)
    if ctx.wants("regional/school/boundary"):
        guard("school_boundaries", do_school_boundaries, ctx)
    schools = None
    if ctx.any_wanted("regional/school/ospi_school_data", "neighborhoods/schools", "regional/school/index"):
        schools = guard("ospi_school_data", do_ospi, ctx)

    teams = None
    if ctx.any_wanted("regional/sports/sports_teams", "regional/sports/sports_data", "regional/sports/weekly_sports",
                      "regional/sports/hourly_sports", "regional/sports/index"):
        teams = guard("sports", do_sports, ctx)

    if ctx.any_wanted("realestate/redfin_migration/outbound", "realestate/redfin_migration/inbound"):
        guard("redfin_migration", do_redfin_migration, ctx)
    if ctx.wants("realestate/redfin_monthly_stats"):
        guard("redfin_monthly_stats", do_redfin_monthly, ctx)
    if ctx.wants("regional/transit/ferry_schedules"):
        guard("ferry_schedules", do_ferry, ctx)

    guard("indexes", build_indexes, ctx, schools, teams)
    return ctx


def serialize(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def remote_etags(r2, bucket):
    etags = {}
    paginator = r2.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket, Prefix=SLICE_PREFIX):
        for obj in page.get("Contents", []):
            etags[obj["Key"]] = obj.get("ETag", "").strip('"')
    return etags


def upload_changed(r2, bucket, payloads):
    """payloads: {path: bytes}. Returns (uploaded, unchanged, failed, orphans)."""
    etags = remote_etags(r2, bucket)
    todo = []
    unchanged = 0
    for path, body in payloads.items():
        key = SLICE_PREFIX + path
        if etags.get(key) == hashlib.md5(body).hexdigest():
            unchanged += 1
        else:
            todo.append((key, body))

    def put(item):
        key, body = item
        try:
            r2.put_object(Bucket=bucket, Key=key, Body=body, ContentType="application/json")
            return True
        except Exception as exc:
            print(f"   ⚠️ Slice upload failed {key}: {exc}")
            return False

    with ThreadPoolExecutor(max_workers=UPLOAD_THREADS) as pool:
        results = list(pool.map(put, todo))
    uploaded = sum(1 for r in results if r)
    wanted = {SLICE_PREFIX + p for p in payloads}
    orphans = sum(1 for k in etags if k not in wanted)
    return uploaded, unchanged, len(results) - uploaded, orphans


def run_slicing(r2, bucket, data_dir):
    """Entry point called by push_r2_data.py. Never raises."""
    result = {"uploaded": 0, "unchanged": 0, "failed": 0, "skipped": True}
    try:
        enabled = fetch_enabled_types()
        if not enabled:
            return result
        print(f"✂️ Slicing: {len(enabled)} slice types enabled in slice_catalog.")
        ctx = build_slices(data_dir, enabled)
        payloads = {p: serialize(o) for p, o in ctx.out.items()}
        total_kb = sum(len(b) for b in payloads.values()) / 1024
        print(f"   Built {len(payloads)} slices ({total_kb:,.0f} KB).")
        for t in sorted(ctx.counts):
            print(f"     {t}: {ctx.counts[t]}")
        missing = sorted(t for t in enabled if t not in ctx.counts)
        if missing:
            print(f"   No slices produced for {len(missing)} enabled types: {', '.join(missing)}")
        for w in ctx.warnings:
            print(f"   ⚠️ {w}")
        uploaded, unchanged, failed, orphans = upload_changed(r2, bucket, payloads)
        print(f"✂️ Slice push ({bucket}): {uploaded} uploaded, {unchanged} unchanged, {failed} failed, "
              f"{orphans} older slices not rebuilt this run (left in place).")
        result.update(uploaded=uploaded, unchanged=unchanged, failed=failed, skipped=False)
    except Exception as exc:
        print(f"   ⚠️ Slicing aborted ({type(exc).__name__}: {exc}). Full files were already uploaded.")
    return result