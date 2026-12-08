"""
Face tracking in the retelling task (the only task that records the face):
frame rate and what limits it, whether the face was found, where it sat in the
camera image and how much the head moved.

    python analysis/face.py                       # data/combined/sessions.csv
    python analysis/face.py path/to/sessions.csv

Each session's landmark file (*.json.gz) and the face-tracking entry of its
log are read from the export zip named in sessions.csv (run build_dataset.py
first; the zips are looked up in the folder above the table's folder). Writes
face.csv (one row per session) and face.png next to the table, prints a summary
and shows the figure.

The landmarks are MediaPipe FaceLandmarker's 478 points per frame; x and y are
fractions of the camera image width and height (0..1 from the top-left corner,
as the camera sees it - not mirrored like the preview). The phone analyses
camera frames one after another as fast as it can: a frame either has a face
(landmarks saved) or not (only its time saved).
"""
import gzip
import json
import re
import sys
import zipfile
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.lines import Line2D
from matplotlib.patches import Patch, Rectangle

TABLE = Path(__file__).resolve().parent.parent / "data" / "combined" / "sessions.csv"
EYE_OUTER_R, EYE_OUTER_L = 33, 263  # landmark ids of the outer eye corners (participant's right / left)
SLOW_FPS = 5        # frames analysed per second below this -> slow device
FOUND_WARN = 95     # % of analysed frames with a face below this -> face lost
CUT_OFF_WARN = 5    # % of face frames with landmarks outside the image above this -> face cut off
MOVE_WARN = 0.18    # head movement (face widths) above this is labelled in the figure
GROUPS = {"Android phone": "#257de0", "iPhone": "#f47230", "computer": "#00b894"}
TEXT, MUTED, AXIS = "#191919", "#666666", "#c2c2c2"
LOG_HEAD = re.compile(r"^\[(\d{4}-\d\d-\d\dT[\d:.]+Z)\] \[(\w+)\] \[(\w+)\] (.*)$")
COLUMNS = ["session_id", "group", "device_type", "os", "browser", "delegate", "camera", "camera_fps",
           "detect_ms_median", "detect_ms_p95", "frames_face", "frames_no_face", "span_s", "processed_fps",
           "face_fps", "tracking_fps", "face_found_pct", "longest_gap_s", "face_x", "face_y", "face_width",
           "face_height", "face_width_px", "face_cut_off_pct", "head_motion", "roll_deg", "roll_sd_deg", "note"]


# --------------------------------------------------------------------------
# Reading
# --------------------------------------------------------------------------
def log_entries(text, message):
    """Details (dict) of every log entry with this message. An entry is a
    '[ts] [SOURCE] [LEVEL] message' line, then indented lines; Details is a JSON
    block ending at a blank line."""
    blocks, block = [], None
    for line in text.splitlines() + [""]:
        m = LOG_HEAD.match(line)
        if m:
            block = [] if m.group(4) == message else None
            if block is not None:
                blocks.append(block)
        elif block is not None:
            s = line.strip()
            if s.startswith("Details:"):
                block.append(s[len("Details:"):])
            elif block and s:
                block.append(line)
            elif block:  # a blank line ends the Details block
                block = None
    details = []
    for lines in blocks:
        try:
            details.append(json.loads("\n".join(lines)))
        except json.JSONDecodeError:
            pass
    return details


def read_landmarks(raw):
    """(face frame times, no-face frame times, x, y) from a gzipped landmark file:
    times in ms on the camera clock, x / y as (frames, 478) arrays."""
    d = json.loads(gzip.decompress(raw))
    if d.get("format") != "transposed-v1":
        raise ValueError(f"landmark format {d.get('format')!r}")
    n, k = d["frameCount"], d["landmarkCount"]
    t = np.array(d.get("captureTimestamps") or d["timestamps"], dtype=float)
    no_face = np.array(d.get("noFaceCaptureTimestamps") or d.get("noFaceTimestamps") or [], dtype=float)
    # landmark-major: index = landmark * frameCount + frame
    x, y = (np.array([np.nan if v is None else v for v in d[c]], dtype=float).reshape(k, n).T for c in "xy")
    return t, no_face, x, y


def tracking_entry(log_text, frames):
    """The video_recording_finalized log entry of a landmark file. A retaken recording logs
    one per take: the one with the same number of face frames, else the last one."""
    entries = log_entries(log_text, "video_recording_finalized")
    same = [e for e in entries if e.get("framesWithFace") == frames]
    return (same or entries or [{}])[-1]


def device_group(device_type, os_name):
    if device_type == "computer":
        return "computer"
    return "iPhone" if str(os_name).startswith("iOS") else "Android phone"


