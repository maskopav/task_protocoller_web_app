import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button, IconButton } from "../ui";
import CustomFieldLabelInput from "./CustomFieldLabelInput";
import {
  CUSTOM_FIELD_LIMITS,
  CUSTOM_FIELD_TYPES,
  OPTION_CODE_RE,
  codeFromLabel,
  customFieldError,
  emptyOption,
  fieldToken,
  fieldType,
  isChoiceField,
  isFileNameField,
} from "./IdentifierFields";

const swap = (list, i, j) => list.map((x, k) => (k === i ? list[j] : k === j ? list[i] : x));

// Preset options of a choice field: label + stored code. The code follows the
// label while `auto` (new options only, see emptyOption) until it is typed by hand.
function OptionsEditor({ field, showEmpty, onChange }) {
  const { t } = useTranslation(["admin"]);
  const tf = (key, opts) => t(`protocolEditor.identifiers.${key}`, opts);
  const options = field.options || [];
  const setAt = (i, patch) => onChange(options.map((o, k) => (k === i ? { ...o, ...patch } : o)));

  const setLabel = (o, i, label) => setAt(i, o.auto ? { label, value: codeFromLabel(label) } : { label });
  const setCode = (o, i, value) =>
    setAt(i, "auto" in o ? { value, auto: value === "" } : { value, savedValue: o.savedValue ?? o.value });

  const codeInvalid = (o) =>
    (o.value
      ? !OPTION_CODE_RE.test(o.value) || options.filter((x) => x.value === o.value).length > 1
      // A label without Latin letters gives no code: ask for one at once.
      : showEmpty || !!o.label?.trim());

  return (
    <div className="identifier-options-editor">
      <div className="identifier-option-row identifier-option-head" aria-hidden="true">
        <span>{tf("optionLabel")} *</span>
        <span>{tf("optionCode")} *</span>
      </div>
      {options.map((o, i) => (
        <div key={i}>
          <div className="identifier-option-row" data-testid="custom-field-option">
            <input
              type="text"
              aria-label={tf("optionLabelAria", { n: i + 1 })}
              className={showEmpty && !o.label?.trim() ? "name-input-error" : ""}
              maxLength={CUSTOM_FIELD_LIMITS.label}
              value={o.label}
              onChange={(e) => setLabel(o, i, e.target.value)}
            />
            <input
              type="text"
              aria-label={tf("optionCodeAria", { n: i + 1 })}
              className={`pe-mono${codeInvalid(o) ? " name-input-error" : ""}`}
              maxLength={CUSTOM_FIELD_LIMITS.code}
              value={o.value}
              onChange={(e) => setCode(o, i, e.target.value)}
            />
            <span className="identifier-option-actions">
              <IconButton icon="chevron" className="identifier-option-up" label={tf("optionUp")} disabled={i === 0} onClick={() => onChange(swap(options, i, i - 1))} />
              <IconButton icon="chevron" className="identifier-option-down" label={tf("optionDown")} disabled={i === options.length - 1} onClick={() => onChange(swap(options, i, i + 1))} />
              <IconButton icon="x" label={tf("optionRemove")} onClick={() => onChange(options.filter((_, k) => k !== i))} />
            </span>
          </div>
          {o.savedValue !== undefined && o.savedValue !== o.value && (
            <small className="identifier-option-warning">{tf("codeChanged", { code: o.savedValue })}</small>
          )}
        </div>
      ))}
      <div>
        <Button size="sm" variant="quiet" icon="plus" disabled={options.length >= CUSTOM_FIELD_LIMITS.options} onClick={() => onChange([...options, emptyOption()])} data-testid="add-field-option">
          {tf("addOption")}
        </Button>
      </div>
      <small className="identifier-label-hint">{tf("codeHint")}</small>
    </div>
  );
}

// min/max are stored as numbers, null when empty.
function LimitInput({ label, value, decimals, invalid, onChange }) {
  return (
    <label className="identifier-input">
      <span>{label}</span>
      <input
        type="number"
        step={decimals ? "any" : 1}
        className={invalid ? "name-input-error" : ""}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      />
    </label>
  );
}

