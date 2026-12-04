"""
Vision test (D-15), saturated vs desaturated version: the standard result for
each participant, and whether it relates to age and screen size.

    python analysis/vision.py                       # data/combined/sessions.csv
    python analysis/vision.py path/to/sessions.csv

Prints the numbers and shows one figure, also saved as vision.png next to the
table. The app runs the saturated version first, then the desaturated one.

Scoring (Vingrys & King-Smith 1988, computed in build_dataset.py):
  C-index  how many errors (1 = perfect)            above 1.6 -> fail
  S-index  how systematic the errors are            below 1.8 -> random errors
  angle    direction of the errors on the colour circle
           near 0 deg  = red-green (protan about +3..+17, deutan about -4..-11)
           near 90 deg = blue-yellow (tritan about -70..-90)
"""
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd
from scipy.stats import spearmanr

TABLE = Path(__file__).resolve().parent.parent / "data" / "combined" / "sessions.csv"

VERSIONS = {"d15_sat": ("Saturated", "#257de0"), "d15_desat": ("Desaturated", "#f47230")}
C_CUTOFF, S_CUTOFF = 1.6, 1.8
RESULTS = {  # result -> colour
    "Pass": "#d0d0d0",
    "Fail: red-green": "#ec4647",
    "Fail: blue-yellow": "#f2a600",
    "Fail: no clear axis": "#6b6b6b",
}
COLOUR_AXIS = ["Fail: red-green", "Fail: blue-yellow"]  # the errors point to a colour deficiency
TEXT, AXIS = "#191919", "#c2c2c2"


def classify(c_index, s_index, angle):
    """Standard reading of one arrangement."""
    if c_index <= C_CUTOFF:
        return "Pass"
    if s_index < S_CUTOFF:
        return "Fail: no clear axis"  # random errors
    if abs(angle) <= 30:
        return "Fail: red-green"
    if abs(angle) >= 70:
        return "Fail: blue-yellow"
    return "Fail: no clear axis"  # errors along the colour circle (a perfect order is about +50..+60 deg)


def plot_results(ax, d15):
    """Participants per result, one bar per version."""
    for y, (prefix, (title, _)) in enumerate(VERSIONS.items()):
        counts = d15[f"{prefix}_result"].value_counts().reindex(RESULTS, fill_value=0)
        left = 0
        for result, k in counts.items():
            ax.barh(y, k, left=left, height=0.6, color=RESULTS[result], edgecolor="white", linewidth=2,
                    label=result if y == 0 else None)
            if k:
                ax.text(left + k / 2, y, k, ha="center", va="center", fontsize=9,
                        color="white" if result == "Fail: no clear axis" else TEXT)
            left += k
    ax.set_yticks(range(len(VERSIONS)), [title for title, _ in VERSIONS.values()])
    ax.set(xlim=(0, len(d15)), ylim=(len(VERSIONS) - 0.5, -0.9), xlabel="Participants")  # room for the legend
    ax.set_title("Result per version", fontsize=10)
    ax.legend(ncols=2, loc="upper center", frameon=False, fontsize=8)
    ax.tick_params(left=False)
    ax.spines[["top", "right", "left"]].set_visible(False)


def plot_agreement(ax, d15):
    """Pass / fail of the same person in both versions."""
    table = pd.crosstab(d15["d15_sat_result"] != "Pass", d15["d15_desat_result"] != "Pass")
    table = table.reindex(index=[False, True], columns=[False, True], fill_value=0)
    ax.imshow(table, cmap="Blues", vmin=0, vmax=table.values.max() * 1.5)
    for (row, col), k in pd.DataFrame(table.values).stack().items():
        ax.text(col, row, k, ha="center", va="center", fontsize=14, color=TEXT)
    ax.set_xticks([0, 1], ["pass", "fail"])
    ax.set_yticks([0, 1], ["pass", "fail"])
    ax.set(xlabel="Desaturated", ylabel="Saturated")
    ax.set_title("Same person in both versions", fontsize=10)
    ax.tick_params(length=0)
    ax.spines[:].set_visible(False)


