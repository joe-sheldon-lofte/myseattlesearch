import os
import sys
import json
import datetime
import time
import requests

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

def find_repo_root():
    """Climb from this file until a directory containing scripts/ is found, so the script works from scripts/ or scripts/daily/."""
    path = os.path.dirname(os.path.abspath(__file__))
    while True:
        if os.path.isdir(os.path.join(path, "scripts")):
            return path
        parent = os.path.dirname(path)
        if parent == path:
            return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        path = parent


BASE_DIR = find_repo_root()
DATA_DIR = os.path.join(BASE_DIR, "data")
HOURLY_RATES_PATH = os.path.join(DATA_DIR, "hourly_rates.json")

FRED_ENDPOINT = "https://api.stlouisfed.org/fred/series/observations"
SCOPES = ["https://www.googleapis.com/auth/spreadsheets"]

# Optimal Blue Mortgage Market Indices (daily, business days only) published on FRED.
SERIES = [
    ("30 Year Conventional", "OBMMIC30YF"),
    ("30 Year FHA", "OBMMIFHA30YF"),
    ("30 Year VA", "OBMMIVA30YF"),
]
HEADERS = ["Date"] + [label for label, _ in SERIES]

JSON_DAYS = 31
SHEET_DAYS = 365
SEED_DAYS = 14          # extra lookback so the first day in the window can be forward-filled
MAX_STALE_DAYS = 10     # refuse to publish if FRED's newest observation is older than this
SHEET_TAB = "Rates"


