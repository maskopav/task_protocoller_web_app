"""Tests for build_dataset.py - run from the repository root:

    python -m unittest analysis/test_build_dataset.py
"""
import csv
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_dataset as bd  # noqa: E402
import session_merges as sm  # noqa: E402


def d15_payload(order, version="saturated", status="completed"):
    return {"version": version, "completionStatus": status, "resultIndices": order,
            "metrics": {"totalDurationMs": 42000, "totalMoves": 15, "totalUndos": 0, "totalResets": 0}}


class D15Test(unittest.TestCase):
    def test_perfect_order_scores_one(self):
        for version, p in bd.D15_PREFIX.items():
            out = bd.score_d15(d15_payload(list(range(16)), version))
            self.assertEqual(out[f"{p}_c_index"], 1.0)
            self.assertEqual(out[f"{p}_minor_errors"], 0)
            self.assertEqual(out[f"{p}_major_errors"], 0)
            self.assertEqual(out[f"{p}_order"], " ".join(map(str, range(16))))

    def test_desaturated_normal_radius_close_to_published(self):
        # Vingrys & King-Smith 1988: major radius of the normal D-15d arrangement 5.121
        major, _, _ = bd.d15_moments(range(16), bd.D15_LUV["desaturated"])
        self.assertAlmostEqual(major, 5.12, delta=0.1)

    def test_crossings_across_the_circle(self):
        # back and forth between the left (caps 1-7) and right (caps 8-15) half:
        # errors along one, nearly horizontal axis = the protan / deutan direction
        order = [0, 15, 1, 14, 2, 13, 3, 12, 4, 11, 5, 10, 6, 9, 7, 8]
        out = bd.score_d15(d15_payload(order))
        self.assertGreater(out["d15_sat_c_index"], 2)
        self.assertGreater(out["d15_sat_s_index"], 2)
        self.assertLess(abs(out["d15_sat_angle"]), 30)
        self.assertEqual(out["d15_sat_major_errors"], 13)  # the last steps 9-7-8 skip one cap / none
        self.assertEqual(out["d15_sat_minor_errors"], 1)

    def test_one_swap_is_two_minor_errors(self):
        out = bd.score_d15(d15_payload([0, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]))
        self.assertEqual(out["d15_sat_minor_errors"], 2)
        self.assertEqual(out["d15_sat_major_errors"], 0)

    def test_unfinished_arrangement_is_not_scored(self):
        out = bd.score_d15(d15_payload([0, 1, 2], status="timed_out"))
        self.assertEqual(out["d15_sat_status"], "timed_out")
        self.assertNotIn("d15_sat_c_index", out)
        self.assertEqual(out["d15_sat_time_s"], 42.0)


