"""
Build analysis tables from TaskProtocoller session exports.

Reads every session_data_export_*.zip in a folder (the "Export session data"
download from the admin app) and writes:

    sessions.csv     one row per session: participant, device, timing and the
                     scores of every task and questionnaire   <- the big table
    answers.csv      one row per questionnaire answer (item level)
    recordings.csv   one row per audio recording (duration, file in the zip)
    dataset.xlsx     the same three tables + summary statistics + column help

Sessions listed in session_merges.py are joined first: the repeat session
takes the questionnaires / smell test it left out from the earlier session,
which is then left out of every table.

Usage (from the repository root):
    python analysis/build_dataset.py
    python analysis/build_dataset.py --data-dir D:/exports --out-dir D:/tables

The default output folder is data/combined/, which git ignores like the rest
of data/ - the tables contain participant data and must not be committed.
"""
from __future__ import annotations

import argparse
import json
import re
import zipfile
from collections import Counter
from datetime import datetime
from fnmatch import fnmatch
from pathlib import Path
from statistics import mean, median

import numpy as np
import pandas as pd

import session_merges

REPO = Path(__file__).resolve().parent.parent
SETTING = "remote"  # the lab data gets "lab", so both tables can be stacked

CSV_FILES = {
    "sessions": "sessions_summary.csv",
    "progress": "session_progress.csv",
    "results": "task_results.csv",
    "answers": "questionnaire_answers.csv",
    "recordings": "recordings_index.csv",
}

# Progress events the app logs by itself when a page opens. The first event
# not in this list is the participant's first click = start of the session
# (same rule as the Fieldwork view, backend/scripts/schema/create_views.sql).
AUTO_ACTIONS = {"task_opened", "is_resumed", "vision_step", "auto_play_story"}

# --------------------------------------------------------------------------
# Scoring constants
# --------------------------------------------------------------------------
# CIELUV (u*, v*) of the 16 D-15 caps as the app draws them, in the correct
# order (pilot, caps 1-15). Computed from the Munsell renotation data the app
# uses (frontend/public/assets/vision/realColor.dat, illuminant C white
# point), hues from frontend/src/utils/munsellUtils.js. The physical
# Farnsworth D-15 caps differ slightly from uniform Munsell 5/4, so published
# radii are not exactly reproduced - the C-index below is normalised to the
# perfect arrangement of *these* caps, so 1.0 = perfect in both versions.
D15_LUV = {
    "saturated": [  # Munsell value 5 / chroma 4 (Farnsworth D-15)
        (-16.91, -22.15), (-22.45, -17.36), (-25.08, -10.54), (-25.73, -1.88),
        (-24.60, 6.67), (-22.41, 13.61), (-16.10, 23.86), (-5.36, 33.38),
        (13.49, 36.48), (22.66, 31.28), (29.58, 20.00), (30.16, 12.00),
        (27.66, 5.18), (21.85, -4.88), (15.01, -13.37), (7.25, -20.35)],
    "desaturated": [  # Munsell value 8 / chroma 2 (Lanthony desaturated D-15)
        (-8.51, -8.68), (-11.90, -7.01), (-15.12, -3.84), (-16.14, 1.03),
        (-15.79, 5.35), (-14.47, 9.85), (-10.18, 16.99), (-1.77, 23.85),
        (6.97, 24.33), (11.35, 20.13), (12.67, 10.30), (11.20, 5.67),
        (9.92, 2.56), (7.77, -1.26), (5.57, -4.23), (2.08, -7.56)],
}
D15_PREFIX = {"saturated": "d15_sat", "desaturated": "d15_desat"}

YES = {"ano", "yes"}
NO = {"ne", "no"}
HEARING_RATING = {  # HHIE-S screening question -> 1 (excellent) .. 5 (poor)
    "Výborný": 1, "Velmi dobrý": 2, "Dobrý": 3, "Ucházející": 4, "Špatný": 5,
    "Excellent": 1, "Very good": 2, "Good": 3, "Fair": 4, "Poor": 5,
}
HHIES_POINTS = {"Ano": 4, "Občas": 2, "Ne": 0, "Yes": 4, "Sometimes": 2, "No": 0}
HHIES_SCREENING_ID = "1783259600000"