# --------------------------------------------------------------------------
# Measures
# --------------------------------------------------------------------------
def face_metrics(t, no_face, x, y, cam_w, cam_h):
    """One recording's numbers. Distances and angles are computed in pixels, because
    x and y are fractions of different sides of the image."""
    out = {}
    analysed = np.sort(np.concatenate([t, no_face]))
    span = (analysed[-1] - analysed[0]) / 1000
    dt = np.diff(t)
    out.update(frames_face=len(t), frames_no_face=len(no_face), span_s=round(span, 1),
               processed_fps=round(len(analysed) / span, 1),       # every analysed frame
               face_fps=round(len(t) / span, 1),                   # frames with a face
               tracking_fps=round(1000 / np.median(dt), 1),        # rate while the face is tracked
               face_found_pct=round(100 * len(t) / len(analysed), 1),
               longest_gap_s=round(dt.max() / 1000, 1))

    w, h = (cam_w, cam_h) if cam_w and cam_h else (1, 1)
    X, Y = x * w, y * h
    left, right, top, bottom = np.nanmin(X, 1), np.nanmax(X, 1), np.nanmin(Y, 1), np.nanmax(Y, 1)
    width_px = np.nanmedian(right - left)
    out.update(face_x=np.nanmedian((left + right) / 2) / w, face_y=np.nanmedian((top + bottom) / 2) / h,
               face_width=width_px / w, face_height=np.nanmedian(bottom - top) / h)
    out = {k: round(float(v), 3) if k.startswith("face_") else v for k, v in out.items()}
    out["face_width_px"] = round(float(width_px)) if cam_w else np.nan
    out["face_cut_off_pct"] = round(100 * float(((x < 0) | (x > 1) | (y < 0) | (y > 1)).any(1).mean()), 1)
    cx, cy = (left + right) / 2, (top + bottom) / 2
    out["head_motion"] = round(float(np.hypot(np.nanstd(cx), np.nanstd(cy)) / width_px), 3)
    roll = np.degrees(np.arctan2(Y[:, EYE_OUTER_L] - Y[:, EYE_OUTER_R], X[:, EYE_OUTER_L] - X[:, EYE_OUTER_R]))
    out["roll_deg"] = round(float(np.nanmedian(roll)), 1)
    out["roll_sd_deg"] = round(float(np.nanstd(roll)), 1)
    return out


def session_row(s, data_dir):
    sid = str(s["session_id"])
    row = {"session_id": sid, "group": device_group(s["device_type"], s["os"]),
           "device_type": s["device_type"], "os": s["os"], "browser": s["browser"]}
    with zipfile.ZipFile(data_dir / s["export"]) as z:
        names = z.namelist()
        files = sorted(n for n in names if re.fullmatch(rf"data/S{sid}_O\d+_Cretelling_R\d+_D.+\.json\.gz", n))
        log_name = f"logs/session_{sid}_log.txt"
        log = z.read(log_name).decode("utf-8", errors="replace") if log_name in names else ""
        if not files:
            return {**row, "note": "no landmark file"}
        t, no_face, x, y = read_landmarks(z.read(files[-1]))  # the last take
    e = tracking_entry(log, len(t))
    cam, det = e.get("camera") or {}, e.get("detectMs") or {}
    row.update(delegate=e.get("delegate"), camera=f"{cam['width']}x{cam['height']}" if cam else None,
               camera_fps=e.get("cameraFps"), detect_ms_median=det.get("median"), detect_ms_p95=det.get("p95"))
    if len(t) < 2:
        return {**row, "frames_face": len(t), "frames_no_face": len(no_face), "note": "face never found"}
    return {**row, **face_metrics(t, no_face, x, y, cam.get("width"), cam.get("height"))}


def build(sessions, data_dir):
    return pd.DataFrame([session_row(s, data_dir) for _, s in sessions.iterrows()]).reindex(columns=COLUMNS)


# --------------------------------------------------------------------------
# Figure
# --------------------------------------------------------------------------
def legend_handles(groups):
    """One legend for the whole figure: device colours and the marks of the frame-rate bars."""
    return [Patch(color=GROUPS[g], label=g) for g in GROUPS if g in set(groups)] + [
        Patch(color="#999999", alpha=0.3, label="analysed, no face found"),
        Line2D([], [], marker="_", markersize=9, markeredgewidth=1.6, color=TEXT, linestyle="",
               label="rate the camera delivered")]