def load_local_env():
    for env_file in [".dev.vars", ".env"]:
        env_path = os.path.join(BASE_DIR, env_file)
        if os.path.exists(env_path):
            try:
                with open(env_path, "r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if not line or line.startswith("#") or "=" not in line:
                            continue
                        k, v = line.split("=", 1)
                        if k and k not in os.environ:
                            os.environ[k] = v.strip().strip("\"'")
            except Exception:
                pass


def now_local():
    if ZoneInfo:
        try:
            return datetime.datetime.now(ZoneInfo("America/Los_Angeles"))
        except Exception:
            pass
    return datetime.datetime.now()


def fetch_series(series_id, api_key, observation_start):
    """Return {date: float} for one FRED series. Errors are redacted so the API key never reaches logs."""
    params = {
        "series_id": series_id,
        "api_key": api_key,
        "file_type": "json",
        "observation_start": observation_start.isoformat(),
        "sort_order": "asc",
    }
    last_error = None
    for attempt in range(1, 4):
        try:
            res = requests.get(FRED_ENDPOINT, params=params, timeout=30)
            if res.status_code == 200:
                observations = res.json().get("observations", [])
                out = {}
                for obs in observations:
                    raw = str(obs.get("value", "")).strip()
                    if not raw or raw == ".":
                        continue  # FRED marks missing values with "."
                    out[datetime.date.fromisoformat(obs["date"])] = float(raw)
                return out
            last_error = f"HTTP {res.status_code}"
        except requests.RequestException as e:
            last_error = type(e).__name__  # exception text can contain the request URL (and key)
        except (ValueError, KeyError) as e:
            last_error = f"bad response ({type(e).__name__})"
        if attempt < 3:
            time.sleep(2 * attempt)
    raise RuntimeError(f"FRED request for {series_id} failed after 3 attempts: {last_error}")


def forward_fill(observations, days, today):
    """Return {date: value} for every calendar day in the window, carrying the last known value forward."""
    known = sorted(observations)
    filled = {}
    idx = -1
    last_value = None
    start = today - datetime.timedelta(days=days - 1)
    # advance to the last observation on or before the window start
    for i, d in enumerate(known):
        if d <= start:
            idx = i
            last_value = observations[d]
        else:
            break
    day = start
    while day <= today:
        while idx + 1 < len(known) and known[idx + 1] <= day:
            idx += 1
            last_value = observations[known[idx]]
        if last_value is not None:
            filled[day] = last_value
        day += datetime.timedelta(days=1)
    return filled


def build_rows(api_key):
    now = now_local()
    today = now.date()
    seed_start = today - datetime.timedelta(days=SHEET_DAYS - 1 + SEED_DAYS)
    time_str = f"{now.hour}:{now:%M:%S}"  # matches the existing "6:21:57" style (no zero-padded hour)

    filled_by_label = {}
    for label, series_id in SERIES:
        obs = fetch_series(series_id, api_key, seed_start)
        if not obs:
            raise RuntimeError(f"FRED returned no observations for {series_id}.")
        newest = max(obs)
        if (today - newest).days > MAX_STALE_DAYS:
            raise RuntimeError(f"{series_id} newest observation ({newest}) is more than {MAX_STALE_DAYS} days old.")
        print(f"   📈 {label} ({series_id}): {len(obs)} observations, newest {newest} = {obs[newest]:.3f}%")
        filled_by_label[label] = forward_fill(obs, SHEET_DAYS, today)

    common_days = set.intersection(*(set(f) for f in filled_by_label.values()))
    rows = []
    for day in sorted(common_days):
        row = {"Date": f"{day.month}/{day.day}/{day.year} {time_str}"}
        for label, _ in SERIES:
            row[label] = f"{filled_by_label[label][day]:.2f}%"
        rows.append(row)

    if len(rows) < JSON_DAYS:
        raise RuntimeError(f"Only {len(rows)} rate rows could be built (need at least {JSON_DAYS}).")
    return rows


def write_json(rows):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp_path = HOURLY_RATES_PATH + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(rows[-JSON_DAYS:], f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, HOURLY_RATES_PATH)
    print(f"   💾 Wrote {min(len(rows), JSON_DAYS)} days to {HOURLY_RATES_PATH}")


def get_sheets_service():
    from google.oauth2.service_account import Credentials
    from googleapiclient.discovery import build

    creds_path = "credentials.json" if os.path.exists("credentials.json") else os.path.join(BASE_DIR, "credentials.json")
    if os.path.exists(creds_path):
        creds = Credentials.from_service_account_file(creds_path, scopes=SCOPES)
    else:
        raw = os.environ.get("GA_GOOGLE_CREDENTIALS")
        if not raw:
            raise RuntimeError("Missing credentials.json and GA_GOOGLE_CREDENTIALS.")
        creds = Credentials.from_service_account_info(json.loads(raw), scopes=SCOPES)
    return build("sheets", "v4", credentials=creds, cache_discovery=False)


def write_sheet(rows):
    sheet_id = (os.environ.get("COMMAND_CENTER_SHEET_ID") or "").strip()
    if not sheet_id:
        raise RuntimeError("COMMAND_CENTER_SHEET_ID is missing.")

    values = [HEADERS] + [[r[h] for h in HEADERS] for r in rows[-SHEET_DAYS:]]
    service = get_sheets_service()
    sheets = service.spreadsheets().values()

    # Overwrite first, then clear any leftover rows below, so the tab is never empty mid-run.
    sheets.update(
        spreadsheetId=sheet_id,
        range=f"{SHEET_TAB}!A1",
        valueInputOption="USER_ENTERED",
        body={"values": values},
    ).execute()
    sheets.clear(
        spreadsheetId=sheet_id,
        range=f"{SHEET_TAB}!A{len(values) + 1}:D",
        body={},
    ).execute()
    print(f"   📝 Wrote {len(values) - 1} days to Command Center '{SHEET_TAB}' tab")


def main():
    print("📈 Running FRED Mortgage Rates Harvest...")
    load_local_env()

    api_key = (os.environ.get("FRED_API") or "").strip()
    if not api_key:
        print("❌ FRED_API is missing. Existing rates left untouched.")
        sys.exit(1)

    try:
        rows = build_rows(api_key)
    except Exception as e:
        print(f"❌ Rates build failed: {e}. Existing rates left untouched.")
        sys.exit(1)

    write_json(rows)

    try:
        write_sheet(rows)
    except Exception as e:
        print(f"❌ Command Center sheet update failed: {type(e).__name__}: {e}")
        sys.exit(1)

    print("✅ Rates harvest complete.")


if __name__ == "__main__":
    main()