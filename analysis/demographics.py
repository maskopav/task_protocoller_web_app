"""
Demographics of the participants: gender split and age distribution.

    python analysis/demographics.py                       # data/combined/sessions.csv
    python analysis/demographics.py path/to/sessions.csv

Prints the numbers and shows one figure, also saved as demographics.png
next to the table.
"""
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd
from matplotlib.ticker import MaxNLocator

TABLE = Path(__file__).resolve().parent.parent / "data" / "combined" / "sessions.csv"
GENDER_COLORS = {"female": "#257de0", "male": "#f47230"}
ALL_COLOR = "#8c8c8c"
TEXT = "#191919"


def age_summary(ages):
    return f"n = {len(ages)}, min {ages.min():g}, median {ages.median():g}, max {ages.max():g}"


def age_histogram(ax, ages, bins, color, title):
    ax.hist(ages, bins=bins, color=color, edgecolor="white", linewidth=2)
    ax.axvline(ages.median(), color=TEXT, linestyle="--", linewidth=1.5)
    ax.set_title(f"{title}\n{age_summary(ages)}", fontsize=10)
    ax.set_xlabel("Age (years)")
    ax.set_ylabel("Participants")
    ax.set_xticks(bins)
    ax.yaxis.set_major_locator(MaxNLocator(integer=True))
    ax.spines[["top", "right"]].set_visible(False)


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else TABLE
    people = (pd.read_csv(path)
              .drop_duplicates("participant_code")
              .dropna(subset=["gender", "age"]))
    counts = people["gender"].value_counts()

    print(f"Participants: {len(people)}")
    for gender, n in counts.items():
        print(f"  {gender:<7} {n:>3}  {n / len(people):.0%}")
    print(f"Age, all:     {age_summary(people['age'])}")
    for gender, group in people.groupby("gender"):
        print(f"Age, {gender + ':':<8} {age_summary(group['age'])}")

    # 5-year bins shared by all histograms, so they can be compared
    start, stop = people["age"].min() // 5 * 5, people["age"].max() // 5 * 5 + 5
    bins = list(range(int(start), int(stop) + 1, 5))

    fig, ((pie, hist_all), (hist_f, hist_m)) = plt.subplots(2, 2, figsize=(11, 8))
    fig.suptitle(f"Participants (n = {len(people)})", fontsize=13)

    pie.pie(counts, colors=[GENDER_COLORS.get(g, ALL_COLOR) for g in counts.index],
            labels=[f"{g}\n{n} ({n / len(people):.0%})" for g, n in counts.items()],
            startangle=90, counterclock=False, textprops={"color": TEXT},
            wedgeprops={"edgecolor": "white", "linewidth": 2})
    pie.set_title("Gender", fontsize=10)

    age_histogram(hist_all, people["age"], bins, ALL_COLOR, "Age, all (dashed line = median)")
    hist_m.sharey(hist_f)  # same y scale for both genders
    for ax, gender in ((hist_f, "female"), (hist_m, "male")):
        ages = people.loc[people["gender"] == gender, "age"]
        age_histogram(ax, ages, bins, GENDER_COLORS[gender], f"Age, {gender}")

    fig.tight_layout()
    fig.savefig(path.with_name("demographics.png"), dpi=150)
    plt.show()


if __name__ == "__main__":
    main()