# Questionnaire answers copied into the sessions table, by question id (ids
# from frontend/src/i18n/<lang>/tasks.json, the same in every language).
# kind: "yes_no" -> 1/0, "number" -> integer, "text" -> as answered.
# RBDSQ and HHIE-S items are summed into scores instead (see score_questionnaires).
QUESTION_COLUMNS = {
    # medical history
    "1789301000003": ("med_speech_voice_problem", "yes_no"),
    "1789301000004": ("med_speech_voice_detail", "text"),
    "1789301000005": ("med_neuro_condition", "yes_no"),
    "1789301000006": ("med_neuro_detail", "text"),
    "1789301000007": ("med_colour_vision_deficit", "yes_no"),
    "1789301000008": ("med_colour_vision_detail", "text"),
    "1789301000009": ("med_face_cosmetic_procedure", "yes_no"),
    "1789301000010": ("med_face_cosmetic_detail", "text"),
    "1789301000011": ("med_face_muscle_condition", "yes_no"),
    "1789301000012": ("med_face_muscle_detail", "text"),
    "1789301000013": ("med_smell_problem", "yes_no"),
    "1789301000014": ("med_smell_detail", "text"),
    # language background
    "1789302000000": ("lang_childhood", "text"),
    "1789302000001": ("lang_best", "text"),
    # feedback
    "1786019770001": ("fb_ease", "number"),
    "1786019770002": ("fb_user_friendly", "number"),
    "1786019770003": ("fb_instructions_clear", "number"),
    "1786019770004": ("fb_audio_guide_helpful", "number"),
    "1786019770005": ("fb_motor_difficulty", "text"),
    "1786019770006": ("fb_hearing_difficulty", "text"),
    "1786019770007": ("fb_distraction", "text"),
    "1786019770008": ("fb_technical_issues", "yes_no"),
    "1786019770009": ("fb_technical_issues_which", "text"),
    "1786019770010": ("fb_frustrating", "yes_no"),
    "1786019770011": ("fb_frustrating_which", "text"),
    "1786019770012": ("fb_enjoyed_which", "text"),
    "1786019770013": ("fb_comment", "text"),
    # follow-up
    "1789303000000": ("contact_consent", "yes_no"),
}

