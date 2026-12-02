"""
Participant feedback: the four emoji-scale questions and the most enjoyable /
most frustrating tasks.

    python analysis/feedback.py                       # data/combined/sessions.csv
    python analysis/feedback.py path/to/sessions.csv

Prints the numbers and shows one figure, also saved as feedback.png next to
the table.
"""
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd
from matplotlib import path as mpath
from matplotlib.patches import Circle, PathPatch

TABLE = Path(__file__).resolve().parent.parent / "data" / "combined" / "sessions.csv"

RATINGS = {  # column -> question, answered on the 5-point emoji scale
    "fb_ease": "The tasks were easy",
    "fb_user_friendly": "User-friendly overall",
    "fb_instructions_clear": "Instructions were clear",
    "fb_audio_guide_helpful": "Audio guide was helpful",
}
# The app's emoji scale (frontend/src/config/emojiRatingScale.jsx):
# value -> (label, colour, mouth in the face's 100 x 100 SVG coordinates;
# 3 points = curve, 2 points = straight line)
SCALE = {
    1: ("Very bad", "#e74c3c", [(30, 68), (50, 50), (70, 68)]),
    2: ("Bad", "#e67e22", [(32, 66), (50, 55), (68, 66)]),
    3: ("Okay", "#f1c40f", [(32, 64), (68, 64)]),
    4: ("Good", "#8bc34a", [(30, 58), (50, 74), (70, 58)]),
    5: ("Very good", "#27ae60", [(26, 54), (50, 84), (74, 54)]),
}
FACE_FEATURES = "#22314f"
ENJOYED, FRUSTRATING = "#1b64be", SCALE[1][1]
TASKS = {  # answer as saved by the app (Czech) -> label in the figure
    "Dlouhé /aaa/": "Long /aaa/",
    "Opakování /pa-ta-ka/": "Repetition /pa-ta-ka/",
    "Čtení textu": "Reading text",
    "Převyprávění pohádky": "Fairytale retelling",
    "Monolog": "Monologue",
    "Přiřazování symbolů": "Symbol matching (SDMT)",
    "Test zraku (řazení barev)": "Colour arrangement (D-15)",
    "Čichový test": "Smell test",
    "Dotazníky": "Questionnaires",
}
TEXT, AXIS = "#191919", "#c2c2c2"


def rating_shares(answers):
    """% of respondents per scale point, 1..5."""
    return answers.value_counts(normalize=True).reindex(SCALE, fill_value=0) * 100


def task_counts(answers):
    """Respondents who picked each task (several tasks per answer, '; '-separated)."""
    picked = answers.dropna().str.split(";").explode().str.strip().map(TASKS)
    return picked.value_counts().reindex(TASKS.values(), fill_value=0).rename_axis("task")


def draw_face(ax, x, y, value, size):
    """The app's emoji face for scale value 1..5, centred at (x, y) in ax's data coordinates."""
    _, color, mouth = SCALE[value]
    face = ax.inset_axes([x - size / 2, y - size / 2, size, size], transform=ax.transData)
    face.set(xlim=(0, 100), ylim=(100, 0), aspect="equal")  # SVG coordinates: y points down
    face.axis("off")
    face.add_patch(Circle((50, 50), 48, color=color))
    face.add_patch(Circle((34, 42), 6, color=FACE_FEATURES))
    face.add_patch(Circle((66, 42), 6, color=FACE_FEATURES))
    step = mpath.Path.CURVE3 if len(mouth) == 3 else mpath.Path.LINETO
    codes = [mpath.Path.MOVETO] + [step] * (len(mouth) - 1)
    face.add_patch(PathPatch(mpath.Path(mouth, codes), fill=False, edgecolor=FACE_FEATURES,
                             linewidth=1.8, capstyle="round"))


def plot_means(ax, fb):
    """Each question's mean as a face on the 1-5 scale, with the question names."""
    n = len(RATINGS)
    rows = [n - 1 - row for row in range(n)]  # first question on top
    for value in SCALE:  # the scale itself, on top
        draw_face(ax, value, n - 0.2, value, size=0.45)
    for y, column in zip(rows, RATINGS):
        mean = fb[column].mean()
        ax.plot([1, 5], [y, y], color=AXIS, linewidth=1, zorder=0)
        ax.plot(list(SCALE), [y] * len(SCALE), "o", color=AXIS, markersize=3, zorder=0)
        draw_face(ax, mean, y, int(mean + 0.5), size=0.6)  # nearest face, at the exact mean
        ax.text(5.55, y, f"{mean:.1f}", va="center", fontsize=12, color=TEXT)
    ax.set(xlim=(0.6, 6), ylim=(-0.5, n + 0.1), xticks=[])
    ax.set_yticks(rows, RATINGS.values())
    ax.tick_params(left=False)
    ax.spines[:].set_visible(False)
    ax.set_title("Mean", fontsize=10)


