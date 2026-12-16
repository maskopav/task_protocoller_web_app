# Custom participant field types: desktop app E2E test plan

**Audience:** NewShare (desktop app) developers writing the E2E tests for typed participant fields.

**Read first:** [`02_desktop_brief.md`](02_desktop_brief.md) (required behaviour) and
[`../ext_app_Task_Configuration_JSON_Spec.md`](../ext_app_Task_Configuration_JSON_Spec.md) §5.1
(contract). If this plan disagrees with them, they win.

**Status:** the web side is done (commit `4e734d8`, branch `newshare`). The app does not support the
types yet, so only part D passes today. No test here has been run against the app.

## 1. What to test, and where

| Part | What it proves | How | Where in NewShare |
|---|---|---|---|
| A | Examiner enters typed values; the right ones are stored | Automated scenario tests | `app/src/test/kotlin/org/example/app/ui/scenario/` |
| B | Bad or future configs never block the app | Automated scenario tests | Same |
| C | Web editor → app → upload → web, with the real server | Live run, in the style of `docs/testing/e2e/test-plan.md` | Next free run number (19 at commit `c49b4b7`) |
| D | App versions without support still collect usable data | Live run with an older build | Same run folder as C |

Write A and B first: they need no hardware or server. Unit and component tests are listed in the
brief (§4) and are not repeated here.

## 2. Test data

### 2.1 Fixture for parts A and B

Copy `docs/ext_app_samples/identifier_types.json` (web repo) unchanged to
`app/src/test/resources/fixtures/config/web_identifier_types.json`. It has one protocol, "Field types",
with one phonation task and these fields:

| Field | Type | Required | Settings |
|---|---|---|---|
| `patient_code` | catalogue text | yes | regex `[A-Za-z0-9_-]+` |
| `visit_number` | text | yes | regex `V\d+`, placeholder `V0` |
| `handedness` | `SINGLE_CHOICE`, `RADIO` | yes | `left`, `right`, `both` |
| `diagnosis` | `SINGLE_CHOICE`, `DROPDOWN` | no | `PD`, `MSA`, `HC`; help text "Main diagnosis" |
| `symptoms` | `MULTIPLE_CHOICE` | no | `tremor`, `rigidity`, `bradykinesia` |
| `weight` | `NUMBER` | no | 30 to 250, decimals, unit `kg` |
| `updrs` | `NUMBER` | no | 0 to 132, whole numbers |
| `diagnosis_date` | `DATE` | no | none |

File name template:
`${field.patient_code}_${field.handedness}_${taskIndex}_${task.subtype}_Rep${repetition}`

The web stores one label text for all languages, so `en` and `cs` option labels are the same in this
file. Test A11 therefore changes the `cs` strings in its own copy.

### 2.2 Valid baseline

Tests say "baseline" for a form filled with only the required fields:

| Field | Value |
|---|---|
| `patient_code` | `HC001` |
| `visit_number` | `V1` |
| `handedness` | Left-handed |

### 2.3 Test tags

The existing `TestTags.PatientInfo` functions cover most controls. Suggested use, so the tests and the
implementation agree:

| Element | Tag |
|---|---|
| Text, number or date input; dropdown trigger; group of radios or checkboxes | `field(name)` |
| One radio button, checkbox or dropdown item | `fieldOption(name, value)`, with the option's `value`, not its label |
| Error under a field | `fieldError(name)` |
| Control that clears an optional answer | New: `fieldClear(name)`, if there is a separate control |

## 3. Part A: entering values (automated)

Start each test from `ScenarioHarness` with the fixture loaded, pick "Field types" and open the
participant form. "Stored" means `fields` in the session's `participant.json`, read from disk.

**A1. Every type, happy path**
1. Fill in the baseline.
2. Choose `diagnosis` = Parkinson's disease, tick Tremor and Rigidity, enter `weight` `72.5` and
   `updrs` `32`, pick `diagnosis_date` 31 January 2020.
3. Press Continue.

Expected: the session starts, and exactly these values are stored, all as strings:
```json
{
  "patient_code": "HC001", "visit_number": "V1", "handedness": "left", "diagnosis": "PD",
  "symptoms": "tremor;rigidity", "weight": "72.5", "updrs": "32", "diagnosis_date": "2020-01-31"
}
```

**A2. Controls and labels**
- Expected: `handedness` shows three radio buttons and `diagnosis` a closed dropdown. `symptoms` shows
  three checkboxes. `weight` shows `kg`.