# Column descriptions for the "columns" sheet; first matching pattern wins.
COLUMN_HELP = [
    ("setting", "remote (this app) / lab - for stacking with the laboratory data"),
    ("participant_code", "participant code (External ID in the app) - key to match the lab data"),
    ("session_id", "session id in the app"),
    ("project", "project name"),
    ("protocol", "protocol name and version"),
    ("completed", "1 = protocol finished"),
    ("gender", "gender from the identifiers step"),
    ("birth_year", "birth year from the identifiers step"),
    ("age", "session year minus birth year (can be 1 year too high)"),
    ("mic_check", "microphone check result"),
    ("volume_check", "volume check result"),
    ("export", "export zip the session was read from"),
    ("merged_from", "earlier session of the same participant whose questionnaires / smell test this row "
                    "includes (analysis/session_merges.py); that session is left out of the tables"),
    ("started_at", "first click in the session (server local time)"),
    ("finished_at", "last task saved"),
    ("duration_min", "minutes from started_at to finished_at, breaks included"),
    ("longest_pause_min", "longest time with no logged activity between started_at and finished_at"),
    ("n_resumes", "times the participant came back to the unfinished session (reload / reopened link)"),
    ("device_type", "phone / tablet / computer from the browser's user agent (iPads in Safari report as computer)"),
    ("os", "operating system (Chrome on Android always reports 'Android 10' - shown as 'Android')"),
    ("browser", "browser and major version"),
    ("n_browsers", "different user agents seen in the session log (>1 = switched browser or device)"),
    ("viewport", "browser window size in CSS pixels during the D-15 task"),
    ("device_pixel_ratio", "physical pixels per CSS pixel"),
    ("user_agent", "full user agent string"),
    ("sdmt_correct", "SDMT score: correct responses in 90 s"),
    ("sdmt_taps", "SDMT responses in total"),
    ("sdmt_errors", "SDMT wrong responses"),
    ("sdmt_accuracy_pct", "SDMT correct / total in %"),
    ("sdmt_rt_median_ms", "SDMT median time from symbol shown to tap"),
    ("sdmt_span_s", "SDMT seconds from first symbol to last tap; well under 90 = stopped early / invalid"),
    ("d15_*_status", "D-15 completion status (completed / timed_out)"),
    ("d15_*_order", "D-15 caps in the order arranged, pilot = 0; 0 1 2 ... 15 = perfect"),
    ("d15_*_minor_errors", "D-15 steps that skip one cap (|difference| = 2)"),
    ("d15_*_major_errors", "D-15 steps that skip two or more caps (|difference| >= 3)"),
    ("d15_*_c_index", "Vingrys & King-Smith confusion index: major radius / major radius of the perfect order (1 = perfect, higher = worse)"),
    ("d15_*_s_index", "Vingrys & King-Smith selectivity index: major / minor radius (high = errors along one axis)"),
    ("d15_*_tes", "Vingrys & King-Smith total error score: sqrt(major^2 + minor^2) in CIELUV units"),
    ("d15_*_angle", "Vingrys & King-Smith confusion angle in degrees (direction of the major axis in u*v*)"),
    ("d15_*_time_s", "D-15 time to arrange the caps"),
    ("d15_*_moves", "D-15 cap placements"),
    ("d15_*_undos", "D-15 undo actions"),
    ("d15_*_resets", "D-15 reset actions"),
    ("d15_trial_ok", "1 = the practice arrangement was correct"),
    ("d15_setup_*", "D-15 setup checklist answer (done / cannot)"),
    ("smell_completed", "1 = smell test finished"),
    ("smell_items", "scent boxes answered"),
    ("smell_correct", "scents identified correctly"),
    ("smell_scored", "scents with a known correct answer"),
    ("smell_missed", "real scents answered 'I smell nothing'"),
    ("smell_intensity_mean", "mean rated intensity of the real scents (blank box left out)"),
    ("smell_pleasantness_mean", "mean rated pleasantness of the real scents (blank box left out)"),
    ("smell_no_scent_ok", "1 = the blank box correctly answered 'I smell nothing'"),
    ("smell_*_ok", "1 = this scent identified correctly"),
    ("smell_*_intensity", "rated intensity of this scent"),
    ("smell_*_pleasantness", "rated pleasantness of this scent"),
    ("rbdsq_total", "RBDSQ score: 'yes' answers, 0-13"),
    ("rbdsq_items", "RBDSQ items answered (13 = all)"),
    ("hearing_self_rating", "self-rated hearing (HHIE-S screening question)"),
    ("hearing_self_rating_score", "self-rated hearing, 1 = excellent .. 5 = poor"),
    ("hhies_total", "HHIE-S score 0-40 (yes 4, sometimes 2, no 0); only asked when hearing is rated fair/poor"),
    ("hhies_items", "HHIE-S items answered (10 = all)"),
    ("med_*_detail", "medical history: free-text detail"),
    ("med_*", "medical history: 1 = yes, 0 = no"),
    ("lang_*_other", "language: free text for 'other'"),
    ("lang_childhood", "language(s) spoken at home as a child"),
    ("lang_best", "language(s) the participant thinks in / knows best"),
    ("fb_ease", "feedback 1-5: how easy were the tasks"),
    ("fb_user_friendly", "feedback 1-5: how user-friendly overall"),
    ("fb_instructions_clear", "feedback 1-5: how clear were the instructions"),
    ("fb_audio_guide_helpful", "feedback 1-5: how helpful was the audio guide"),
    ("fb_technical_issues", "feedback: technical issues, 1 = yes"),
    ("fb_frustrating", "feedback: a task was frustrating, 1 = yes"),
    ("fb_*", "feedback answer as given"),
    ("contact_consent", "agrees to be contacted for the follow-up (lab) test, 1 = yes"),
    ("n_recordings", "task recordings saved"),
    ("mic_check_attempts", "microphone check recordings saved"),
    ("rec_*_s", "recording length in seconds (task, repeat)"),
]


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------
def parse_json(text):
    try:
        return json.loads(text) if text else None
    except json.JSONDecodeError:
        return None


def parse_time(text):
    try:
        return datetime.fromisoformat(text) if text else None
    except ValueError:
        return None