def plot_ratings(ax, fb):
    """100 % stacked bars, 'Very bad' on the left to 'Very good' on the right,
    rows level with plot_means."""
    n = len(RATINGS)
    for row, column in enumerate(RATINGS):
        left = 0
        for value, pct in rating_shares(fb[column]).items():
            label, color, _ = SCALE[value]
            ax.barh(row, pct, left=left, color=color, edgecolor="white", linewidth=2,
                    label=label if row == 0 else None)
            if pct >= 6:
                ax.text(left + pct / 2, row, f"{pct:.0f}%", ha="center", va="center", fontsize=9, color=TEXT)
            left += pct
    ax.set(xlim=(0, 100), ylim=(n - 0.5, -1.1), yticks=[])  # room on top for the legend, level with the faces
    ax.xaxis.set_major_formatter(lambda x, _: f"{x:.0f}%")
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.legend(ncols=5, loc="upper center", frameon=False)


def plot_tasks(ax, counts, n, color, title):
    """Horizontal bars with 'count (%)' at the end."""
    ax.barh(range(len(counts)), counts, color=color, height=0.6)
    for y, k in enumerate(counts):
        if k:
            ax.text(k + 0.3, y, f"{k} ({k / n:.0%})", va="center", fontsize=9, color=TEXT)
    ax.set_title(title, fontsize=10, loc="left")
    ax.xaxis.set_visible(False)
    ax.tick_params(left=False)
    ax.spines[["top", "right", "bottom"]].set_visible(False)
    ax.spines["left"].set_color(AXIS)


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else TABLE
    fb = (pd.read_csv(path)
          .drop_duplicates("participant_code")
          .dropna(subset=list(RATINGS)))
    n = len(fb)
    enjoyed = task_counts(fb["fb_enjoyed_which"]).sort_values(ascending=False, kind="stable")
    frustrating = task_counts(fb["fb_frustrating_which"]).reindex(enjoyed.index)
    n_frustrated = int((fb["fb_frustrating"] == 1).sum())

    print(f"Feedback respondents: {n}\n")
    table = pd.DataFrame({q: rating_shares(fb[c]) for c, q in RATINGS.items()}).T
    table = table.rename(columns=lambda v: SCALE[v][0])
    table.insert(0, "mean", [fb[c].mean() for c in RATINGS])
    print(table.round(1).to_string(), "\n")
    print(pd.DataFrame({"enjoyed": enjoyed, "frustrating": frustrating}).to_string())

    fig, ax = plt.subplot_mosaic([["means"] * 2 + ["ratings"] * 4, ["enjoyed"] * 3 + ["frustrating"] * 3],
                                 figsize=(13, 9), height_ratios=[1, 1.3])
    fig.suptitle(f"Participant feedback (n = {n})", fontsize=13)

    plot_means(ax["means"], fb)
    plot_ratings(ax["ratings"], fb)

    ax["frustrating"].sharey(ax["enjoyed"])  # same task in the same row
    ax["frustrating"].sharex(ax["enjoyed"])  # same bar length = same count
    plot_tasks(ax["enjoyed"], enjoyed, n, ENJOYED,
               "Most enjoyable tasks (more than one answer possible)")
    plot_tasks(ax["frustrating"], frustrating, n, FRUSTRATING,
               f"Most frustrating tasks ({n_frustrated} of {n} found a task frustrating)")
    ax["enjoyed"].set_yticks(range(len(enjoyed)), enjoyed.index)
    ax["enjoyed"].invert_yaxis()
    ax["enjoyed"].set_xlim(0, enjoyed.max() * 1.3)
    ax["frustrating"].tick_params(labelleft=False)

    fig.tight_layout()
    fig.savefig(path.with_name("feedback.png"), dpi=150)
    plt.show()


if __name__ == "__main__":
    main()
