"""
Sessions joined for analysis.

When a participant repeats a session with a shorter protocol (e.g. the first
one was done on a computer, which is not allowed), the repeat session takes
the parts it left out from the earlier session. The raw exports stay
untouched - this list is applied whenever they are read:

    analysis/build_dataset.py   the repeat session's row gets the borrowed
                                scores; the earlier session is left out of
                                every table
    data_qc/session_qc.py,      the repeat session shows the borrowed answers
    data_qc/qc_app.py           (the earlier session's export is looked up in
                                data/ when it is not the one opened)

"take" says what the repeat session borrows:
    "questionnaires"   every questionnaire it has no answers for itself
    a task category    task_results.csv category, e.g. "smell" - only if the
                       repeat session has no result of that category
The repeat session's own data always wins (e.g. its own feedback).
Recordings are never borrowed.

Only session ids here - no participant data.
"""
from __future__ import annotations

import csv
import io
import zipfile
from pathlib import Path

csv.field_size_limit(2**31 - 1)  # task_results payloads can be larger than the 128 KB default

MERGES = [
    {"session": "661", "from": "646", "take": ("questionnaires", "smell"),
     "why": "S646 was done on a computer (not allowed) and repeated on a phone as S661 with "
            "01_cz_noquestionnaires, which leaves out the questionnaires and the smell test"},
    {"session": "676", "from": "658", "take": ("questionnaires", "smell"),
     "why": "S658 was done on a computer (not allowed; opened on an iPhone, but every task was done on "
            "Windows) and repeated on a phone as S676 with 01_cz_noquestionnaires"},
    {"session": "677", "from": "633", "take": ("questionnaires", "smell"),
     "why": "S633 was done on a computer (not allowed) and repeated on a phone as S677 with "
            "01_cz_noquestionnaires"},
    {"session": "678", "from": "659", "take": ("questionnaires", "smell"),
     "why": "S659 was done on a computer (not allowed) and repeated on a phone as S678 with "
            "01_cz_noquestionnaires"},
    {"session": "679", "from": "655", "take": ("questionnaires", "smell"),
     "why": "S655 was done on a computer (not allowed) and repeated on a phone as S679 with "
            "01_cz_noquestionnaires (S679 only opened on 2026-12-09, no tasks yet in the "
            "2026-12-15 export)"},
]


def borrow(answers, results, merges=MERGES):
    """Rows the repeat sessions take over from the earlier ones.

    answers, results: rows (dicts) of questionnaire_answers.csv and
    task_results.csv, including the earlier sessions' rows.
    Returns (answer rows, result rows) to append: copies of the earlier
    session's rows with session_id = repeat session and from_session_id =
    earlier session."""
    new_a, new_r = [], []
    for m in merges:
        tgt, src, take = m["session"], m["from"], set(m["take"])
        own_q = {a["questionnaire"] for a in answers if a["session_id"] == tgt}
        own_t = {r["task_category"] for r in results if r["session_id"] == tgt}
        if "questionnaires" in take:
            new_a += [{**a, "session_id": tgt, "from_session_id": src} for a in answers
                      if a["session_id"] == src and a["questionnaire"] not in own_q]
        new_r += [{**r, "session_id": tgt, "from_session_id": src} for r in results
                  if r["session_id"] == src and r["task_category"] in take - own_t]
    return new_a, new_r


def summary(new_answers, new_results):
    """{repeat session: sorted names of the questionnaires / tasks it borrowed}"""
    out = {}
    for a in new_answers:
        out.setdefault(a["session_id"], set()).add(a["questionnaire"])
    for r in new_results:
        out.setdefault(r["session_id"], set()).add(r["task_category"])
    return {sid: sorted(names) for sid, names in out.items()}


def read_sessions(data_dir: Path, session_ids):
    """questionnaire_answers.csv and task_results.csv rows of these sessions,
    each from the newest export zip in data_dir that has the session."""
    answers, results, found = [], [], set()
    for zp in sorted(Path(data_dir).glob("session_data_export_*.zip"), reverse=True):
        with zipfile.ZipFile(zp) as z:
            names = set(z.namelist())
            here = {s["session_id"] for s in _rows(z, "sessions_summary.csv", names)} & (set(session_ids) - found)
            if not here:
                continue
            found |= here
            answers += [r for r in _rows(z, "questionnaire_answers.csv", names) if r["session_id"] in here]
            results += [r for r in _rows(z, "task_results.csv", names) if r["session_id"] in here]
    return answers, results


def borrowed_for_export(session_ids, answers, results, data_dir: Path, merges=MERGES):
    """borrow() for one export: the earlier sessions missing from it are read
    from the other exports in data_dir. Returns (answer rows, result rows)."""
    merges = [m for m in merges if m["session"] in set(session_ids)]
    elsewhere = {m["from"] for m in merges} - set(session_ids)
    more_a, more_r = read_sessions(data_dir, elsewhere) if elsewhere else ([], [])
    return borrow(list(answers) + more_a, list(results) + more_r, merges)


def _rows(z: zipfile.ZipFile, name: str, names: set):
    if name not in names:
        return []
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline="")))