def to_int(value):
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def yes_no(answer):
    """'Ano' / 'Yes, I agree.' -> 1, 'Ne' / 'No' -> 0, anything else -> None."""
    first = re.split(r"[\s,.]", (answer or "").strip(), maxsplit=1)[0].lower()
    return 1 if first in YES else 0 if first in NO else None


def snake(name):
    """syllableRepeating -> syllable_repeating"""
    return re.sub(r"(?<=[a-z])(?=[A-Z])", "_", name).lower()


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------
def load_exports(data_dir: Path):
    """All export zips merged: ({table: DataFrame}, {session id: log text}).

    A session found in several exports is taken from the newest one only
    (exports are named by time, so the newest sorts last)."""
    zips = sorted(data_dir.glob("session_data_export_*.zip"))
    if not zips:
        raise SystemExit(f"No session_data_export_*.zip files in {data_dir}")
    parts = {key: [] for key in CSV_FILES}
    logs = {}
    for zp in zips:
        with zipfile.ZipFile(zp) as z:
            names = set(z.namelist())
            for key, name in CSV_FILES.items():
                if name in names:
                    with z.open(name) as f:
                        df = pd.read_csv(f, dtype=str, keep_default_na=False, encoding="utf-8-sig")
                    if key == "sessions":  # exports before 2026-12-17 call external_id participant_name
                        df = df.rename(columns={"participant_name": "external_id"})
                    df["export"] = zp.name
                    parts[key].append(df)
            for name in names:
                m = re.fullmatch(r"logs/session_(\d+)_log\.txt", name)
                if m:  # newer exports overwrite older ones
                    logs[m.group(1)] = z.read(name).decode("utf-8", errors="replace")

    tables = {key: pd.concat(dfs, ignore_index=True) if dfs else pd.DataFrame(columns=["session_id", "export"])
              for key, dfs in parts.items()}
    newest = tables["sessions"].groupby("session_id")["export"].max()
    for key, df in tables.items():
        owner = df["session_id"].map(newest).fillna(df["export"])
        tables[key] = df[df["export"] == owner].reset_index(drop=True)
    return tables, logs, zips


def apply_merges(tables, logs, merges=session_merges.MERGES):
    """Repeat sessions take over what they left out from the earlier session
    (analysis/session_merges.py); the earlier session is then dropped from every
    table. Changes tables and logs in place, returns messages to print."""
    sids = set(tables["sessions"]["session_id"])
    done = [m for m in merges if m["session"] in sids and m["from"] in sids]
    notes = [f"S{m['session']}: earlier session S{m['from']} not in the exports - nothing borrowed"
             for m in merges if m["session"] in sids and m["from"] not in sids]
    new_a, new_r = session_merges.borrow(tables["answers"].to_dict("records"),
                                         tables["results"].to_dict("records"), done)
    for key, new in (("answers", new_a), ("results", new_r)):
        tables[key] = pd.concat([tables[key], pd.DataFrame(new, columns=[*tables[key].columns, "from_session_id"])],
                                ignore_index=True)
        tables[key]["from_session_id"] = tables[key]["from_session_id"].fillna("")
    replaced = {m["from"]: m["session"] for m in done}
    for key, df in tables.items():
        tables[key] = df[~df["session_id"].isin(replaced)].reset_index(drop=True)
    for src in replaced:
        logs.pop(src, None)
    merged_from = {tgt: src for src, tgt in replaced.items()}
    tables["sessions"]["merged_from"] = [merged_from.get(s, "") for s in tables["sessions"]["session_id"]]
    got = session_merges.summary(new_a, new_r)
    for m in done:
        notes.append(f"S{m['session']} takes {', '.join(got.get(m['session'], [])) or 'nothing'} "
                     f"from S{m['from']}; S{m['from']} left out")
    return notes


def by_session(df):
    """{session id: [row dict, ...]}"""
    return {sid: g.to_dict("records") for sid, g in df.groupby("session_id", sort=False)}