class AnswersTest(unittest.TestCase):
    def test_yes_no(self):
        self.assertEqual(bd.yes_no("Ano"), 1)
        self.assertEqual(bd.yes_no("Ano, souhlasím."), 1)
        self.assertEqual(bd.yes_no("Ne"), 0)
        self.assertEqual(bd.yes_no("No, I do not agree."), 0)
        self.assertIsNone(bd.yes_no("Občas"))
        self.assertIsNone(bd.yes_no(None))

    def test_questionnaire_scores(self):
        rows = [{"questionnaire": "rbdsq", "question_id": str(i), "answer": "Ano" if i < 4 else "Ne",
                 "created_at": "2026-11-29 18:58:14"} for i in range(13)]
        rows += [{"questionnaire": "hhies", "question_id": bd.HHIES_SCREENING_ID, "answer": "Ucházející",
                  "created_at": ""},
                 {"questionnaire": "hhies", "question_id": "a", "answer": "Ano", "created_at": ""},
                 {"questionnaire": "hhies", "question_id": "b", "answer": "Občas", "created_at": ""},
                 {"questionnaire": "hhies", "question_id": "c", "answer": "Ne", "created_at": ""},
                 {"questionnaire": "feedback", "question_id": "1786019770001", "answer": "4", "created_at": ""},
                 {"questionnaire": "languageQuestionnaire", "question_id": "1789302000000",
                  "answer": "Čeština; Jiný", "created_at": ""},
                 {"questionnaire": "languageQuestionnaire", "question_id": "1789302000000__freeText__Jiný",
                  "answer": "Angličtina", "created_at": ""}]
        out = bd.score_questionnaires(rows)
        self.assertEqual(out["rbdsq_total"], 4)
        self.assertEqual(out["rbdsq_items"], 13)
        self.assertEqual(out["hearing_self_rating_score"], 4)
        self.assertEqual(out["hhies_total"], 6)
        self.assertEqual(out["hhies_items"], 3)
        self.assertEqual(out["fb_ease"], 4)
        self.assertEqual(out["lang_childhood"], "Čeština; Jiný")
        self.assertEqual(out["lang_childhood_other"], "Angličtina")

    def test_hhies_empty_when_hearing_is_good(self):
        out = bd.score_questionnaires([{"questionnaire": "hhies", "question_id": bd.HHIES_SCREENING_ID,
                                        "answer": "Výborný", "created_at": ""}])
        self.assertEqual(out["hearing_self_rating_score"], 1)
        self.assertIsNone(out["hhies_total"])
        self.assertIsNone(out["rbdsq_total"])

    def test_smell_blank_box_left_out_of_ratings(self):
        answers = {
            "1": {"scent": "mint", "intensity": 4, "pleasantness": 5, "correctScent": "mint", "correct": True},
            "2": {"scent": "no_scent", "correctScent": "clove", "correct": False},
            "3": {"scent": "jasmine", "intensity": 1, "pleasantness": 1, "correctScent": "no_scent", "correct": False},
        }
        out = bd.score_smell({"completed": True, "answers": answers, "correctCount": 1, "scoredCount": 3})
        self.assertEqual(out["smell_missed"], 1)
        self.assertEqual(out["smell_intensity_mean"], 4)
        self.assertEqual(out["smell_no_scent_ok"], 0)
        self.assertNotIn("smell_no_scent_intensity", out)
        self.assertIsNone(out["smell_clove_intensity"])


class DeviceTest(unittest.TestCase):
    def test_user_agents(self):
        cases = {
            "Mozilla/5.0 (Android 13; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0":
                ("phone", "Android 13", "Firefox 160"),
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 "
            "Mobile Safari/537.36": ("phone", "Android", "Chrome 157"),
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
            "Version/27.0 Mobile/15E148 Safari/604.1": ("phone", "iOS 18", "Safari 27"),
            "Mozilla/5.0 (Linux; Android 16; ABR-NX1 Build/HONORABR-N31) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Version/4.0 Chrome/157.0.8103.50 Mobile Safari/537.36 SznProhlizec/21.0.0a":
                ("phone", "Android 16", "Seznam 21"),
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 "
            "Safari/537.36 Edg/158.0.0.0": ("computer", "Windows", "Edge 158"),
        }
        for ua, expected in cases.items():
            self.assertEqual(bd.describe_user_agent(ua), expected, ua)

    def test_bots_are_ignored(self):
        log = ("  User-Agent: Mozilla/5.0 (Android 13; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0\n"
               "  User-Agent: Mozilla/5.0 (Linux; Android 10; K) Chrome/138.0.0.0 Mobile Safari/537.36 "
               "(compatible; Google-Read-Aloud; +https://support.google.com/webmasters/answer/1061943)\n")
        out = bd.device_info(log, [])
        self.assertEqual(out["n_browsers"], 1)
        self.assertEqual(out["browser"], "Firefox 160")


ANSWER_ROWS = {  # questionnaire -> (question id, question text, answer)
    "rbdsq": ("1782905076296", "Někdy mívám velmi živé sny.", "Ano"),
    "feedback": ("1786019770001", "Jak snadné pro Vás bylo splnit úlohy?", "{fb_ease}"),
}
SMELL = {"completed": True, "correctCount": 2, "scoredCount": 2, "answers": {
    "1": {"scent": "mint", "intensity": 4, "pleasantness": 5, "correctScent": "mint", "correct": True},
    "2": {"scent": "no_scent", "correctScent": "no_scent", "correct": True}}}


