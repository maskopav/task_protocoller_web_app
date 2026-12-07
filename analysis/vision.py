"""
Vision test (D-15), saturated vs desaturated version: the standard result for
each participant, how the same person failed in each version (red-green,
blue-yellow, no clear axis), and whether the C-index relates to age.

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
import numpy as np
import pandas as pd
from matplotlib.transforms import ScaledTranslation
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
SHORT = {"Pass": "pass", "Fail: red-green": "red-green", "Fail: blue-yellow": "blue-yellow",
         "Fail: no clear axis": "no clear axis"}  # labels of the version-by-version table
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
    ax.legend(ncols=len(RESULTS), loc="upper center", frameon=False, fontsize=8)
    ax.tick_params(left=False)
    ax.spines[["top", "right", "left"]].set_visible(False)


def both_versions(d15):
    """Participants per pair of results: rows saturated, columns desaturated."""
    table = pd.crosstab(d15["d15_sat_result"], d15["d15_desat_result"])
    return table.reindex(index=RESULTS, columns=RESULTS, fill_value=0)


def agreement(table):
    """(same result, same pass / fail) in both versions."""
    k = table.values
    return k.trace(), k[0, 0] + k[1:, 1:].sum()


def plot_both(ax, d15):
    """How the same person did in both versions; the diagonal is the same result in both."""
    table = both_versions(d15)
    n = len(table)
    ax.imshow(table, cmap="Blues", vmin=0, vmax=table.values.max() * 1.5)
    for (row, col), k in np.ndenumerate(table.values):
        ax.text(col, row, k, ha="center", va="center", fontsize=13 if k else 10, color=TEXT if k else AXIS)
    for edge in np.arange(0.5, n - 1):  # gaps between the cells, a wider one between pass and fail
        ax.axhline(edge, color="white", linewidth=6 if edge == 0.5 else 2)
        ax.axvline(edge, color="white", linewidth=6 if edge == 0.5 else 2)
    # result colour beside each label, as in the bars; offset in points, so it stays clear of the
    # labels whatever the window size
    left = ax.transData + ScaledTranslation(-8 / 72, 0, ax.figure.dpi_scale_trans)
    below = ax.transData + ScaledTranslation(0, -8 / 72, ax.figure.dpi_scale_trans)
    for i, color in enumerate(RESULTS.values()):
        ax.plot(-0.5, i, marker="s", markersize=8, color=color, transform=left, clip_on=False)
        ax.plot(i, n - 0.5, marker="s", markersize=8, color=color, transform=below, clip_on=False)
    ax.set(xlim=(-0.5, n - 0.5), ylim=(n - 0.5, -0.5))
    labels = [SHORT[r] for r in RESULTS]
    ax.set_xticks(range(n), labels, fontsize=9)
    ax.set_yticks(range(n), labels, fontsize=9)
    ax.tick_params(length=0, pad=16)
    ax.set(xlabel="Desaturated (second)", ylabel="Saturated (first)")
    same, same_pass_fail = agreement(table)
    ax.set_title(f"Same person in both versions\nsame result: {same} of {len(d15)}, "
                 f"same pass / fail: {same_pass_fail} of {len(d15)}", fontsize=10)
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
    for prefix in VERSIONS:
        d15[f"{prefix}_result"] = [classify(*r) for r in
                                   d15[[f"{prefix}_c_index", f"{prefix}_s_index", f"{prefix}_angle"]].values]

    print(f"Participants with both D-15 versions: {len(d15)}\n")
    print(pd.DataFrame({title: d15[f"{p}_result"].value_counts().reindex(RESULTS, fill_value=0)
                        for p, (title, _) in VERSIONS.items()}).to_string(), "\n")
    both = both_versions(d15)
    print(both.rename_axis(index="saturated", columns="desaturated").to_string())
    same, same_pass_fail = agreement(both)
    print(f"Same result in both: {same} of {len(d15)}, same pass / fail: {same_pass_fail} of {len(d15)}\n")
    axis = d15[d15["d15_sat_result"].isin(COLOUR_AXIS) | d15["d15_desat_result"].isin(COLOUR_AXIS)]
    print("Colour axis found (C-index, S-index, angle):")
    for _, r in axis.iterrows():
        deficit = "yes" if r["med_colour_vision_deficit"] == 1 else "no"
        print(f"  S{r['session_id']}  age {r['age']:.0f}  reported colour-vision deficit: {deficit}")
        for p, (title, _) in VERSIONS.items():
            print(f"      {title:<12} {r[f'{p}_result']:<20} {r[f'{p}_c_index']:.2f}  {r[f'{p}_s_index']:.2f}  {r[f'{p}_angle']:+.0f}")
    print("\nSpearman correlation of age with the C-index:")
    for p, (title, _) in VERSIONS.items():
        rho, pval = spearmanr(d15["age"], d15[f"{p}_c_index"])
        print(f"  {title:<12} rho = {rho:+.2f}  p = {pval:.2f}  n = {len(d15)}")

    fig, ax = plt.subplot_mosaic([["results", "results"], ["both", "age"]],
                                 figsize=(12, 9), height_ratios=[1, 2.4], width_ratios=[1, 1.25])
    fig.suptitle(f"Colour arrangement test, D-15 (n = {len(d15)})", fontsize=13)
    plot_results(ax["results"], d15)
    plot_both(ax["both"], d15)
    plot_vs(ax["age"], d15, "age", "Age (years)")
    worst = d15[[f"{p}_c_index" for p in VERSIONS]].max().max()
    ax["age"].set_ylim(0.9, worst + 0.6)  # room for the legends above the points

    fig.tight_layout()
    fig.savefig(path.with_name("vision.png"), dpi=150)
    plt.show()


if __name__ == "__main__":
    main()