# --------------------------------------------------------------------------
# Session, timing and device
# --------------------------------------------------------------------------
def session_info(s):
    ident = parse_json(s.get("identifiers")) or {}  # first_name deliberately left out
    started = parse_time(s.get("session_started_at"))
    birth = to_int(ident.get("birth_year"))
    return {
        "setting": SETTING,
        "participant_code": s["external_id"],
        "session_id": int(s["session_id"]),
        "project": s["project_name"],
        "protocol": f'{s["protocol_name"]} v{s["protocol_version"]}',
        "completed": int(s["completed"] == "yes"),
        "gender": ident.get("gender") or None,
        "birth_year": birth,
        "age": started.year - birth if started and birth else None,
        "mic_check": s.get("mic_check_result") or None,
        "volume_check": s.get("volume_check_result") or None,
        "export": s["export"],
        "merged_from": to_int(s.get("merged_from")),
    }


def timing(events):
    """Start, end, duration, longest pause and resumes from session_progress."""
    ev = sorted((t, e["action"]) for e in events if (t := parse_time(e["timestamp"])))
    if not ev:
        return {}
    start = next((t for t, a in ev if a not in AUTO_ACTIONS), None)
    if start is None:
        return {"started_at": None}  # link opened, nothing clicked
    saved = [t for t, a in ev if a == "task_saved"]
    end = max(saved) if saved else ev[-1][0]
    times = [t for t, _ in ev if start <= t <= end]
    gaps = [(b - a).total_seconds() for a, b in zip(times, times[1:])]
    return {
        "started_at": start,
        "finished_at": end,
        "duration_min": round((end - start).total_seconds() / 60, 1),
        "longest_pause_min": round(max(gaps, default=0) / 60, 1),
        "n_resumes": sum(a == "is_resumed" and start <= t <= end for t, a in ev),
    }


def describe_user_agent(ua):
    """(device type, OS, browser) from a user agent string."""
    if "iPad" in ua:
        kind = "tablet"
    elif "iPhone" in ua or ("Android" in ua and "Mobile" in ua):
        kind = "phone"
    elif "Android" in ua:
        kind = "tablet"
    else:
        kind = "computer"

    if m := re.search(r"Android ([\d.]+)", ua):
        # Chrome's reduced user agent always says "Android 10; K"
        os_name = "Android" if "; K)" in ua else f"Android {m.group(1).split('.')[0]}"
    elif m := re.search(r"(?:iPhone|CPU) OS (\d+)", ua):
        os_name = f"iOS {m.group(1)}"
    else:
        os_name = next((name for key, name in (("Windows", "Windows"), ("Mac OS X", "macOS"),
                                               ("CrOS", "ChromeOS"), ("Linux", "Linux")) if key in ua), "?")

    for pattern, name in ((r"SamsungBrowser/(\d+)", "Samsung Internet"), (r"SznProhlizec/(\d+)", "Seznam"),
                          (r"EdgA?/(\d+)", "Edge"),
                          (r"OPR/(\d+)", "Opera"), (r"(?:Firefox|FxiOS)/(\d+)", "Firefox"),
                          (r"CriOS/(\d+)", "Chrome"), (r"Chrome/(\d+)", "Chrome"),
                          (r"Version/(\d+).*Safari", "Safari")):
        if m := re.search(pattern, ua):
            return kind, os_name, f"{name} {m.group(1)}"
    return kind, os_name, "?"


def device_info(log_text, events):
    """Device from the session log's user agents (the most frequent one),
    screen size from the D-15 progress events."""
    out = {}
    uas = [ua for ua in re.findall(r"^\s*User-Agent:\s*(.+?)\s*$", log_text or "", flags=re.M)
           if "(compatible;" not in ua]  # bots, e.g. Google-Read-Aloud fetching the page once
    if uas:
        ua = Counter(uas).most_common(1)[0][0]
        out["device_type"], out["os"], out["browser"] = describe_user_agent(ua)
        out["n_browsers"] = len(set(uas))
    screen = next((d for e in events if e["action"].startswith("vision_")
                   and "viewport" in (d := parse_json(e["details"]) or {})), None)
    if screen:
        out["viewport"] = screen["viewport"]
        out["device_pixel_ratio"] = round(screen.get("devicePixelRatio") or 0, 2) or None
    if uas:
        out["user_agent"] = ua
    return out


