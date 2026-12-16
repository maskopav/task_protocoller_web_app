// src/utils/customFields.js
//
// Typed custom participant fields (protocols.required_identifiers entries with
// catalogue: false and a `type`). No `type` = free text, the original kind.
// Spec: docs/custom_field_types/01_spec.md. The editor checks the same rules in
// frontend/src/components/Identifiers/IdentifierFields.js (customFieldError).

const EXT_TYPE = { single: "SINGLE_CHOICE", multiple: "MULTIPLE_CHOICE", number: "NUMBER", date: "DATE" };
// Names the desktop app renders its own way (extConfig.js CATALOGUE): a `type` on one is ignored there.
const CATALOGUE_NAMES = new Set(["current_date", "sex", "education", "patient_code", "surname", "year_of_birth"]);
const DISPLAYS = ["radio", "dropdown"];
const OPTION_CODE = /^[A-Za-z0-9_-]+$/;
export const CUSTOM_FIELD_LIMITS = { options: 100, code: 50, label: 200, unit: 20 };

// Joins the codes of a multiple choice answer; never part of a code.
const MULTIPLE_SEPARATOR = ";";

const typeOf = (f) => (f && typeof f === "object" && !f.catalogue && f.type && f.type !== "text" ? f.type : null);
const isUnset = (v) => v === undefined || v === null || v === "";
const isText = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;

const optionsError = (options) => {
  const L = CUSTOM_FIELD_LIMITS;
  if (!Array.isArray(options) || options.length < 2) return "needs at least 2 options";
  if (options.length > L.options) return `has more than ${L.options} options`;
  const seen = new Set();
  for (const [i, o] of options.entries()) {
    if (!isText(o?.label, L.label)) return `options[${i}].label must be a text of 1-${L.label} characters`;
    if (typeof o.value !== "string" || o.value.length > L.code || !OPTION_CODE.test(o.value)) {
      return `options[${i}].value must be 1-${L.code} characters: letters, digits, _ or -`;
    }
    if (seen.has(o.value)) return `options[${i}].value "${o.value}" is used twice`;
    seen.add(o.value);
  }
  return null;
};

const numberError = (f) => {
  for (const key of ["min", "max"]) {
    if (isUnset(f[key])) continue;
    if (typeof f[key] !== "number" || !Number.isFinite(f[key])) return `${key} must be a number`;
    if (!f.decimals && !Number.isInteger(f[key])) return `${key} must be a whole number unless decimals is true`;
  }
  if (!isUnset(f.min) && !isUnset(f.max) && f.min > f.max) return "min is greater than max";
  if (!isUnset(f.decimals) && typeof f.decimals !== "boolean") return "decimals must be a boolean";
  if (!isUnset(f.unit) && (typeof f.unit !== "string" || f.unit.length > CUSTOM_FIELD_LIMITS.unit)) {
    return `unit must be a text of at most ${CUSTOM_FIELD_LIMITS.unit} characters`;
  }
  return null;
};

// null when every typed custom field is valid, else the reason.
export const customFieldsError = (fields) => {
  if (fields === undefined || fields === null) return null;
  // A JSON string would be stored and later read back as an unchecked array.
  if (!Array.isArray(fields)) return "required_identifiers must be an array";
  for (const f of fields) {
    const type = typeOf(f);
    if (!type) continue;
    let reason = null;
    if (typeof type !== "string" || !Object.hasOwn(EXT_TYPE, type)) reason = `unknown type "${type}"`;
    else if (CATALOGUE_NAMES.has(f.name)) reason = "a standard field cannot have a type; use another name";
    else if (type === "single" || type === "multiple") {
      reason = optionsError(f.options);
      if (!reason && type === "single" && !isUnset(f.display) && !DISPLAYS.includes(f.display)) {
        reason = `display must be ${DISPLAYS.join(" or ")}`;
      }
    } else if (type === "number") reason = numberError(f);
    if (reason) return `${f.name}: ${reason}`;
  }
  return null;
};

// The desktop app strips everything outside [A-Za-z0-9_-] from a value it puts
// into a file name: "a;b" would become "ab" and 72.5 would become 725.
export const isFileNameField = (f) => {
  const type = typeOf(f);
  return type !== "multiple" && !(type === "number" && f.decimals);
};

// regex + placeholder for desktop builds that do not know `type` and show a text box.
const textFallback = (type, f) => {
  if (type === "date") return { placeholder: "yyyy-MM-dd", regex: "\\d{4}-\\d{2}-\\d{2}" };
  if (type === "number") {
    const sign = !isUnset(f.min) && f.min >= 0 ? "" : "-?";
    const range = isUnset(f.min) && isUnset(f.max) ? "" : `${f.min ?? ""} – ${f.max ?? ""}`.trim();
    return {
      placeholder: [range, f.unit?.trim()].filter(Boolean).join(" "),
      regex: `${sign}\\d+${f.decimals ? "(\\.\\d+)?" : ""}`,
    };
  }
  const codes = f.options.map((o) => o.value);
  const any = codes.join("|");
  return type === "single"
    ? { placeholder: codes.join(" / "), regex: any }
    : { placeholder: codes.join(MULTIPLE_SEPARATOR), regex: `(${any})(${MULTIPLE_SEPARATOR}(${any}))*` };
};

// The PatientField keys of a typed custom field, or null for a text (or
// catalogue) field. optionKey(i) stores option i's label and returns its key.
export const typedPatientField = (f, optionKey) => {
  const type = typeOf(f);
  // Stored rows are validated on save; an invalid one is served as plain text.
  if (!type || customFieldsError([f])) return null;
  const out = { ...textFallback(type, f), type: EXT_TYPE[type] };
  if (type === "single") out.display = f.display === "dropdown" ? "DROPDOWN" : "RADIO";
  if (type === "single" || type === "multiple") {
    out.options = f.options.map((o, i) => ({ value: o.value, labelKey: optionKey(i, o.label) }));
  }
  if (type === "number") {
    if (!isUnset(f.min)) out.min = f.min;
    if (!isUnset(f.max)) out.max = f.max;
    out.decimals = !!f.decimals;
    if (f.unit?.trim()) out.unit = f.unit.trim();
  }
  return out;
};