def plot_vs(ax, d15, column, xlabel):
    """C-index of both versions against one variable, with Spearman's rho."""
    for prefix, (title, color) in VERSIONS.items():
        rho, p = spearmanr(d15[column], d15[f"{prefix}_c_index"])
        ax.scatter(d15[column], d15[f"{prefix}_c_index"], s=30, color=color, alpha=0.8,
                   edgecolor="white", linewidth=0.8, label=f"{title}: rho = {rho:.2f}, p = {p:.2f}")
    ax.axhline(C_CUTOFF, color=AXIS, linestyle="--", linewidth=1, zorder=0)
    ax.text(ax.get_xlim()[1], C_CUTOFF, "fail above", ha="right", va="bottom", fontsize=8, color=TEXT)
    ax.set(xlabel=xlabel, ylabel="C-index (1 = perfect)")
    ax.legend(loc="upper left", frameon=False, fontsize=8)
    ax.spines[["top", "right"]].set_visible(False)


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else TABLE
    d15 = (pd.read_csv(path)
           .drop_duplicates("participant_code")
           .dropna(subset=["d15_sat_c_index", "d15_desat_c_index"]))
    d15["screen_width"] = d15["viewport"].str.split("x").str[0].astype(float)  # CSS px
    for prefix in VERSIONS:
        d15[f"{prefix}_result"] = [classify(*r) for r in
                                   d15[[f"{prefix}_c_index", f"{prefix}_s_index", f"{prefix}_angle"]].values]

    print(f"Participants with both D-15 versions: {len(d15)}\n")
    print(pd.DataFrame({title: d15[f"{p}_result"].value_counts().reindex(RESULTS, fill_value=0)
                        for p, (title, _) in VERSIONS.items()}).to_string(), "\n")
    both = pd.crosstab(d15["d15_sat_result"], d15["d15_desat_result"])
    both = both.reindex(index=RESULTS, columns=RESULTS, fill_value=0)
    print(both.rename_axis(index="saturated", columns="desaturated").to_string(), "\n")
    axis = d15[d15["d15_sat_result"].isin(COLOUR_AXIS) | d15["d15_desat_result"].isin(COLOUR_AXIS)]
    print("Colour axis found (C-index, S-index, angle):")
    for _, r in axis.iterrows():
        deficit = "yes" if r["med_colour_vision_deficit"] == 1 else "no"
        print(f"  S{r['session_id']}  age {r['age']:.0f}  reported colour-vision deficit: {deficit}")
        for p, (title, _) in VERSIONS.items():
            print(f"      {title:<12} {r[f'{p}_result']:<20} {r[f'{p}_c_index']:.2f}  {r[f'{p}_s_index']:.2f}  {r[f'{p}_angle']:+.0f}")
    print("\nSpearman correlation with the C-index:")
    phones = d15[d15["device_type"] == "phone"]
    for label, data, column in [("age", d15, "age"), ("screen width", d15, "screen_width"),
                                ("screen width, phones only", phones, "screen_width")]:
        for p, (title, _) in VERSIONS.items():
            rho, pval = spearmanr(data[column], data[f"{p}_c_index"])
            print(f"  {label:<26} {title:<12} rho = {rho:+.2f}  p = {pval:.2f}  n = {len(data)}")

    fig, ax = plt.subplot_mosaic([["results", "agreement"], ["age", "screen"]],
                                 figsize=(12, 9), width_ratios=[1.6, 1])
    fig.suptitle(f"Colour arrangement test, D-15 (n = {len(d15)})", fontsize=13)
    plot_results(ax["results"], d15)
    plot_agreement(ax["agreement"], d15)
    plot_vs(ax["age"], d15, "age", "Age (years)")
    plot_vs(ax["screen"], d15, "screen_width", "Screen width (CSS px; phones < 450, computers > 1200)")
    ax["screen"].sharey(ax["age"])
    worst = d15[[f"{p}_c_index" for p in VERSIONS]].max().max()
    ax["age"].set_ylim(0.9, worst + 0.6)  # room for the legends above the points

    fig.tight_layout()
    fig.savefig(path.with_name("vision.png"), dpi=150)
    plt.show()


if __name__ == "__main__":
    main()