# --------------------------------------------------------------------------
# Tasks
# --------------------------------------------------------------------------
def score_sdmt(payload):
    r = payload.get("result") or {}
    ev = r.get("events") or []
    out = {"sdmt_correct": r.get("correctTaps"), "sdmt_taps": r.get("totalTaps"),
           "sdmt_errors": (r.get("totalTaps") or 0) - (r.get("correctTaps") or 0),
           "sdmt_accuracy_pct": r.get("correctPercentage")}
    if ev:
        out["sdmt_rt_median_ms"] = round(median(e["tapTimestamp"] - e["appearTimestamp"] for e in ev))
        out["sdmt_span_s"] = round((ev[-1]["tapTimestamp"] - ev[0]["appearTimestamp"]) / 1000, 1)
    return out


def d15_moments(order, luv):
    """Vingrys & King-Smith (1988) moment-of-inertia analysis of one arrangement.

    order: cap numbers in the order arranged, pilot (0) first.
    Returns (major radius, minor radius, angle of the major axis in degrees)."""
    steps = np.diff(np.asarray(luv)[list(order)], axis=0)  # colour difference of each step
    eigval, eigvec = np.linalg.eigh(steps.T @ steps)       # principal axes, ascending
    minor, major = np.sqrt(eigval / len(steps))
    du, dv = eigvec[:, 1]
    angle = np.degrees(np.arctan(dv / du)) if du else 90.0
    return float(major), float(minor), float(angle)


def score_d15(payload):
    """Scores of one D-15 version (saturated / desaturated)."""
    version = payload.get("version")
    if version not in D15_PREFIX:
        return {}
    p = D15_PREFIX[version]
    met = payload.get("metrics") or {}
    order = payload.get("resultIndices") or []
    out = {f"{p}_status": payload.get("completionStatus"),
           f"{p}_order": " ".join(map(str, order))}
    if sorted(order) == list(range(16)) and order[0] == 0:
        diffs = [abs(b - a) for a, b in zip(order, order[1:])]
        major, minor, angle = d15_moments(order, D15_LUV[version])
        perfect, _, _ = d15_moments(range(16), D15_LUV[version])
        out.update({
            f"{p}_minor_errors": sum(d == 2 for d in diffs),
            f"{p}_major_errors": sum(d >= 3 for d in diffs),
            f"{p}_c_index": round(major / perfect, 2),
            f"{p}_s_index": round(major / minor, 2),
            f"{p}_tes": round(float(np.hypot(major, minor)), 2),
            f"{p}_angle": round(angle, 1),
        })
    out.update({f"{p}_time_s": round(met["totalDurationMs"] / 1000, 1) if met.get("totalDurationMs") else None,
                f"{p}_moves": met.get("totalMoves"), f"{p}_undos": met.get("totalUndos"),
                f"{p}_resets": met.get("totalResets")})
    return out


def d15_practice(payloads):
    """Practice trial and setup checklist - saved with the first D-15 version only."""
    out = {}
    for payload in payloads:
        if trial := (payload.get("trial") or {}).get("resultIndices"):
            out["d15_trial_ok"] = int(trial == sorted(trial))
        for item, answer in (payload.get("environmentSettings") or {}).items():
            out[f"d15_setup_{item}"] = answer
    return out


def score_smell(payload):
    items = list((payload.get("answers") or {}).values())
    # the blank box ("no_scent") checks false positives; ratings count for real scents only
    real = [a for a in items if a.get("correctScent") != "no_scent"]
    out = {"smell_completed": int(bool(payload.get("completed"))), "smell_items": len(items),
           "smell_correct": payload.get("correctCount"), "smell_scored": payload.get("scoredCount"),
           "smell_missed": sum(a.get("scent") == "no_scent" for a in real)}
    for key in ("intensity", "pleasantness"):
        values = [a[key] for a in real if a.get(key) is not None]
        out[f"smell_{key}_mean"] = round(mean(values), 2) if values else None
    for i, a in enumerate(items, 1):
        scent = a.get("correctScent") or f"item{i}"
        if "correct" in a:
            out[f"smell_{scent}_ok"] = int(a["correct"])
        if scent != "no_scent":
            for key in ("intensity", "pleasantness"):
                out[f"smell_{scent}_{key}"] = a.get(key)
    return out


