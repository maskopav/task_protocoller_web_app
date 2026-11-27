# Spec: Participant identifiers editor — fix custom-field layout + live preview

## Context
In the protocol editor, the "Participant identifiers" modal (patientFields that the examiner fills in before recording) looks broken once you click **Add custom field**. The code shows why (`ProtocolEditor.jsx:557-581`, `ProtocolEditor.css:422-439, 501-511`):
- `.identifier-custom-row` is a 7-track grid (`repeat(5, minmax(0,1fr)) auto auto`) inside the 640px `ui-modal-wide`, which also has `.sub-options` padding and a left border. That leaves about 80px per input, so the placeholders ("name (a-z, 0-9, _)", "Help text") get cut off.
- The label cell's hint ("Shown as typed in every language.") wraps onto 3–4 lines in an 80px column. The row gets tall and the other inputs sit off-centre beside it.
- The placeholders are the only labels: once a field has a value, nothing says which box is which.
- A new field is empty, so Name and Label are red straight away. `.name-input-error` in ProtocolEditor.css (`flex:0; max-width:100px`) is a leftover sizing rule that should not apply in the grid.
- There's no way to see what the examiner will actually get.

**Goal:** an admin can add and edit a custom field without guessing, and sees what the desktop app will show.

## Decisions (confirmed with the user)
- **Layout:** each custom field becomes a stacked card. Fields are labelled and laid out in 2 columns: Name | Label(+hint), Help | Placeholder, Regex | Required. The delete button goes in the card header.
- **Preview:** the modal goes to `size="xl"`. The editor sits on the left and a live, read-only preview sits on the right. Below about 900px the preview drops under the editor (verify down to 800px; there's no phone support).

## Implementation
1. **Extract a presentational form** from `frontend/src/components/Identifiers/Identifiers.jsx`. The new `IdentifierFormFields.jsx` takes `{ fields, values, onChange, readOnly }` and holds the `labelOf`/`helpOf`/`renderControl` logic. `Identifiers.jsx` keeps its submit and validation and renders the new component, so its behaviour stays the same. The preview and the real form use the same code, so the preview can't drift from it.
2. **Card layout** in `ProtocolEditor.jsx` (custom-field block):
   - Use a `.identifier-custom-card` wrapper with a header (field name or "New custom field", delete `IconButton`) and a 2-column grid of `<label>`+input pairs.
   - Keep `CustomFieldLabelInput` and its hint, with the hint now under a full-width Label input.
   - Keep the existing aria-labels (the e2e and unit tests use them) and add visible labels.
3. **Preview pane:** `<aside className="identifier-preview">` with the heading "Preview — desktop app", which renders `IdentifierFormFields` with `readOnly` over the current `identifiers`. If no fields are selected, it shows an empty-state line.
4. **CSS** (`ProtocolEditor.css`): replace `.identifier-custom-row` with the card styles. Scope the `.name-input-error` sizing rule so it doesn't hit these inputs. Add a `.identifiers-editor` 2-column grid that collapses to 1 column at ≤900px. Reuse `Identifiers.css` for the preview form.
5. **i18n:** add the new keys (`identifiers.preview`, `identifiers.previewEmpty`, `identifiers.newField`) to `frontend/src/i18n/en/admin.json`, and to the other locales that already have `protocolEditor.identifiers.*`. These are UI strings, not stimuli.

Not touched: the stored field shape, `extConfig.js`, the desktop config JSON (desktop contract frozen), and the validation rules.

## Acceptance criteria
1. At 1280px and 800px viewports, a newly added custom field shows every input at ≥160px wide, each with a visible label. No placeholder or hint is cut off, and there's no off-centre row.
2. The preview updates live as fields are ticked or typed: label, " *" when required, placeholder, help, and selects for sex/education. It matches the participant form exactly.
3. The existing unit tests (`editor.test.jsx`, `CustomFieldLabelInput.test.jsx`, `IdentifierFields.test.js`) and the e2e test `protocol-manager.spec.ts` F-137 pass.
4. A new unit test checks that the preview renders a custom field's label, help and required marker.
5. Saved `required_identifiers` stay byte-identical for the same input (no data change).

## Verification plan / increments
1. **Verify the bug first** (no code changes): run the e2e stack, open the seeded protocol, click Add custom field, and take screenshots at 1280 and 800px. **Checkpoint:** show the screenshots and confirm the diagnosis above.
2. Extract `IdentifierFormFields` and run the unit tests → **checkpoint:** tests pass.
3. Card layout, preview pane, CSS and i18n → **checkpoint:** after screenshots at 1280 and 800px, shown next to the before shots.
4. New unit test, full `npm test` and the e2e protocol-manager spec, then `/verify` against criteria 1–5.

## Assumptions
- "Formatting is broken" means the custom-field row layout described above. Step 1's screenshot confirms or corrects this.
- The preview is read-only (no fake submit) and uses today's date for current_date.

## Results (2026-11-27)
| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Inputs ≥160px, labelled, no clipping, aligned | PASS | `screens/measurements-{before,after}.json`: before 82px wide, 7/10 clipped, Label sitting 28px off its row; after 308px (1280) / 334px (800), 0 clipped, rows on one centre line, no page h-scroll. `screens/before-1280.png`, `after-1280.png`, `after-800.png`, `after-800-preview.png` |
| 2 | Live preview matches participant form | PASS | Preview and `Identifiers.jsx` both render `IdentifierFormFields`; capture shows labels `New custom field / Diagnosis code * / Sex *`, help text, 1 select; beside editor at 1280, below at 800 |
| 3 | Existing tests pass | PASS | `npx vitest run`: 46 files / 397 tests; `npx playwright test protocol-manager`: 5 passed (incl. F-137); eslint clean |
| 4 | New unit test for preview | PASS | `src/components/Identifiers/IdentifierFormFields.test.jsx` (label, " *", help, placeholder, pattern, selects, untitled drafts, unique ids) |
| 5 | Saved data unchanged | PASS | No change to `IdentifierFields.js`, validation, `updateIdentifierAt` or backend; independent critic confirmed |

Extra fixes found on the way: the Regex input's accessible name was the example pattern `[a-zA-Z0-9_-]+` (it now has the visible label "Allowed format (regex)"); the preview's ids are positional so duplicate or empty draft names can't collide. Fixes for the critic's findings: preview select colour, and input padding under the fixed 34px height.

Follow-up (same day, editor only):
- Sex/Education no longer offer a Placeholder input (they render as selects, which ignore it).
- An empty Name/Label turns red only after the user leaves it or presses Save. A typed-but-invalid value (e.g. `Bad Name`, a duplicate) still shows at once. The message at the bottom follows the same rule.
- A Save attempt marks the fields that exist then. A card added afterwards starts clean.
- Bug found while verifying: with focus in an empty input, the first Save click was lost. The blur showed the bottom message, which made the centred dialog taller and moved Save away before mouseup. Now a blur only colours the border. The message appears after a Save attempt, or once a wrong name has been typed (in both cases it is already there before the click).
- Mutation-checked: putting back the blur-triggered message, or dropping "typed-invalid shows at once", each fails the test.
- Covered by the e2e test `protocol-manager.spec.ts` › "a new custom field is not red until left or saved; select fields offer no placeholder" (6/6 pass).

Re-capture: `CAPTURE_TAG=after npx playwright test -c playwright.capture.config.ts identifier-editor` (resets the e2e DB).
