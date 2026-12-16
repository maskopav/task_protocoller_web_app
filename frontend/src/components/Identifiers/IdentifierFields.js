// src/components/Identifiers/IdentifierFields.js
//
// Participant identifiers ("patientFields" in the desktop app's config).
// A protocol stores an array of field objects in protocols.required_identifiers:
//   { name, catalogue, label, help, placeholder, regex, required }
// and, on typed custom fields (no type = text; docs/custom_field_types/01_spec.md):
//   { type, options: [{ value, label }], display, min, max, decimals, unit }
// Catalogue entries are picked by stable `name`; the desktop app attaches its
// own semantics to some of them (current_date is auto-filled, sex/education
// render fixed options). Custom fields carry plain-string label/help.
// The backend mirrors these constants in backend/src/utils/extConfig.js.

export const FIELD_NAME_RE = /^[a-z][a-z0-9_]*$/;

// Safe fallback (no identifier variables) used when a protocol has no template.
export const DEFAULT_RECORDINGS_FILE_NAME =
  '${siteName}_${taskIndex}_${task.subtype}_Rep${repetition}';
// Prefill for NEW protocols, paired with a prefilled patient_code identifier.
export const NEW_PROTOCOL_FILE_NAME = '${field.patient_code}_' + DEFAULT_RECORDINGS_FILE_NAME;

// Tokens the desktop app substitutes in the template, with the sample value
// used in the admin's preview. `key` points at admin.json fileName.vars.<key>.
export const FILE_NAME_TOKENS = [
  { token: '${siteName}',       key: 'siteName',       sample: 'CLINIC-01' },
  { token: '${taskIndex}',      key: 'taskIndex',      sample: '03' },
  { token: '${task.subtype}',   key: 'subtype',        sample: 'PHONATION' },
  { token: '${repetition}',     key: 'repetition',     sample: '1' },
  { token: '${installationId}', key: 'installationId', sample: 'fdc4-qw7w-sA54' },
];

export const fieldToken = (name) => '${field.' + name + '}';

// Labels/help come from common.json identifiers.catalogue.<name>.{label,help}.
export const IDENTIFIER_CATALOGUE = [
  { name: 'current_date',  placeholder: '',      regex: '',               required: true  },
  { name: 'sex',           placeholder: '',      regex: '',               required: true  },
  { name: 'education',     placeholder: '',      regex: '',               required: false },
  { name: 'patient_code',  placeholder: 'HC001', regex: '[A-Za-z0-9_-]+', required: true  },
  { name: 'surname',       placeholder: '',      regex: '',               required: false },
  { name: 'year_of_birth', placeholder: '1965',  regex: '\\d{4}',         required: false },
];

// Options the desktop app renders for fixed-choice catalogue fields. The web
// never emits these — they exist only for the in-browser protocol preview.
export const CATALOGUE_OPTIONS = {
  sex: ['male', 'female'],
  education: ['less than upper secondary', 'upper secondary and vocational', 'tertiary education'],
};

// Legacy string ids stored before the object shape existed. first_name has no
// catalogue equivalent and is dropped.
export const LEGACY_ID_MAP = {
  external_id: 'patient_code',
  last_name: 'surname',
  birth_year: 'year_of_birth',
  gender: 'sex',
};

export const catalogueField = (name, over = {}) => ({
  ...IDENTIFIER_CATALOGUE.find((f) => f.name === name),
  label: '',
  help: '',
  ...over,
  catalogue: true,
});

export const emptyCustomField = () => ({
  name: '', catalogue: false, label: '', help: '', placeholder: '', regex: '', required: false,
});

// --- Typed custom fields --------------------------------------------------------
// The backend re-checks the same rules (backend/src/utils/customFields.js).

export const CUSTOM_FIELD_TYPES = ['text', 'single', 'multiple', 'number', 'date'];
export const CUSTOM_FIELD_LIMITS = { options: 100, code: 50, label: 200, unit: 20 };
export const OPTION_CODE_RE = /^[A-Za-z0-9_-]+$/;
// Joins the codes of a multiple choice answer; never part of a code.
export const MULTIPLE_SEPARATOR = ';';

export const fieldType = (f) => (f.catalogue ? 'text' : f.type || 'text');
export const isChoiceField = (f) => ['single', 'multiple'].includes(fieldType(f));

// Latin letters that NFD does not split into a base letter and an accent.
const PLAIN_LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i' };

// "Levák (L)" -> "levak_l"; empty when the label has no Latin letters or digits.
export const codeFromLabel = (label) =>
  String(label ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[ßæœøđðłþı]/g, (c) => PLAIN_LETTERS[c])
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, CUSTOM_FIELD_LIMITS.code)
    .replace(/^_+|_+$/g, '');

const isUnset = (v) => v === undefined || v === null || v === '';

