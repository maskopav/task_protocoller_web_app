// src/utils/fieldValidation.js
// Trust-boundary validation for the comma-separated free-text list columns
// (countries / contact_persons / contact_emails) and the site access token.
// The frontend duplicates these checks for UX only — req.body is reachable
// with curl and any valid admin JWT, so these are the ones that count.

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

export const splitList = (v) =>
  String(v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// The first offending entry, or null when the list is valid or empty.
// ponytail: format only — no MX lookup, no deliverability check. Add one if
// bounced study contacts ever become a real problem.
export const firstInvalidEmail = (v) =>
  splitList(v).find((e) => !EMAIL.test(e)) ?? null;

// Deliberately wider than the generator's 32-hex output: the seeded tokens
// ('paris000...') are alphanumeric but NOT hex, so a hex-only rule would make
// every seeded site unsavable. URL-safe charset because the token is a path
// segment in GET /site-config/:token. Lower bound 16 stops a master setting a
// guessable credential; upper bound 64 is the column width.
export const isValidAccessToken = (v) =>
  /^[A-Za-z0-9_-]{16,64}$/.test(String(v ?? ""));

// Blank or absent means "leave the stored value alone" — see updateSite.
export const normalizeToken = (input) => {
  const t = typeof input === "string" ? input.trim() : "";
  return t === "" ? null : t;
};

export const TOKEN_FORMAT_ERROR =
  "Access token must be 16-64 characters: letters, digits, _ or -";

// A clinic name is free text of 1-64 characters (spaces and accents allowed),
// trimmed and not empty. The desktop app sanitises it itself when it builds file
// names, so the server never has to restrict the alphabet (spec F-008).
export const SITE_NAME_MAX_LENGTH = 64;

export const isValidSiteName = (v) => {
  if (typeof v !== "string") return false;
  const name = v.trim();
  return name.length >= 1 && name.length <= SITE_NAME_MAX_LENGTH;
};

// --- Desktop-app config fields ------------------------------------------------
// Mirrors frontend/src/components/Identifiers/IdentifierFields.js.

export const DEFAULT_RECORDINGS_FILE_NAME =
  "${siteName}_${taskIndex}_${task.subtype}_Rep${repetition}";

// null when valid, else the reason. `fieldNames` are the identifier names
// of the protocol usable in a file name; every ${field.x} must reference one of them.
export const validateFileNameTemplate = (tpl, fieldNames = []) => {
  const s = String(tpl ?? "");
  if (!s.includes("${taskIndex}")) return "recordings_file_name must contain ${taskIndex}";
  const unknown = [...s.matchAll(/\$\{field\.([^}]*)\}/g)]
    .map((m) => m[1])
    .filter((n) => !fieldNames.includes(n));
  return unknown.length
    ? `recordings_file_name references identifier(s) that are undefined or cannot be used in a file name: ${unknown.join(", ")}`
    : null;
};

export const isValidHttpUrl = (v) => /^https?:\/\/\S+$/.test(String(v ?? ""));

// Site settings pushed to the desktop app (sites.config_json). Known keys are
// type-checked, unknown keys are stripped rather than rejected so callers that
// re-post an older config_json (activate/deactivate button) keep working.
const SITE_SETTING_TYPES = {
  defaultLanguage: "string",
  languages: "string[]",
  defaultMicName: "string",
  defaultMicGain: "gain",
  enableEditor: "boolean",
  indicatorType: "CIRCLE|WAVEFORM",
  useCalibration: "boolean",
};

// Mic gain is on the Windows sound-panel scale: a whole number 0–100.
export const isValidMicGain = (v) => Number.isInteger(v) && v >= 0 && v <= 100;

const matchesType = (v, type) => {
  if (type === "gain") return isValidMicGain(v);
  if (type === "string[]") return Array.isArray(v) && v.every((x) => typeof x === "string");
  if (type.includes("|")) return type.split("|").includes(v);
  return typeof v === type && !(type === "number" && Number.isNaN(v));
};

// Returns { value } with only the known, well-typed keys, or { error }.
export const normalizeSiteSettings = (obj) => {
  if (obj == null) return { value: null };
  if (typeof obj !== "object" || Array.isArray(obj)) return { error: "config_json must be a JSON object" };
  const value = {};
  for (const [key, type] of Object.entries(SITE_SETTING_TYPES)) {
    if (obj[key] === undefined || obj[key] === null) continue;
    if (!matchesType(obj[key], type)) {
      return { error: `config_json.${key} must be ${type === "gain" ? "an integer 0-100" : type}` };
    }
    value[key] = obj[key];
  }
  return { value };
};

// --- Custom speech task texts ---------------------------------------------------
// protocol_tasks.params.texts of a customSpeech task: { <lang>: { title, instructions[] } },
// one instructions entry per instruction card (inline HTML). Every language is
// optional (the config falls back to another language's text), so only the shape
// and sizes are checked. Emission: extConfig.js customSpeechTexts().
export const CUSTOM_SPEECH_LIMITS = { languages: 20, title: 500, cards: 20, card: 5000 };
const LANG_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// null when acceptable (absent counts as acceptable), else the reason.
export const customSpeechTextsError = (texts) => {
  if (texts === undefined || texts === null) return null;
  const L = CUSTOM_SPEECH_LIMITS;
  if (!isPlainObject(texts)) return "texts must be an object keyed by language code";
  const langs = Object.keys(texts);
  if (langs.length > L.languages) return `texts has more than ${L.languages} languages`;
  for (const lang of langs) {
    if (!LANG_CODE.test(lang)) return `texts.${lang}: not a language code`;
    const t = texts[lang];
    if (t === null) continue;
    if (!isPlainObject(t)) return `texts.${lang} must be an object { title, instructions }`;
    if (t.title != null && typeof t.title !== "string") return `texts.${lang}.title must be a string`;
    if (typeof t.title === "string" && t.title.length > L.title) return `texts.${lang}.title is longer than ${L.title} characters`;
    if (t.instructions == null) continue;
    if (!Array.isArray(t.instructions)) return `texts.${lang}.instructions must be an array of strings`;
    if (t.instructions.length > L.cards) return `texts.${lang}.instructions has more than ${L.cards} cards`;
    for (const [i, card] of t.instructions.entries()) {
      if (typeof card !== "string") return `texts.${lang}.instructions[${i}] must be a string`;
      if (card.length > L.card) return `texts.${lang}.instructions[${i}] is longer than ${L.card} characters`;
    }
  }
  return null;
};

// --- Passwords ---------------------------------------------------------------
// Minimum mirrors the frontend (OnboardingPage / ResetPasswordModal). The upper
// bound is bcrypt's: it silently ignores everything past 72 bytes.
export const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;

// null when acceptable, else the reason.
export const passwordError = (v) => {
  if (typeof v !== "string") return "Password is required";
  if (v.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (Buffer.byteLength(v, "utf8") > PASSWORD_MAX_BYTES) {
    return `Password must be at most ${PASSWORD_MAX_BYTES} bytes long.`;
  }
  return null;
};