def score_tasks(results):
    """All task scores of one session, from the last save of each task."""
    last = {}  # (category, D-15 version) -> payload
    for r in sorted(results, key=lambda r: r["created_at"]):
        payload = parse_json(r["payload"]) or {}
        last[(r["task_category"], payload.get("version"))] = payload
    d15 = [p for (cat, _), p in last.items() if cat.startswith("d15")]
    sdmt = [p for (cat, _), p in last.items() if cat == "sdmt"]
    smell = [p for (cat, _), p in last.items() if cat == "smell"]

    out = {}
    for p in sdmt:
        out.update(score_sdmt(p))
    for version in D15_PREFIX:  # saturated first, so the columns keep the same order
        for p in d15:
            if p.get("version") == version:
                out.update(score_d15(p))
    out.update(d15_practice(d15))
    for p in smell:
        out.update(score_smell(p))
    return out


# --------------------------------------------------------------------------
# Questionnaires
# --------------------------------------------------------------------------
def score_questionnaires(answers):
    """Questionnaire scores and selected answers of one session."""
    last = {}
    for a in sorted(answers, key=lambda a: a.get("created_at", "")):
        last[(a["questionnaire"], a["question_id"])] = a["answer"]

    rbdsq = [ans for (q, _), ans in last.items() if q == "rbdsq"]
    hhies = [ans for (q, qid), ans in last.items() if q == "hhies" and qid != HHIES_SCREENING_ID]
    rating = next((ans for (_, qid), ans in last.items() if qid == HHIES_SCREENING_ID), None)
    out = {
        "rbdsq_total": sum(yes_no(a) == 1 for a in rbdsq) if rbdsq else None,
        "rbdsq_items": len(rbdsq) or None,
        "hearing_self_rating": rating,
        "hearing_self_rating_score": HEARING_RATING.get(rating),
        "hhies_total": sum(HHIES_POINTS.get(a, 0) for a in hhies) if hhies else None,
        "hhies_items": len(hhies) or None,
    }
    for qid, (column, kind) in QUESTION_COLUMNS.items():
        answer = next((ans for (_, q), ans in last.items() if q == qid), None)
        out[column] = (yes_no(answer) if kind == "yes_no" else to_int(answer) if kind == "number"
                       else answer) if answer is not None else None
        other = next((ans for (_, q), ans in last.items() if q.startswith(f"{qid}__freeText__")), None)
        if other:
            out[f"{column}_other"] = other
    return out


# --------------------------------------------------------------------------
# Recordings
# --------------------------------------------------------------------------
def recording_columns(recs):
    tasks = [r for r in recs if r["type"] == "task_recording"]
    out = {"n_recordings": len(tasks), "mic_check_attempts": sum(r["type"] == "mic_check" for r in recs)}
    for r in sorted(tasks, key=lambda r: (r["created_at"], r["repeat_index"])):
        out[f"rec_{snake(r['task_category'])}_{r['repeat_index']}_s"] = to_int(r["duration_seconds"])
    return out


# --------------------------------------------------------------------------
# Building the tables
# --------------------------------------------------------------------------
def build(data_dir: Path, merges=session_merges.MERGES):
    tables, logs, zips = load_exports(data_dir)
    notes = apply_merges(tables, logs, merges)
    progress, results = by_session(tables["progress"]), by_session(tables["results"])
    answers, recs = by_session(tables["answers"]), by_session(tables["recordings"])
    sessions = sorted(tables["sessions"].to_dict("records"), key=lambda s: int(s["session_id"]))

    sections = [
        lambda s, sid: session_info(s),
        lambda s, sid: timing(progress.get(sid, [])),
        lambda s, sid: device_info(logs.get(sid), progress.get(sid, [])),
        lambda s, sid: score_tasks(results.get(sid, [])),
        lambda s, sid: score_questionnaires(answers.get(sid, [])),
        lambda s, sid: recording_columns(recs.get(sid, [])),
    ]
    # one DataFrame per section keeps each section's columns together
    parts = [pd.DataFrame([section(s, s["session_id"]) for s in sessions]) for section in sections]
    wide = pd.concat(parts, axis=1).convert_dtypes()
    wide = wide[others_next_to_base(list(wide.columns))]

    code = {s["session_id"]: s["external_id"] for s in sessions}
    lead = lambda df: df.assign(setting=SETTING, participant_code=df["session_id"].map(code))  # noqa: E731

    long_answers = lead(tables["answers"])[
        ["setting", "participant_code", "session_id", "questionnaire", "question_id", "question_text",
         "answer", "repeat_index", "created_at", "export", "from_session_id"]]
    long_answers = long_answers.assign(
        column=long_answers["question_id"].map(lambda q: QUESTION_COLUMNS.get(q, (None,))[0]))

    recordings = lead(tables["recordings"]).rename(columns={"task_category": "task", "repeat_index": "repeat",
                                                            "duration_seconds": "duration_s"})
    recordings["task"] = recordings["task"].replace("", "mic_check")
    recordings["file_in_zip"] = "data/" + recordings["filename"]
    recordings = recordings[["setting", "participant_code", "session_id", "type", "task", "repeat",
                             "duration_s", "created_at", "filename", "export", "file_in_zip"]]
    return wide, long_answers.convert_dtypes(), recordings.convert_dtypes(), zips, notes