// What is wrong with a custom field's type settings: a validation.protocol.*
// key, or null. Settings left over from another type are ignored.
export const customFieldError = (f) => {
  const L = CUSTOM_FIELD_LIMITS;
  const type = fieldType(f);
  if (!CUSTOM_FIELD_TYPES.includes(type)) return 'fieldTypeUnknown';
  if (isChoiceField(f)) {
    const options = f.options || [];
    if (options.length < 2 || options.length > L.options) return 'fieldOptionCount';
    if (options.some((o) => !o.label?.trim() || o.label.length > L.label)) return 'fieldOptionLabel';
    const codes = options.map((o) => o.value || '');
    if (codes.some((c) => !OPTION_CODE_RE.test(c) || c.length > L.code)) return 'fieldOptionCode';
    if (new Set(codes).size !== codes.length) return 'fieldOptionDuplicate';
  }
  if (type === 'number') {
    const limits = [f.min, f.max].filter((v) => !isUnset(v));
    if (limits.some((v) => !Number.isFinite(v) || (!f.decimals && !Number.isInteger(v)))) return 'fieldLimitNumber';
    if (limits.length === 2 && f.min > f.max) return 'fieldLimitOrder';
    if ((f.unit || '').length > L.unit) return 'fieldUnitLength';
  }
  return null;
};

// A new preset option. `auto` (the code follows the label; false once typed by
// hand) marks options of a not yet saved protocol, `savedValue` is a saved
// option's code before an edit. Editor state only: cleanCustomField drops both.
export const emptyOption = () => ({ value: '', label: '', auto: true });

const TYPE_KEYS = {
  text: [],
  single: ['options', 'display'],
  multiple: ['options'],
  number: ['min', 'max', 'decimals', 'unit'],
  date: [],
};

// A field as it is stored: no settings of the types it is not, no editor state.
// draft: the dialog was saved but the protocol not yet, so that state is kept.
// Returns an equal object (same key order) for a field that is already clean.
export const cleanCustomField = (f, { draft = false } = {}) => {
  if (f.catalogue) return f;
  const type = fieldType(f);
  const out = { ...f };
  if (type === 'text') delete out.type;
  else {
    // Only what is there: adding keys would make an untouched protocol look edited.
    if (out.placeholder) out.placeholder = '';
    if (out.regex) out.regex = '';
  }
  for (const key of Object.values(TYPE_KEYS).flat()) {
    if (!TYPE_KEYS[type]?.includes(key) || isUnset(out[key])) delete out[key];
  }
  if (out.options) {
    out.options = out.options.map(({ savedValue, ...o }) => {
      if (!draft) return { value: o.value, label: o.label };
      return savedValue === undefined || savedValue === o.value ? o : { ...o, savedValue };
    });
  }
  return out;
};

// Whether a non-empty participant value is acceptable for the field.
export const isValidFieldValue = (f, value) => {
  const codes = (f.options || []).map((o) => o.value);
  switch (fieldType(f)) {
    case 'single': return codes.includes(value);
    case 'multiple': return value.split(MULTIPLE_SEPARATOR).every((c) => codes.includes(c));
    case 'number': {
      // A browser's number input also accepts ".5" and "1e2"; see storedFieldValue.
      const n = Number(value);
      if (!Number.isFinite(n) || (!f.decimals && !Number.isInteger(n))) return false;
      return (isUnset(f.min) || n >= f.min) && (isUnset(f.max) || n <= f.max);
    }
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(value);
    default: return !f.regex || new RegExp(`^(?:${f.regex})$`).test(value);
  }
};

// The value as it is saved: numbers in plain notation (".5" -> "0.5").
export const storedFieldValue = (f, value) =>
  (fieldType(f) === 'number' && value ? String(Number(value)) : value);

// An entered value; own keys only, since a field may be named "constructor".
export const valueOf = (values, name) => (Object.hasOwn(values, name) ? values[name] || '' : '');

// The desktop app strips everything outside [A-Za-z0-9_-] from a value it puts
// into a file name: "a;b" would become "ab" and 72.5 would become 725.
export const isFileNameField = (f) => {
  const type = fieldType(f);
  return type !== 'multiple' && !(type === 'number' && f.decimals);
};

// Accepts the stored array in either shape and returns field objects only.
export const normalizeIdentifiers = (arr) =>
  (Array.isArray(arr) ? arr : [])
    .map((x) => (typeof x === 'string' ? (LEGACY_ID_MAP[x] ? catalogueField(LEGACY_ID_MAP[x]) : null) : x))
    .filter((x) => x && typeof x === 'object');

// Sample values for the filename preview. Typed custom fields use a possible
// answer; text ones fall back to their placeholder, then to their own name.
const IDENTIFIER_SAMPLES = {
  current_date: '2026-03-14',
  sex: 'male',
  education: 'tertiary',
  patient_code: 'HC001',
  surname: 'Novak',
  year_of_birth: '1965',
};

const customSample = (f) => {
  const type = fieldType(f);
  if (type === 'single') return f.options?.[0]?.value;
  if (type === 'number') return String(f.min ?? f.max ?? '') || '1';
  if (type === 'date') return IDENTIFIER_SAMPLES.current_date;
  return f.placeholder;
};

// Tokens a template uses, in order of appearance, duplicates dropped.
export const parseFileNameTokens = (template) =>
  [...new Set(String(template ?? '').match(/\$\{[^}]*\}/g) || [])];

// The template with every known token replaced by a sample value, so the admin
// sees what a real clip name will look like. Unknown tokens are left alone.
export const renderFileNameExample = (template, identifiers = []) => {
  const samples = Object.fromEntries(FILE_NAME_TOKENS.map((v) => [v.token, v.sample]));
  for (const f of normalizeIdentifiers(identifiers)) {
    samples[fieldToken(f.name)] = IDENTIFIER_SAMPLES[f.name] || customSample(f) || f.name;
  }
  return String(template ?? '').replace(/\$\{[^}]*\}/g, (m) => samples[m] ?? m) + '.wav';
};