- Expected: options show labels ("Left-handed"), never codes ("left").
- Expected: no fallback hint is visible, such as `left / right / both`, `30 – 250 kg` or `yyyy-MM-dd`.
- Expected: `visit_number` still shows its placeholder `V0`, and `diagnosis` its help text.

**A3. Required choice**
1. Fill in the baseline without `handedness` and press Continue.
2. Choose Right-handed and press Continue.

Expected: after step 1, `fieldError("handedness")` shows the "required" message and no session folder
exists. After step 2, the session starts and `right` is stored.

**A4. Optional fields left empty**
1. Fill in the baseline only and press Continue.

Expected: the session starts. Each untouched optional field is either absent or `""` in
`participant.json`, and no default is stored (not `0`, today's date or the first option).

**A5. Optional answers can be taken back**
1. Fill in the baseline, then choose `diagnosis`, tick one symptom, enter `weight` and pick
   `diagnosis_date`.
2. Clear all four and press Continue.

Expected: the session starts and all four are blank, as in A4. Repeat once with an optional field
shown as `RADIO` (set `required` to false on `handedness` in a copy of the fixture).

**A6. Multiple choice order**
1. Tick Bradykinesia, Tremor, Rigidity, in that order. Untick Rigidity. Press Continue.

Expected: `tremor;bradykinesia` is stored (config order, not click order).

**A7. Number limits and decimals**

Enter each value with an otherwise valid form, then press Continue:

| Field | Input | Expected |
|---|---|---|
| `weight` | `30` | Accepted, limits are inclusive |
| `weight` | `250` | Accepted |
| `weight` | `29.9` | Refused; the error names the limits |
| `weight` | `250.1` | Refused; the error names the limits |
| `weight` | `72,5` | Accepted, stored as `72.5` |
| `weight` | `abc` | Refused, or the characters cannot be typed |
| `updrs` | `0` | Accepted, stored as `0` (not treated as blank) |
| `updrs` | `132` | Accepted |
| `updrs` | `133` | Refused |
| `updrs` | `-1` | Refused |
| `updrs` | `12.5` | Refused |

Refused means: an error on that field, and no session is created.

**A8. When errors show**
1. Enter `weight` `10`, then move focus to another field.
2. Change it to `70`.

Expected: no error while typing; the error shows after step 1 and disappears as soon as the value is
edited. This is the rule text fields follow today (§13 decision 56).

**A9. Date**
1. Pick 29 February 2024 and continue.
2. In a new form, pick a date in the future and continue.

Expected: `2024-02-29` is stored, and the future date is accepted. If dates can be typed,
`2023-02-29` is refused. The stored format does not depend on the app language or the system locale.

**A10. File names**
1. Run A1 to the end, including one recording, and process the session.

Expected: the clip is named `HC001_left_0_PHONATION_Rep1.wav`.

**A11. Language**
1. In a copy of the fixture, set the `cs` string `p120_f_handedness_o1` to `Levák`.
2. Open the form in English and then in Czech, choosing the first `handedness` option each time.

Expected: the label is "Left-handed" in English and "Levák" in Czech. Both sessions store `left`.

**A12. Long form**
1. Use a copy of the fixture where `diagnosis` and `symptoms` have 100 options each, some with labels of
   200 characters (the web's limits).

Expected: labels wrap or scroll without covering other controls. The last option and Continue can be
reached at the default window size and the smallest supported one.

## 4. Part B: bad or future configs (automated)

The web refuses to save these, so make them by editing a copy of the fixture. Each test loads the
config, opens the form and completes a session with the baseline.

| # | Change to the fixture | Expected |
|---|---|---|
| B1 | `handedness.type` = `"SLIDER"` | Text field; the fallback regex accepts `left` and refuses `x`; warning logged |
| B2 | `handedness` without `options` | Same as B1 |
| B3 | `handedness.options` = `[]` | Same as B1 |
| B4 | `handedness.display` = `"CHIPS"` | Still a single choice, shown either way |
| B5 | An extra unknown key on a field | Ignored |
| B6 | `type`, `display`, `options` removed from every field | Plain text fields, as before this feature |
| B7 | A `sex` catalogue field with `type` = `"NUMBER"` added | The catalogue control (male, female); `type` is ignored |

In every case the config loads, other fields work normally and the protocol can be started.

Also run the existing scenario tests and `WebSampleConfigsTest` unchanged. They must still pass.

## 5. Part C: with the real server (live)

### 5.1 Set up in the web editor

Follow the environment, reporting and secrets rules of `docs/testing/e2e/test-plan.md` (§1 to §5).
The server must run web commit `4e734d8` or later.

1. Create a study and a protocol "E2E <MMDD> Field types" with one phonation task. Assign the study
   to the test clinic.
2. In **Participant identifiers**, tick Participant code. Add these custom fields:

   | Name | Label | Field type | Settings |
   |---|---|---|---|
   | `handedness` | Handedness | Single choice, radio buttons | Required. "Left-handed" with code `left`, "Right-handed" with code `right` |
   | `diagnosis` | Diagnosis | Single choice, dropdown | "Parkinson's disease" with code `PD`, "Healthy control" with code `HC` |
   | `symptoms` | Symptoms | Multiple choice | "Třes", "Rigidity", "Bradykinesia"; leave the codes as filled in |
   | `weight` | Weight | Number | 30.5 to 250, decimals allowed, unit `kg` |
   | `updrs` | MDS-UPDRS III | Number | 0 to 132 |
   | `diagnosis_date` | Date of diagnosis | Date | none |

3. Set the file name template to
   `${field.patient_code}_${field.handedness}_${field.updrs}_${field.diagnosis_date}_${taskIndex}_${task.subtype}_Rep${repetition}`
   and save. 📷 The dialog with its preview.
4. Check `GET /api/site-config/<token>`: every field has its `type`, and the code of "Třes" is `tres`.

### 5.2 Steps

| # | Step | Expected |
|---|---|---|
| C1 | Refresh the config in the app and open the form 📷 | The same fields, order, labels and controls as the web preview. Exact styling may differ |
| C2 | Press Continue on the empty form | Errors on Participant code and Handedness only |
| C3 | Enter code `E2E<MMDD>-FT-1`, Left-handed, Parkinson's disease, Třes and Bradykinesia, weight `72,5`, MDS-UPDRS III `32`, date 31 January 2020. Continue | The session starts. `participant.json` has `left`, `PD`, `tres;bradykinesia`, `72.5`, `32`, `2020-01-31` |
| C4 | Record, process and check the clip name | `E2E<MMDD>-FT-1_left_32_2020-01-31_0_PHONATION_Rep1.wav` |
| C5 | Upload, then open the recording on the web and press **Show values** 📷 | The same values as in C3, as codes. Before pressing it, only the participant code is visible |
| C6 | On the web, change the label "Left-handed" to "Left hand", keep the code and save. Refresh the app and choose that option in a new session | The app shows "Left hand" and stores `left` |
| C7 | On the web, remove the option "Healthy control" and add "Multiple system atrophy". Refresh the app | The dropdown has the new options. The earlier session's stored values are unchanged |
| C8 | Disconnect the network, restart the app and open the form | The same controls, from the cached config |
| C9 | Switch the app language to Czech and open the form | Custom labels are unchanged (the web has one text for all languages). The app's own texts, such as the empty dropdown and the errors, are in Czech |
| C10 | Start a protocol saved before this feature | The form looks and behaves as before |

C7 removes one option and adds another because a choice field needs at least two.

## 6. Part D: app versions without support (live)

Clinics update at different times, so a build without the feature must stay usable. Use the last
release before it, with the protocol from part C.

| # | Step | Expected |
|---|---|---|
| D1 | Refresh the config and open the form 📷 | The config loads. Every custom field is a text box with a hint, such as `left / right` |
| D2 | Enter `Left-handed` in Handedness | Refused by the fallback regex |
| D3 | Enter `left`, `tres;bradykinesia`, `72.5`, `32`, `2020-01-31` | Accepted; the same stored values as in C3 |
| D4 | Enter `500` in Weight | Accepted. This is a known limit: the fallback cannot check min and max |
| D5 | Enter `72,5` in Weight | Refused; old builds need a decimal point |

## 7. Done when

- Parts A and B pass in CI, together with the existing suite.
- Parts C and D are run once on a release candidate, with a report and no open blocker or major
  finding.
- Anything these documents leave open is recorded as a `question` finding, not decided in a test.

**Worth agreeing on before writing the tests:** the tag for clearing an answer (§2.3), and whether
an unanswered optional field is stored as `""` or left out (A4 accepts both).