def write_export(path, session, completed, sdmt_correct, questionnaires=("rbdsq",), smell=False, fb_ease="4",
                 id_column="external_id", external_id="12345678"):  # id_column: participant_name before 2026-12-17
    """A minimal export zip with one session."""
    results = [{
        "session_id": session, "task_category": "sdmt", "protocol_task_id": "1", "repeat_index": "1",
        "created_at": "2026-11-29 18:57:39",
        "payload": json.dumps({"result": {"correctTaps": sdmt_correct, "totalTaps": 40, "correctPercentage": 90,
                                          "events": [{"appearTimestamp": 0, "tapTimestamp": 1500},
                                                     {"appearTimestamp": 2000, "tapTimestamp": 89000}]}})}]
    if smell:
        results.append({"session_id": session, "task_category": "smell", "protocol_task_id": "3",
                        "repeat_index": "1", "created_at": "2026-11-29 19:05:00", "payload": json.dumps(SMELL)})
    answers = [{"session_id": session, "questionnaire": q, "protocol_task_id": "2", "repeat_index": "1",
                "question_id": ANSWER_ROWS[q][0], "question_text": ANSWER_ROWS[q][1],
                "answer": ANSWER_ROWS[q][2].format(fb_ease=fb_ease), "created_at": "2026-11-29 18:58:14"}
               for q in questionnaires]
    tables = {
        "sessions_summary.csv": [{
            "session_id": session, "project_name": "p", "protocol_name": "01_cz_pilot", "protocol_version": "3",
            id_column: external_id, "session_started_at": "2026-11-29 18:48:55",
            "last_activity_at": "2026-11-29 19:09:33", "completed": completed, "mic_check_result": "passed",
            "volume_check_result": "passed",
            "identifiers": json.dumps({"first_name": "Secret", "birth_year": "1966", "gender": "female"})}],
        "session_progress.csv": [
            {"session_id": session, "event_index": "1", "timestamp": "2026-11-29 18:48:55.230",
             "action": "task_opened", "details": "{}"},
            {"session_id": session, "event_index": "2", "timestamp": "2026-11-29 18:48:57.434",
             "action": "welcome_completed", "details": "{}"},
            {"session_id": session, "event_index": "3", "timestamp": "2026-11-29 19:08:57.434",
             "action": "task_saved", "details": "{}"}],
        "task_results.csv": results,
        "questionnaire_answers.csv": answers,
        "recordings_index.csv": [{
            "session_id": session, "type": "task_recording", "task_category": "phonation", "repeat_index": "1",
            "filename": f"S{session}_O9_Cphonation_R1.flac", "duration_seconds": "12",
            "created_at": "2026-11-29 18:51:19"}],
    }
    with zipfile.ZipFile(path, "w") as z:
        for name, rows in tables.items():
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
            z.writestr(name, buf.getvalue().encode("utf-8-sig"))
        z.writestr(f"logs/session_{session}_log.txt",
                   "  User-Agent: Mozilla/5.0 (Android 13; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0\n")