// One custom participant field in the identifiers dialog.
// nameInvalid: empty or duplicate name; showError(prop, value, invalid) says
// whether to mark it yet; saveTried: a Save was blocked, so empty inputs show too.
export default function CustomFieldCard({ field: f, nameInvalid, showError, saveTried, onChange, onTouch, onRemove }) {
  const { t } = useTranslation(["admin"]);
  const tf = (key, opts) => t(`protocolEditor.identifiers.${key}`, opts);
  const displayName = useId();
  const type = fieldType(f);
  const typeError = customFieldError(f);
  // Wrong values show at once; missing ones wait for a Save attempt.
  const showTypeError = typeError && (saveTried || ["fieldOptionDuplicate", "fieldLimitNumber", "fieldLimitOrder"].includes(typeError)
    || (typeError === "fieldOptionCode" && f.options.some((o) => o.value && !OPTION_CODE_RE.test(o.value))));

  const setType = (next) => onChange({
    type: next,
    ...(["single", "multiple"].includes(next) && !f.options?.length ? { options: [emptyOption(), emptyOption()] } : {}),
  });

  return (
    <div className="identifier-custom-card" data-testid="custom-identifier">
      <div className="identifier-custom-head">
        <strong>{f.label?.trim() || f.name || tf("newField")}</strong>
        <IconButton icon="x" label={tf("removeField")} onClick={onRemove} />
      </div>
      <div className="identifier-custom-grid">
        <div className="identifier-label-cell">
          <label className="identifier-input">
            <span>{tf("nameField")} *</span>
            <input
              type="text"
              className={`pe-mono${showError("name", f.name, nameInvalid) ? " name-input-error" : ""}`}
              value={f.name}
              onChange={(e) => onChange({ name: e.target.value })}
              onBlur={() => onTouch("name")}
            />
          </label>
          <small className="identifier-label-hint">
            {isFileNameField(f)
              ? <>{tf("nameHint")} <code>{fieldToken(f.name || "name")}</code></>
              : tf("nameHintNoFile")}
          </small>
        </div>
        <CustomFieldLabelInput
          value={f.label}
          invalid={showError("label", f.label, !f.label?.trim())}
          onChange={(label) => onChange({ label })}
          onBlur={() => onTouch("label")}
        />
        <label className="identifier-input">
          <span>{tf("type")}</span>
          <select value={type} onChange={(e) => setType(e.target.value)} data-testid="custom-field-type">
            {CUSTOM_FIELD_TYPES.map((x) => <option key={x} value={x}>{tf(`types.${x}`)}</option>)}
          </select>
        </label>
        <label className="identifier-input">
          <span>{tf("help")}</span>
          <input type="text" value={f.help} onChange={(e) => onChange({ help: e.target.value })} />
        </label>

        {type === "text" && (
          <>
            <label className="identifier-input">
              <span>{tf("placeholder")}</span>
              <input type="text" value={f.placeholder} onChange={(e) => onChange({ placeholder: e.target.value })} />
            </label>
            <label className="identifier-input">
              <span>{tf("regexField")}</span>
              <input type="text" className="pe-mono" placeholder={tf("regex")} value={f.regex} onChange={(e) => onChange({ regex: e.target.value })} />
            </label>
          </>
        )}

        {type === "single" && (
          <div className="identifier-wide identifier-display" role="radiogroup" aria-label={tf("display")}>
            <span>{tf("display")}</span>
            {["radio", "dropdown"].map((d) => (
              <label key={d} className="checkbox-option">
                <input type="radio" name={displayName} checked={(f.display || "radio") === d} onChange={() => onChange({ display: d })} />
                {tf(`displays.${d}`)}
              </label>
            ))}
          </div>
        )}
        {isChoiceField(f) && (
          <div className="identifier-wide">
            <OptionsEditor field={f} showEmpty={saveTried} onChange={(options) => onChange({ options })} />
          </div>
        )}

        {type === "number" && (
          <div className="identifier-wide identifier-number-settings">
            <LimitInput label={tf("min")} value={f.min} decimals={f.decimals} invalid={["fieldLimitNumber", "fieldLimitOrder"].includes(typeError)} onChange={(min) => onChange({ min })} />
            <LimitInput label={tf("max")} value={f.max} decimals={f.decimals} invalid={["fieldLimitNumber", "fieldLimitOrder"].includes(typeError)} onChange={(max) => onChange({ max })} />
            <label className="identifier-input">
              <span>{tf("unit")}</span>
              <input type="text" maxLength={CUSTOM_FIELD_LIMITS.unit} value={f.unit || ""} onChange={(e) => onChange({ unit: e.target.value })} />
            </label>
            <label className="checkbox-option identifier-required">
              <input type="checkbox" checked={!!f.decimals} onChange={(e) => onChange({ decimals: e.target.checked })} />
              {tf("decimals")}
            </label>
          </div>
        )}

        {showTypeError && <div className="error-text identifier-wide" data-testid="custom-field-error">{t(`validation.protocol.${typeError}`)}</div>}

        <label className="checkbox-option identifier-wide identifier-required-row">
          <input type="checkbox" checked={!!f.required} onChange={(e) => onChange({ required: e.target.checked })} />
          {tf("required")}
        </label>
      </div>
    </div>
  );
}