def others_next_to_base(columns):
    """Move each free-text '<column>_other' right after '<column>'."""
    others = [c for c in columns if c.endswith("_other") and c[:-6] in columns]
    ordered = []
    for c in columns:
        if c not in others:
            ordered += [c] + [o for o in others if o[:-6] == c]
    return ordered


def column_help(columns):
    return pd.DataFrame({"column": columns,
                         "description": [next((d for p, d in COLUMN_HELP if fnmatch(c, p)), "") for c in columns]})


def summaries(wide):
    """Descriptive statistics of the numeric columns, counts of the categorical ones."""
    numeric = wide.select_dtypes("number").drop(columns=["session_id"], errors="ignore")
    stats = numeric.agg(["count", "mean", "std", "min", "median", "max"]).T.round(2)
    stats.insert(0, "column", stats.index)
    counts = []
    for col in wide.columns:
        values = wide[col].dropna()
        if col not in numeric and 0 < values.nunique() <= 12:
            counts += [{"column": col, "value": v, "n": n} for v, n in values.value_counts().items()]
    return stats.reset_index(drop=True), pd.DataFrame(counts)


def write_outputs(out_dir: Path, wide, long_answers, recordings):
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, df in (("sessions", wide), ("answers", long_answers), ("recordings", recordings)):
        df.to_csv(out_dir / f"{name}.csv", index=False, encoding="utf-8-sig")  # BOM: Excel reads Czech right

    stats, counts = summaries(wide)
    sheets = {"sessions": wide, "answers": long_answers, "recordings": recordings,
              "summary": stats, "counts": counts, "columns": column_help(list(wide.columns))}
    with pd.ExcelWriter(out_dir / "dataset.xlsx", engine="openpyxl") as xl:
        for name, df in sheets.items():
            df.to_excel(xl, sheet_name=name, index=False)
            ws = xl.sheets[name]
            ws.freeze_panes = "C2" if name == "sessions" else "A2"
            ws.auto_filter.ref = ws.dimensions
            for cells in ws.columns:  # rough column width from the content
                width = max(len(str(c.value)) if c.value is not None else 0 for c in cells[:200])
                ws.column_dimensions[cells[0].column_letter].width = min(max(width, 8) + 2, 50)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", type=Path, default=REPO / "data", help="folder with the export zips (default: data/)")
    ap.add_argument("--out-dir", type=Path, help="where to write the tables (default: <data-dir>/combined/)")
    args = ap.parse_args(argv)
    out_dir = args.out_dir or args.data_dir / "combined"

    wide, long_answers, recordings, zips, notes = build(args.data_dir)
    write_outputs(out_dir, wide, long_answers, recordings)

    print(f"Read {len(zips)} exports: {len(wide)} sessions, {int(wide['completed'].sum())} completed, "
          f"{wide['participant_code'].nunique()} participants")
    for note in notes:
        print(f"Joined sessions: {note}")
    print(f"sessions.csv    {wide.shape[0]} rows x {wide.shape[1]} columns")
    print(f"answers.csv     {len(long_answers)} rows")
    print(f"recordings.csv  {len(recordings)} rows")
    print(f"Written to {out_dir}")


if __name__ == "__main__":
    main()
