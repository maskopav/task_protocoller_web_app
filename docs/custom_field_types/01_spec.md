# Spec: custom participant field types

Approved 2026-12-16. Status: all three increments done.

**Goal:** study admins collect clean, structured participant data without writing regexes, and
examiners click or pick instead of typing.

**Deliverable (this repo only):** type picker in the custom field card, working live preview, save
validation, config output, updated JSON spec, sample config, brief for the desktop app (NewShare).

## Field types

Stored in `protocols.required_identifiers[]` on custom fields (`catalogue: false`).

| Type | `type` | Admin sets | Saved participant value |
|---|---|---|---|
| Text | absent | placeholder, regex | as entered |
| Single choice | `single` | `options: [{value, label}]`, `display: radio\|dropdown` | the code (`left`) |
| Multiple choice | `multiple` | `options` | codes joined by `;` in option order (`tremor;rigidity`) |
| Number | `number` | `min`, `max`, `decimals`, `unit`, all optional | `72.5` |
| Date | `date` | nothing extra | `yyyy-MM-dd` |

## Config output

The PatientField gets `type` (`SINGLE_CHOICE`, `MULTIPLE_CHOICE`, `NUMBER`, `DATE`) plus the
settings of that type. A text field has no `type` key, so existing protocols emit the same config
as before. Option label keys are numbered (`p70_f_handedness_o1`), like questionnaire options;
numbered keys cannot collide with another field's `_label` / `_help` key.

Desktop builds that do not know `type` show a text box, so `regex` and `placeholder` are derived
from the type (`left|right`, `left / right`). A number's min/max cannot be expressed there.

## Acceptance criteria

1. The card has a "Field type" select and shows only that type's settings. Switching type and back
   before saving loses nothing.
2. Options can be added, removed and reordered. The code follows the label (`Levák` -> `levak`)
   until it is edited by hand. Codes of already saved options never change by themselves.
3. Saving is blocked, with a specific message, for fewer than 2 options, an empty option label, an
   empty, duplicate or invalid code (`A-Z a-z 0-9 _ -`), and min greater than max.
4. The server enforces the same rules (the MCP tools can save protocols too).
5. The preview shows the real control of each type, and the in-browser participant form accepts and
   checks the values.
6. Protocols without the new types produce exactly the same config as before.
7. All new editor text exists in en, cs and de.

## Decisions

- Option labels are one text for every language, like custom labels and help.
- Multiple choice and decimal number fields cannot be used in file names: the desktop app strips
  `;` and `.`, so `72.5` would become `725`.
- Editing the code of a saved option warns that old recordings keep the old code.
- No database migration and no `schemaVersion` bump.

## Increments

1. Data model, validation, config output -> review the sample config
   (`docs/ext_app_samples/identifier_types.json`).
2. Editor card and live preview -> review screenshots (800px and full width).
3. JSON spec and desktop brief -> review the brief.

## Out of scope

NewShare code, per-language labels, Yes/No, long text, an "Other: ___" option, default values,
conditional fields.