def plot_rate(ax, f):
    """Frames per second, one bar per session: with a face (solid), analysed but no face
    found (light), and the rate the camera delivered (tick)."""
    f = f.sort_values("face_fps", ascending=False)
    x = np.arange(len(f))
    colors = f["group"].map(GROUPS)
    ax.bar(x, f["processed_fps"], width=0.72, color=colors, alpha=0.3, linewidth=0)
    ax.bar(x, f["face_fps"], width=0.72, color=colors, linewidth=0)
    ax.scatter(x, f["camera_fps"], marker="_", s=70, linewidth=1.6, color=TEXT, zorder=3)
    ax.set_xticks(x, f["session_id"], rotation=90, fontsize=7)
    ax.set(xlim=(-0.7, len(f) - 0.3), ylabel="Frames per second", xlabel="Session")
    ax.set_title("Frames with a face per second, fastest first", fontsize=10)
    ax.tick_params(axis="x", length=0)
    ax.spines[["top", "right"]].set_visible(False)


def plot_speed(ax, f):
    """Detection time per frame against frames analysed per second: the curve is one frame
    per detection, capped by a 30 fps camera. Points under the curve wait for the camera."""
    ms = np.geomspace(8, 400, 200)
    ax.plot(ms, np.minimum(30, 1000 / ms), color=AXIS, linestyle="--", linewidth=1, zorder=0)
    ax.text(48, 24.5, "one frame per detection\n(camera at 30 fps)", fontsize=8, color=MUTED)
    for g, color in GROUPS.items():
        d = f[f["group"] == g]
        ax.scatter(d["detect_ms_median"], d["processed_fps"], s=40, color=color, edgecolor="white",
                   linewidth=0.8, label=g)
    slow = f[f["processed_fps"] < SLOW_FPS]
    if len(slow):
        ax.annotate(f"{len(slow)} sessions under {SLOW_FPS} fps:\none detection takes\n"
                    f"{slow['detect_ms_median'].min():.0f} to {slow['detect_ms_median'].max():.0f} ms",
                    (slow["detect_ms_median"].median(), slow["processed_fps"].median() + 0.8), xytext=(190, 14),
                    ha="center", fontsize=8, color=TEXT,
                    arrowprops={"arrowstyle": "-", "color": MUTED, "linewidth": 0.8})
    ax.set_xscale("log")
    ax.set_xticks([10, 20, 50, 100, 200], ["10", "20", "50", "100", "200"])
    ax.minorticks_off()
    ax.set(xlim=(9, 400), ylim=(0, 33), xlabel="Face detection time per frame (median, ms)",
           ylabel="Frames analysed per second")
    ax.set_title("What limits the frame rate: detection time or the camera", fontsize=10)
    ax.spines[["top", "right"]].set_visible(False)


def plot_position(ax, f, size=(480, 640)):
    """Median face box of every phone session in the camera image (pixels)."""
    w, h = size
    d = f[f["camera"] == f"{w}x{h}"]
    ax.add_patch(Rectangle((0, 0), w, h, fill=False, edgecolor=TEXT, linewidth=1.2))
    for _, r in d.iterrows():
        bw, bh = r["face_width"] * w, r["face_height"] * h
        x0, y0 = r["face_x"] * w - bw / 2, r["face_y"] * h - bh / 2
        cut = r["face_cut_off_pct"] > CUT_OFF_WARN
        ax.add_patch(Rectangle((x0, y0), bw, bh, fill=False, edgecolor=GROUPS[r["group"]],
                               linewidth=1.6 if cut else 0.9, alpha=1 if cut else 0.45))
        if cut:
            ax.text(max(x0 + bw, w) + 8, y0, f"S{r['session_id']}\ncut off", fontsize=8, color=TEXT, va="top")
    ax.set(xlim=(-70, w + 110), ylim=(h + 150, -40), aspect="equal")
    ax.set_xticks([0, w / 2, w], ["0", f"{w / 2:.0f}", f"{w}"])
    ax.set_yticks([0, h / 2, h], ["0", f"{h / 2:.0f}", f"{h}"])
    ax.set_title(f"Where the face was: phones ({w} x {h} px),\nmedian face box per session", fontsize=10)
    ax.spines[:].set_visible(False)


def plot_size_motion(ax, f):
    """Face size in the image against head movement."""
    for g, color in GROUPS.items():
        d = f[f["group"] == g]
        ax.scatter(d["face_width_px"], d["head_motion"], s=40, color=color, edgecolor="white",
                   linewidth=0.8, label=g)
    for _, r in f[(f["head_motion"] > MOVE_WARN) | (f["face_cut_off_pct"] > CUT_OFF_WARN)].iterrows():
        ax.annotate(f"S{r['session_id']}", (r["face_width_px"], r["head_motion"]), xytext=(5, 3),
                    textcoords="offset points", fontsize=8, color=TEXT)
    ax.set(xlabel="Face width in the image (px, median)",
           ylabel="Head movement (SD of the face centre, face widths)")
    ax.set_ylim(bottom=0)
    ax.set_title("Face size and head movement", fontsize=10)
    ax.spines[["top", "right"]].set_visible(False)