class EndToEndTest(unittest.TestCase):
    def test_newest_export_wins_and_files_are_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            write_export(tmp / "session_data_export_2026-11-01_10-00-00Z.zip", "700", "no", 10)
            write_export(tmp / "session_data_export_2026-11-02_10-00-00Z.zip", "700", "yes", 36)
            write_export(tmp / "session_data_export_2026-11-02_10-00-00Z_other.zip", "701", "yes", 30,
                         id_column="participant_name", external_id="87654321")  # older export format

            wide, answers, recordings, zips, _ = bd.build(tmp, merges=[])
            self.assertEqual(len(zips), 3)
            self.assertEqual(list(wide["session_id"]), [700, 701])
            self.assertEqual(list(wide["participant_code"]), ["12345678", "87654321"])
            row = wide.iloc[0]
            self.assertEqual(row["completed"], 1)
            self.assertEqual(row["sdmt_correct"], 36)
            self.assertEqual(row["age"], 60)
            self.assertEqual(row["rbdsq_total"], 1)
            self.assertEqual(row["duration_min"], 20.0)  # from the first click, not the page opening
            self.assertEqual(row["device_type"], "phone")
            self.assertFalse(any("Secret" in str(v) for v in wide.to_numpy().ravel()), "first name leaked")
            self.assertEqual(len(answers), 2)
            self.assertEqual(len(recordings), 2)

            out = tmp / "out"
            bd.write_outputs(out, wide, answers, recordings)
            for name in ("sessions.csv", "answers.csv", "recordings.csv", "dataset.xlsx"):
                self.assertTrue((out / name).exists(), name)


class MergeTest(unittest.TestCase):
    MERGES = [{"session": "661", "from": "646", "take": ("questionnaires", "smell"), "why": "test"}]

    def test_borrows_only_what_is_taken_and_missing(self):
        answers = [{"session_id": "646", "questionnaire": "rbdsq"}, {"session_id": "646", "questionnaire": "feedback"},
                   {"session_id": "661", "questionnaire": "feedback"}]
        results = [{"session_id": "646", "task_category": "sdmt"}, {"session_id": "646", "task_category": "smell"}]
        new_a, new_r = sm.borrow(answers, results, self.MERGES)
        self.assertEqual(new_a, [{"session_id": "661", "questionnaire": "rbdsq", "from_session_id": "646"}])
        # SDMT is not in "take" - a missing SDMT must not come from the earlier session
        self.assertEqual(new_r, [{"session_id": "661", "task_category": "smell", "from_session_id": "646"}])

    def write_both(self, tmp):
        write_export(tmp / "session_data_export_2026-11-29_10-00-00Z.zip", "646", "yes", 28,
                     questionnaires=("rbdsq", "feedback"), smell=True, fb_ease="2")
        write_export(tmp / "session_data_export_2026-12-02_10-00-00Z.zip", "661", "yes", 34,
                     questionnaires=("feedback",), fb_ease="5")

    def test_repeat_session_row_gets_earlier_questionnaires_and_smell(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            self.write_both(tmp)
            wide, answers, recordings, _, notes = bd.build(tmp, self.MERGES)

            self.assertEqual(list(wide["session_id"]), [661])  # S646 left out
            row = wide.iloc[0]
            self.assertEqual(row["merged_from"], 646)
            self.assertEqual(row["sdmt_correct"], 34)  # own
            self.assertEqual(row["fb_ease"], 5)        # own feedback wins
            self.assertEqual(row["rbdsq_total"], 1)    # borrowed
            self.assertEqual(row["smell_correct"], 2)  # borrowed
            self.assertEqual(set(answers["session_id"]), {"661"})
            source = dict(zip(answers["questionnaire"], answers["from_session_id"]))
            self.assertEqual(source, {"rbdsq": "646", "feedback": ""})
            self.assertEqual(set(recordings["session_id"]), {"661"})  # recordings never borrowed
            self.assertEqual(notes, ["S661 takes rbdsq, smell from S646; S646 left out"])

    def test_qc_reads_the_earlier_session_from_another_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            self.write_both(tmp)
            own = [{"session_id": "661", "questionnaire": "feedback"}]
            new_a, new_r = sm.borrowed_for_export({"661"}, own, [], tmp, self.MERGES)
            self.assertEqual([(a["session_id"], a["questionnaire"], a["from_session_id"]) for a in new_a],
                             [("661", "rbdsq", "646")])
            self.assertEqual([r["task_category"] for r in new_r], ["smell"])
            self.assertEqual(sm.borrowed_for_export({"700"}, [], [], tmp, self.MERGES), ([], []))


if __name__ == "__main__":
    unittest.main()
