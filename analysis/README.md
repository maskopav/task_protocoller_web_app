# Analysis tables

`build_dataset.py` turns the session exports from the admin app
(`session_data_export_*.zip`) into tables for analysis, separate from the app
itself. It only reads the zips and writes new files.

```
pip install -r analysis/requirements.txt
python analysis/build_dataset.py                      # data/*.zip -> data/combined/
python analysis/build_dataset.py --data-dir D:/exports --out-dir D:/tables
python -m unittest analysis/test_build_dataset.py      # tests
python analysis/demographics.py                        # gender + age charts from sessions.csv
python analysis/feedback.py                            # feedback ratings + enjoyed / frustrating tasks
python analysis/vision.py                              # D-15: result per version, failure type in both versions, vs age
```

Put every export zip in `data/` and run it again whenever a new export
arrives. A session that appears in several exports is read from the newest one.

> The output contains participant data. `data/` is excluded from git
> (`.git/info/exclude`), so keep the output there. First names from the
> identifiers step are never copied.

## Output

| File | One row per | Use |
|---|---|---|
| `sessions.csv` | session | **the main table**: participant, device, timing, every task and questionnaire score |
| `answers.csv` | questionnaire answer | item-level analysis, checking free text |
| `recordings.csv` | audio recording | durations, and which zip / path holds each FLAC file |
| `dataset.xlsx` | | the three tables plus `summary` (descriptive statistics), `counts` (categories) and `columns` (what every column means) |

## How the scores are computed

- **SDMT**: `sdmt_correct` = correct responses in the 90 s test. The test is
  invalid when `sdmt_span_s` is well under 90 (participant stopped, e.g. S647).
- **D-15** (saturated and desaturated): number of errors (steps skipping one
  cap / two or more caps), plus the Vingrys & King-Smith (1988) indices:
  C-index (1 = perfect, higher = more confusion), S-index (selectivity), TES
  and confusion angle (direction of the errors in CIELUV u\*v\*; roughly
  horizontal = red-green, close to ±90° = blue-yellow). The cap colours are the
  ones the app draws (Munsell 5/4 and 8/2). The C-index is relative to the
  perfect arrangement of those caps.
- **Smell**: correct identifications out of 5 (including the blank box),
  missed scents, mean intensity / pleasantness of the real scents, and
  per-scent columns.
- **RBDSQ**: number of "yes" answers, 0–13 (cut-off is commonly ≥ 5).
- **HHIE-S**: yes 4 / sometimes 2 / no 0, total 0–40. The app only asks these
  questions when hearing is self-rated fair or poor, so most cells are empty.
- **Medical history, feedback, contact consent**: yes/no answers as 1/0, ratings
  as numbers, everything else as answered (Czech).
- **Timing**: from the first click to the last saved task, breaks included.
  `longest_pause_min` and `n_resumes` show where a session was interrupted.

## Joined sessions

When a participant has to repeat a session with a shorter protocol (e.g. the
first one was done on a computer), the repeat session takes what it left out
from the earlier one. The exports stay untouched; the pairs are listed in
`MERGES` in `session_merges.py`:

```python
{"session": "661", "from": "646", "take": ("questionnaires", "smell"),
 "why": "S646 was done on a computer (not allowed) and repeated on a phone as S661 ..."},
```

- `take`: `"questionnaires"` = every questionnaire the repeat session has no
  answers for; anything else is a task category from `task_results.csv`
  (e.g. `"smell"`). The repeat session's own data always wins (S661 keeps its
  own feedback). Recordings are never taken over.
- `sessions.csv`: the earlier session is left out of every table, and the
  repeat session's row has `merged_from`. Its timing and device columns
  describe the repeat session only.
- `answers.csv`: borrowed answers have `from_session_id`.
- The QC report and viewer in `data_qc/` apply the same list. They look up the
  earlier session in the other exports in `data/`.

## Comparing with the lab data

`sessions.csv` has a `setting` column (`remote`) and `participant_code`. Build
the lab table with the same column names and `setting = "lab"`, then:

```python
import pandas as pd

remote = pd.read_csv("data/combined/sessions.csv")
lab = pd.read_csv("lab_sessions.csv")
both = pd.concat([remote, lab], ignore_index=True)

# one row per participant, remote and lab side by side for a measure
pair = both.pivot_table(index="participant_code", columns="setting", values="sdmt_correct")
print(pair.dropna().corr())                        # remote-lab agreement
print((pair["lab"] - pair["remote"]).describe())   # systematic difference
```

## Adding a question or task

- New questionnaire question in the sessions table: add its id to
  `QUESTION_COLUMNS` (ids are in `frontend/src/i18n/<lang>/tasks.json`) and a
  description to `COLUMN_HELP`. Until then, the answers still appear in `answers.csv`.
- New task: write a `score_<task>(payload)` function and call it from
  `score_tasks`.