# --------------------------------------------------------------------------
# Summary
# --------------------------------------------------------------------------
def describe(values, unit=""):
    v = values.dropna()
    return f"median {v.median():.3g}{unit} ({v.min():.3g} to {v.max():.3g}), n = {len(v)}"


def print_summary(face):
    f = face[face["frames_face"] >= 2]
    print(f"Sessions with face data: {len(f)} of {len(face)}")
    for _, r in face[face["frames_face"].fillna(0) < 2].iterrows():
        print(f"  S{r['session_id']}: {r['note']}")
    print(f"Delegate: {f['delegate'].value_counts(dropna=False).to_dict()}; "
          f"camera: {f['camera'].value_counts(dropna=False).to_dict()}\n")

    print("Frames with a face per second, by device:")
    for g, d in f.groupby("group"):
        print(f"  {g:<14} {describe(d['face_fps'], ' fps')}")
    print(f"  {'all':<14} {describe(f['face_fps'], ' fps')}")
    slow = f[f["processed_fps"] < SLOW_FPS].sort_values("processed_fps")
    print(f"\nSlow devices (< {SLOW_FPS} frames analysed per second):")
    for _, r in slow.iterrows():
        print(f"  S{r['session_id']}  {r['processed_fps']:>4} fps  detection {r['detect_ms_median']:.0f} ms "
              f"(p95 {r['detect_ms_p95']:.0f})  camera {r['camera_fps']} fps  {r['os']}, {r['browser']}")

    print(f"\nFace found in < {FOUND_WARN}% of analysed frames, or cut off in > {CUT_OFF_WARN}% of face frames:")
    for _, r in f[(f["face_found_pct"] < FOUND_WARN) | (f["face_cut_off_pct"] > CUT_OFF_WARN)].iterrows():
        print(f"  S{r['session_id']}  {r['group']:<14} found {r['face_found_pct']}%, cut off {r['face_cut_off_pct']}%, "
              f"face {r['face_width']:.2f} x {r['face_height']:.2f} of the image, longest gap {r['longest_gap_s']} s")

    print("\nFace in the image (median per session):")
    print(f"  centre x  {describe(f['face_x'])}   (fraction of the image width, 0.5 = middle)")
    print(f"  centre y  {describe(f['face_y'])}   (fraction of the image height, 0.5 = middle)")
    print(f"  width     {describe(f['face_width_px'], ' px')}")
    print(f"  head movement  {describe(f['head_motion'])}   (SD of the face centre, face widths)")
    print(f"  head tilt      {describe(f['roll_deg'], ' deg')}   (eye line, + = towards the participant's left)")
    computers = f[f["group"] == "computer"]
    if len(computers):
        print("\nComputers (not in the face-position panel):")
        for _, r in computers.iterrows():
            print(f"  S{r['session_id']}  {r['camera']}  centre {r['face_x']:.2f}, {r['face_y']:.2f}  "
                  f"face {r['face_width']:.2f} x {r['face_height']:.2f} of the image")


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else TABLE
    sessions = pd.read_csv(path, dtype={"session_id": str})
    face = build(sessions, path.parent.parent)
    face.to_csv(path.with_name("face.csv"), index=False)
    print_summary(face)

    f = face[face["frames_face"] >= 2]
    fig, ax = plt.subplot_mosaic([["rate", "rate", "rate"], ["speed", "position", "motion"]],
                                 figsize=(15, 10.5), height_ratios=[1, 1.45], width_ratios=[1.15, 0.8, 1.05])
    fig.suptitle(f"Face tracking, retelling task (n = {len(f)})", fontsize=13)
    handles = legend_handles(f["group"])
    fig.legend(handles=handles, ncols=len(handles), loc="upper center", bbox_to_anchor=(0.5, 0.955),
               frameon=False, fontsize=9)
    plot_rate(ax["rate"], f)
    plot_speed(ax["speed"], f)
    plot_position(ax["position"], f)
    plot_size_motion(ax["motion"], f)
    fig.tight_layout(rect=(0, 0, 1, 0.945))
    fig.savefig(path.with_name("face.png"), dpi=150)
    plt.show()


if __name__ == "__main__":
    main()
