# Custom participant field types: desktop app brief

**Audience:** NewShare (desktop app) developers.

**Status:** the web side emits this contract from 2026-12-16. The app does not implement it yet.

**Normative text:** [`../ext_app_Task_Configuration_JSON_Spec.md`](../ext_app_Task_Configuration_JSON_Spec.md) §5.1.
If the two documents disagree, that spec wins. NewShare keeps its own copy of the spec
(`docs/Task_Configuration_JSON_Spec.md`), which needs the same §5.1.

## 1. What changes in the config

A PatientField can carry an optional `type`, plus the settings of that type:

```json
{
  "name": "handedness",
  "labelKey": "p120_f_handedness_label",
  "helpKey": "p120_f_handedness_help",
  "placeholder": "left / right / both",
  "regex": "left|right|both",
  "required": true,
  "type": "SINGLE_CHOICE",
  "display": "RADIO",
  "options": [
    { "value": "left", "labelKey": "p120_f_handedness_o1" },
    { "value": "right", "labelKey": "p120_f_handedness_o2" },
    { "value": "both", "labelKey": "p120_f_handedness_o3" }
  ]
}
```

| `type` | Extra keys | Control | Stored value |
|---|---|---|---|
| absent | none | Text field, as today | As entered |
| `SINGLE_CHOICE` | `options`, `display` (`RADIO` or `DROPDOWN`) | Radio buttons or dropdown | The option's `value` |
| `MULTIPLE_CHOICE` | `options` | Checkboxes | The ticked `value`s joined by `;`, in `options` order |
| `NUMBER` | `decimals` (always sent); `min`, `max`, `unit` (only when set) | Number input, `unit` shown after it | Digits with an optional leading `-` and `.` as the decimal separator, e.g. `72.5` |
| `DATE` | none | Date picker | `yyyy-MM-dd` |

**Compatibility:**
- A text field has no `type` key, never `null`. Catalogue fields (`sex`, `education`, …) never have one.
- There is no `schemaVersion` bump, no new endpoint, and no change to the shape of `participant.json`
  (`fields` stays a map of strings) or of the upload ZIP.
- **App builds without support** ignore the new keys and show a text box. For them, `regex` and
  `placeholder` are derived from the type. The examiner has to type the code, and number limits
  are not enforced.

**Example:** `docs/ext_app_samples/identifier_types.json` has one field of each type, in two languages.

## 2. Required behaviour

1. **Ignore the fallback.** When `type` is present and supported, do not use `regex` or `placeholder`:
   no pattern check, and no hint text listing codes.
2. **Labels.** Show the localized `labelKey` of an option, never its `value`. Store the `value`, never
   the label.
3. **Required.** `required` means one option chosen, at least one box ticked, or a non-blank number or
   date.
4. **Optional answers can be taken back.** The examiner must be able to clear an optional single
   choice, number or date. `RadioSelector` cannot unselect today. On the web, clicking the chosen
   radio button again clears it, and the dropdown has an empty entry.
5. **Multiple choice order.** Join the values in `options` order, whatever order they were ticked in.
   Nothing ticked is stored as a blank value, like an empty text field. A `value` never contains `;`.
6. **Number.** Check `min` and `max` inclusively. Reject a decimal part when `decimals` is false.
   Accept a typed comma and store it as a point (Czech and German keyboards).
7. **Date.** Any real calendar date is allowed, past or future.
8. **File names.** `${field.<name>}` uses the stored value through `sanitize()`, unchanged. The web
   refuses templates that use a `MULTIPLE_CHOICE` field or a `NUMBER` field with decimals, because
   `sanitize()` would turn `72.5` into `725`.

## 3. Validation of a received config (recommendation)

The web validates these fields on save. The rules it guarantees:
- 2 to 100 options, each with a non-empty label
- `value`s unique within the field, matching `[A-Za-z0-9_-]{1,50}`
- `min` not greater than `max`, and both whole numbers when `decimals` is false

For hand-edited or future configs, the recommendation is to treat the field as plain text and log a
warning when:
- `type` is unknown
- a choice field has no usable `options`

Do not reject the whole config over one field. Keep `type` and `display` as strings in the model: an
enum would make decoding fail on an unknown value. The fallback `regex` still applies to a field
treated as text.

## 4. Touch points in NewShare (branch `old_ui`, commit `c49b4b7`)

Paths are under `app/src/main/kotlin/org/example/app/`.

| File | Change |
|---|---|
| `domain/config/PatientField.kt` | Add `type: String?`, `display: String?`, `options: List<PatientFieldOption>`, `min: Double?`, `max: Double?`, `decimals: Boolean`, `unit: String?`, all with defaults |
| `domain/participant/PatientFieldCatalogue.kt` | `kindOf` takes only a name. Let it take the field, and add kinds for the new types. The name decides first, so catalogue fields stay as they are. `Choice` holds bare strings today and needs a label key per option |
| `domain/participant/ParticipantValidator.kt` | Checks per kind (§2). `NotAnOption` fits choice fields; number limits need a new error, with the limits in its message |
| `navigation/PatientInfoComponent.kt` | Uses `kindOf(it.name)` for the auto-filled date. Values stay strings, so `State` does not need to change |
| `ui/PatientInfoContent.kt` | Controls for the new kinds. `RadioSelector` and `DropdownSelector` can be reused; checkboxes exist in `ui/TaskContent.kt` |
| `domain/config/ConfigValidator.kt` | Warnings as in §3, next to `InvalidShowIf` |
| `domain/localization/BuiltinStrings.kt` | Messages for number and date errors in every built-in language. `patientInfo.chooseOption` already exists for an empty dropdown |

**Tests:**
- Copy `identifier_types.json` to `app/src/test/resources/fixtures/config/web_identifier_types.json`
  and load it in `WebSampleConfigsTest`.
- Extend `ConfigDecoderTest`, `ConfigValidatorTest`, `ParticipantValidatorTest`,
  `PatientFieldCatalogueTest`, `PatientInfoComponentTest` and `PatientInfoUiTest`.

## 5. Test cases for the app

A full end-to-end plan with test data and steps is in
[`03_desktop_e2e_test_plan.md`](03_desktop_e2e_test_plan.md). The short list:

| # | Setup | Action | Expected |
|---|---|---|---|
| 1 | Required `handedness`, `RADIO` | Press Continue with nothing chosen | "Required" error, no session is created |
| 2 | Same as #1 | Choose "Left-handed", then Continue | `participant.json` has `"handedness": "left"`, and `${field.handedness}` renders `left` |
| 3 | Optional `diagnosis`, `DROPDOWN` | Choose an option, then clear it | Stored blank, and Continue is allowed |
| 4 | `symptoms`, options tremor, rigidity, bradykinesia | Tick rigidity, then tremor | Stored as `tremor;rigidity` |
| 5 | `weight`, 30 to 250, decimals | Enter `72,5` | Stored as `72.5` |
| 6 | Same as #5 | Enter `29.9`, then `250` | `29.9` is refused with the limits named; `250` is accepted |
| 7 | `updrs`, 0 to 132, no decimals | Enter `12.5` | Refused |
| 8 | `diagnosis_date` | Pick 31 January 2020 | Stored as `2020-01-31` |
| 9 | Two languages served | Switch the app language | Labels come from that language's `strings`; stored values do not change |
| 10 | `type: "SLIDER"` | Load the config | Warning logged, text field shown, config loads |
| 11 | `visit_number`, no `type` | Enter a value | Works as today: `regex` and `placeholder` apply |
