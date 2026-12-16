// src/utils/extConfig.js
//
// Transforms the web app's native protocol serialization (assembleProtocol()
// rows) into the desktop app's config format. Normative shape:
//   docs/ext_app_Task_Configuration_JSON_Spec.md
//   docs/config_alignment_decision_table.md ("Final decisions" section)
//
// buildExtConfig() is a pure function of its arguments so the same code serves
// GET /site-config/:token (siteController.js) and the fixture generator
// (backend/scripts/gen-ext-configs.js). Only loadLocales() touches the disk.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_RECORDINGS_FILE_NAME, isValidMicGain } from "./fieldValidation.js";
import { isLegacyDescription } from "./legacyDescription.js";
import { emittableRule } from "./questionRules.js";
import { decodeHtmlEntities } from "./htmlEntities.js";
import { normalizeTitle } from "./customSpeechText.js";
import { typedPatientField } from "./customFields.js";
import { semverKey, compareKeys } from "./semver.js";

export const SCHEMA_VERSION = 1;
const LANGS = ["en", "cs", "de"];

// ---------------------------------------------------------------------------
// Joint deliverables (rows 7a, 12a, 13 of the decision table). The frontend
// mirror of the catalogue lives in frontend/src/components/Identifiers/IdentifierFields.js.
// ---------------------------------------------------------------------------

const CATALOGUE = {
  current_date:  { placeholder: "",      regex: "",               required: true  },
  sex:           { placeholder: "",      regex: "",               required: true  },
  education:     { placeholder: "",      regex: "",               required: false },
  patient_code:  { placeholder: "HC001", regex: "[A-Za-z0-9_-]+", required: true  },
  surname:       { placeholder: "",      regex: "",               required: false },
  year_of_birth: { placeholder: "1965",  regex: "\\d{4}",         required: false },
};
const LEGACY_ID_MAP = { external_id: "patient_code", last_name: "surname", birth_year: "year_of_birth", gender: "sex" };

// Web task category -> ext VOCAL subtype. Anything voice-typed that is not
// listed becomes CUSTOM (generic VOCAL screen, no example audio, all text from
// the config). Questionnaire-typed tasks become QUESTIONNAIRE; every other
// type (vision, cognitive, motoric, camera) is skipped.
const VOCAL_SUBTYPE = {
  phonation: () => "PHONATION",
  syllableRepeating: (p) => (p.syllable === "pataka" ? "PATAKA" : "SYLLABLES"),
  retelling: () => "RETELLING",
  reading: () => "READING",
  monologue: () => "MONOLOGUE",
  pictureDescription: () => "PICTURE_DESCRIPTION",
  customSpeech: () => "CUSTOM",
};
// Voice task whose title and instruction cards the author writes per language
// (params.texts); its strings bypass the tasks.json templates (customSpeechTexts).
const CUSTOM_SPEECH = "customSpeech";
const SHOW_INDICATOR_DEFAULT = { phonation: true, syllableRepeating: true };

// Example audio the frontend ships under public/audio/illustrations/. Emitted
// as an absolute URL the desktop app downloads and caches.
const AUDIO_PARAM = { phonation: "phoneme", syllableRepeating: "syllable", retelling: "fairytale" };
const AUDIO_EXAMPLES = new Set(["phonation_a", "syllableRepeating_pataka", "retelling_pussInBoots", "retelling_redRidingHood"]);

// Emoji rating scale (frontend/src/config/emojiRatingScale.jsx) as a
// SINGLE_CHOICE with fixed option keys.
const RATING_LABELS = {
  en: ["Very bad", "Bad", "Okay", "Good", "Very good"],
  cs: ["Velmi špatné", "Špatné", "V pořádku", "Dobré", "Velmi dobré"],
  de: ["Sehr schlecht", "Schlecht", "Okay", "Gut", "Sehr gut"],
};
const RATING_KEYS = RATING_LABELS.en.map((_, i) => `rating_${i + 1}`);

const SETTINGS_DEFAULTS = {
  defaultLanguage: "en",
  languages: [],
  defaultMicName: "",
  defaultMicGain: undefined, // integer 0–100; omitted from the config when unset
  enableEditor: false,
  indicatorType: "CIRCLE",
  useCalibration: true,
};

// Placeholders that are UI widgets in the browser app, not text.
const UI_PLACEHOLDERS = new Set(["example", "playStory"]);

// ---------------------------------------------------------------------------
// Locales
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localeCache = new Map();

// Same path convention as emailService.js: I18N_PATH in prod (backend/locales,
// populated by the frontend build), frontend/src/i18n in dev.
export function loadLocales(baseDir) {
  const dir = baseDir
    ?? (process.env.I18N_PATH ? path.resolve(process.env.I18N_PATH) : path.join(__dirname, "../../../frontend/src/i18n"));
  if (localeCache.has(dir)) return localeCache.get(dir);
  const read = (lang, ns) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, lang, `${ns}.json`), "utf8")); }
    catch { return {}; }
  };
  const locales = Object.fromEntries(LANGS.map((l) => [l, { tasks: read(l, "tasks"), common: read(l, "common") }]));
  localeCache.set(dir, locales);
  return locales;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Real JSON boolean from a stored boolean, tinyint (0/1) or legacy string ("true"/"1").
const bool = (v, dflt) => {
  if (v === undefined || v === null || v === "") return dflt;
  return typeof v === "string" ? v === "true" || v === "1" : Boolean(v);
};
const num = (v, dflt) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? dflt : Number(v));

const settingsOf = (configJson) => {
  const s = { ...SETTINGS_DEFAULTS };
  const src = configJson && typeof configJson === "object" ? configJson : {};
  for (const k of Object.keys(SETTINGS_DEFAULTS)) {
    if (src[k] === undefined || src[k] === null) continue;
    if (k === "defaultMicGain") s[k] = isValidMicGain(Number(src[k])) ? Number(src[k]) : undefined;
    else if (typeof SETTINGS_DEFAULTS[k] === "boolean") s[k] = bool(src[k], SETTINGS_DEFAULTS[k]);
    else if (typeof SETTINGS_DEFAULTS[k] === "number") s[k] = num(src[k], SETTINGS_DEFAULTS[k]);
    else if (Array.isArray(SETTINGS_DEFAULTS[k])) s[k] = Array.isArray(src[k]) ? src[k].map(String) : [];
    else s[k] = String(src[k]);
  }
  return s;
};

// Entities -> characters in ONE pass (so "&amp;lt;" stays the text "&lt;"),
// named and numeric (utils/htmlEntities.js); an entity nbsp becomes a plain space.
// The desktop's RichTextParser treats every literal <bold>/</bold>/<italic>/
// </italic> as markup and has no escape, so a "<" that comes from an entity and
// would spell one of them gets a WORD JOINER (U+2060, zero-width) after it:
// the author's text "&lt;bold&gt;" shows as "<bold>" and does not style.
const LT = "\uE000"; // private-use stand-in for an entity-decoded "<"
export const MARKUP_BREAKER = "\u2060";
const decodeEntities = (s) =>
  decodeHtmlEntities(s, { "\u00a0": " ", "<": LT })
    .replace(new RegExp(`${LT}(?=\\/?(bold|italic)>)`, "g"), `<${MARKUP_BREAKER}`)
    .replace(new RegExp(LT, "g"), "<");

// Web HTML (Quill / tasks.json) -> ext paragraphs with inline <bold>/<italic>.
export function htmlToParagraphs(html) {
  return String(html ?? "")
    .replace(/<\/(p|li|h\d|div)>/gi, "\n\n")
    .replace(/(<br\s*\/?>\s*){2,}/gi, "\n\n")
    .split(/\n{2,}/)
    .map((p) =>
      decodeEntities(
        p.replace(/<(strong|b)(\s[^>]*)?>/gi, "<bold>").replace(/<\/(strong|b)>/gi, "</bold>")
          .replace(/<(em|i)(\s[^>]*)?>/gi, "<italic>").replace(/<\/(em|i)>/gi, "</italic>")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<(?!\/?(bold|italic)>)[^>]+>/g, "")
      ).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim()
    )
    .filter(Boolean);
}

// tasks.json node for a category in `lang`, with per-key fallback to `en`.
const catText = (locales, lang, category, key) =>
  locales[lang]?.tasks?.[category]?.[key] ?? locales.en?.tasks?.[category]?.[key] ?? "";
// Per-value fallback: a value missing in `lang` (e.g. an en-only reading topic) uses the en entry.
const paramValues = (locales, lang, category, param) => ({
  ...locales.en?.tasks?.[category]?.params?.[param]?.values,
  ...locales[lang]?.tasks?.[category]?.params?.[param]?.values,
});

// Resolves {{placeholder}} tokens the way the frontend does (translations.ts):
// a param whose translated value is a string -> that string; an object -> its
// label, with its other fields (text, topicDescription) available as further
// placeholders. Numbers/literals -> String(). UI widgets and unknowns -> "".
export function resolveText(tpl, params, category, lang, locales) {
  const scope = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (Array.isArray(v) || (v && typeof v === "object")) continue;
    const entry = paramValues(locales, lang, category, k)?.[v];
    if (entry && typeof entry === "object") {
      Object.assign(scope, entry);
      scope[k] = entry.label ?? String(v);
    } else if (typeof entry === "string") scope[k] = entry;
    else if (v !== undefined && v !== null) scope[k] = String(v);
  }
  return String(tpl ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) =>
    UI_PLACEHOLDERS.has(k) ? "" : (scope[k] ?? "")
  ).replace(/ {2,}/g, " ");
}

// Title + instruction cards of one task in one language. Voice tasks carry
// two cards (tasks.json `instructions1`/`instructions2`), one instruction key
// each; a card's inner paragraphs are joined with "\n\n" (spec §6). Tasks
// without them fall back to splitting `instructions` into paragraphs.
function taskTexts(category, params, lang, locales) {
  const text = (key) => resolveText(catText(locales, lang, category, key), params, category, lang, locales);
  const title = text("title").trim() || catText(locales, lang, category, "name") || category;
  const cards = ["instructions1", "instructions2"].map((k) => htmlToParagraphs(text(k)).join("\n\n")).filter(Boolean);
  return { title, paragraphs: cards.length ? cards : htmlToParagraphs(text("instructions")) };
}

// READING contract (config_alignment_decision_table.md): the passage the
// participant reads is the LAST instruction paragraph, after the Start-now card.
// The desktop drops that last key unconditionally, so a READING task ALWAYS
// carries it (otherwise the Start-now card would be lost). Content per language:
// that language's topic `text`, else that language's topic `label` (the paper
// text's name; cs/de tasks.json carry labels only, so they send the label),
// else "" (missing/unknown topic). No cross-language fallback.
const readingPassage = (category, params, lang, locales) => {
  const v = locales[lang]?.tasks?.[category]?.params?.topic?.values?.[params?.topic];
  return String(v?.text || v?.label || "").trim();
};

function vocalParagraphs(subtype, category, params, lang, locales, texts) {
  if (subtype !== "READING") return texts.paragraphs;
  return [...texts.paragraphs, readingPassage(category, params, lang, locales)];
}

// Custom speech (customSpeech -> VOCAL CUSTOM). params.texts is
// { <lang>: { title (plain text), instructions: [cardHtml, ...] } } (sanitized
// on save, utils/customSpeechText.js); each card is ONE
// instruction key. A card is inline HTML (<strong>/<b>/<em>/<i>/<br>) converted
// like every other instruction: <bold>/<italic>, a <br> -> "\n", entities
// decoded, other tags stripped. A card is never split into several keys (a
// <br><br> stays inside the key as "\n\n"); a card empty after conversion is dropped.
//
// Fallback (never blocks the config), title and cards resolved independently,
// each from the first language of this chain that has one:
//   the language itself -> the config's defaultLanguage -> every other texts
//   language in sorted code order (sorted rather than insertion order: the JSON
//   column does not guarantee key order).
// No title anywhere -> the translated task name (tasks.json customSpeech.name).
// No cards anywhere -> no cards. Cards fall back on their own (not only when a
// language has no text at all) because the desktop draws an empty key anyway
// (TaskContent.kt InstructionsField: key 1 is its own card, keys 2..n share a
// second card, one Text each): a title-only language therefore shows the
// fallback language's cards rather than blank ones.
// "" when nothing but markup/whitespace is left ("<bold></bold>", "<italic>\n</italic>").
const blankAsEmpty = (s) => (s.replace(/<\/?(bold|italic)>/g, "").trim() ? s : "");
const cardString = (html) => blankAsEmpty(htmlToParagraphs(html).join("\n\n"));
// A title is PLAIN text (the editor's title is a plain input): whitespace
// collapsed and trimmed, nothing stripped or decoded. "Say <name>" reaches the
// desktop verbatim; its RichTextParser only treats <bold>/<italic> as markup and
// leaves any other "<...>" as literal text. Empty = whitespace-only.
const titleString = normalizeTitle;

function resolveCustomSpeechTexts(texts, lang, defaultLanguage, locales) {
  const own = (code) => {
    const t = texts?.[code];
    if (!t || typeof t !== "object") return { title: "", cards: [] };
    const cards = (Array.isArray(t.instructions) ? t.instructions : []).filter((c) => typeof c === "string").map(cardString).filter(Boolean);
    return { title: typeof t.title === "string" ? titleString(t.title) : "", cards };
  };
  const chain = [...new Set([lang, defaultLanguage, ...Object.keys(texts ?? {}).sort()])];
  const titleFrom = chain.find((c) => own(c).title);
  const cardsFrom = chain.find((c) => own(c).cards.length);
  return {
    title: titleFrom ? own(titleFrom).title : (catText(locales, lang, CUSTOM_SPEECH, "name") || CUSTOM_SPEECH),
    cards: cardsFrom ? own(cardsFrom).cards : [],
    titleFrom: titleFrom ?? null,
    cardsFrom: cardsFrom ?? null,
  };
}

const QUESTION_TYPE = { open: "OPEN", single: "SINGLE_CHOICE", dropdown: "SINGLE_CHOICE", rating: "SINGLE_CHOICE", multiple: "MULTIPLE_CHOICE" };

// The DB stores UTC_TIMESTAMP(); a bare "YYYY-MM-DD HH:MM:SS" string is UTC.
const toDate = (v) => {
  if (v == null) return null;
  const s = typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? `${v.replace(" ", "T")}Z` : v;
  const d = s instanceof Date ? s : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};
const formatVersion = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
};

/**
 * The config version of a site: its newest updated_at across the site row and
 * every protocol row it serves, formatted YYYY-MM-DD.HHMMSS (sorts as a string).
 * Shared by buildExtConfig and the upload validation, so the two can't drift.
 */
export function deriveConfigVersion(siteUpdatedAt, protocolUpdatedAts, now = new Date()) {
  const stamps = [siteUpdatedAt, ...protocolUpdatedAts].map(toDate).filter(Boolean);
  return formatVersion(stamps.length ? new Date(Math.max(...stamps)) : now);
}

// The first desktop release that resolves a relative audioExamplePath against
// its own server base (KtorExampleAudioCache.resolveExampleUrl). Older clients
// accept only absolute http(s) URLs.
export const RELATIVE_ASSETS_MIN_APP_VERSION = "1.0.2";

/**
 * Whether the client reporting `appVersion` (the site-config ?appVersion=)
 * gets relative asset paths: a strict x.y.z at or above
 * RELATIVE_ASSETS_MIN_APP_VERSION, compared as integers. Missing or
 * unparseable means an old client: absolute URLs.
 */
export function clientResolvesRelativeAssets(appVersion) {
  const key = semverKey(appVersion);
  return key !== null && compareKeys(key, semverKey(RELATIVE_ASSETS_MIN_APP_VERSION)) >= 0;
}

// ---------------------------------------------------------------------------
// The transform
// ---------------------------------------------------------------------------

/**
 * @param site        { name, config_json: object|null, updated_at }
 * @param projects    [{ name, protocols: [assembled] }] where assembled is the
 *                    assembleProtocol() result with protocol.language_code set
 * @param tasksById   { [tasks.id]: { category, type } }
 * @param locales     loadLocales() result
 * @param assetBaseUrl public origin of the frontend build ("" disables absolute audio examples)
 * @param relativeAssets true for clients that resolve paths against their own
 *                    server base (desktop app >= 1.0.2): audioExamplePath is then
 *                    the relative "audio/illustrations/<key>.wav" and needs no
 *                    assetBaseUrl. Otherwise the absolute `${assetBaseUrl}/...` form.
 * @param now         Date used when no row carries an updated_at
 * @returns { config, skipped: [{ protocol, order, category }],
 *            fallbacks: [{ protocol, order, category, language, field, from }] }
 *            fallbacks: a custom speech title/instructions served from another
 *            language (`from`), or null when no language has one (task name / no cards)
 */
export function buildExtConfig({ site, projects, tasksById, locales, assetBaseUrl = "", relativeAssets = false, now = new Date() }) {
  const settings = settingsOf(site?.config_json);
  const skipped = [];
  const fallbacks = [];
  const strings = {};
  const put = (lang, key, value) => { (strings[lang] ??= {})[key] = value ?? ""; };

  // Languages: union of variant languages, restricted by the site setting.
  const allAssembled = projects.flatMap((p) => p.protocols);
  const union = [...new Set(allAssembled.map((a) => a.protocol.language_code).filter(Boolean))].sort();
  let languages = settings.languages.length ? union.filter((l) => settings.languages.includes(l)) : union;
  if (!languages.length) languages = union.length ? union : [settings.defaultLanguage];
  const defaultLanguage = languages.includes(settings.defaultLanguage) ? settings.defaultLanguage : languages[0];
  for (const l of languages) strings[l] ??= {};

  // configVersion = newest updated_at across the site and every protocol row.
  const configVersion = deriveConfigVersion(site?.updated_at, allAssembled.map((a) => a.protocol.updated_at), now);

  const audioUrl = (category, params) => {
    const key = AUDIO_PARAM[category] && `${category}_${params?.[AUDIO_PARAM[category]]}`;
    if (!key || !AUDIO_EXAMPLES.has(key)) return undefined;
    const rel = `audio/illustrations/${key}.wav`;
    if (relativeAssets) return rel;
    return assetBaseUrl ? `${assetBaseUrl.replace(/\/+$/, "")}/${rel}` : undefined;
  };

  const mapProtocolGroup = (variants, projectName) => {
    const byLang = Object.fromEntries(variants.map((v) => [v.protocol.language_code, v]));
    const primary = byLang[defaultLanguage] ?? byLang.en ?? variants[0];
    const gid = primary.protocol.protocol_group_id ?? primary.protocol.id;
    const name = primary.protocol.name;

    // Per-language params of the task at `order` (questionnaire texts differ
    // between variants; everything structural is synced by saveProtocol).
    const paramsFor = (lang, order) =>
      (byLang[lang] ?? primary).tasks.find((t) => t.task_order === order)?.params
      ?? primary.tasks.find((t) => t.task_order === order)?.params ?? {};

    const tasks = [];
    for (const task of primary.tasks) {
      const def = tasksById[task.task_id];
      const category = def?.category ?? `unknown(${task.task_id})`;
      const type = def?.type;
      const params = task.params || {};
      const P = `p${gid}_t${task.task_order}`;

      const isQuestionnaire = type === "questionnaire";
      const subtype = VOCAL_SUBTYPE[category]?.(params) ?? (type === "voice" ? "CUSTOM" : null);
      if (!isQuestionnaire && !subtype) {
        skipped.push({ protocol: name, order: task.task_order, category });
        continue;
      }

      const common = {
        titleKey: `${P}_title`,
        canRepeat: bool(params.canRepeat, true),
        canSkip: bool(params.canSkip, false),
        nrepetition: isQuestionnaire ? 1 : Math.max(1, num(params.repeat, 1)),
      };

      if (isQuestionnaire) {
        const questions = (Array.isArray(params.questions) ? params.questions : []).map((q, i) => {
          const qi = i + 1;
          const questionType = QUESTION_TYPE[q.type] ?? "OPEN";
          const out = { questionType, questionKey: `${P}_q${qi}`, questionTextKey: `${P}_q${qi}_text` };
          if (questionType === "OPEN") out.questionRegex = q.optional ? ".*" : ".+";
          else out.questionOptions = q.type === "rating" ? RATING_KEYS : (q.options || []).map((_, oi) => `${P}_q${qi}_o${oi + 1}`);
          const rule = emittableRule(params.questions, i);
          if (rule) {
            const src = `${P}_q${rule.sourceIndex + 1}`;
            out.showIf = { questionKey: src, optionKeys: rule.optionIndexes.map((oi) => `${src}_o${oi + 1}`) };
          }
          return out;
        });
        for (const lang of languages) {
          const lp = paramsFor(lang, task.task_order);
          put(lang, common.titleKey, (lp.title || params.title || "").trim() || taskTexts(category, lp, lang, locales).title);
          (Array.isArray(params.questions) ? params.questions : []).forEach((q, i) => {
            const lq = lp.questions?.[i] ?? q;
            put(lang, `${P}_q${i + 1}_text`, lq.text || q.text || "");
            if (q.type === "rating") RATING_KEYS.forEach((k, ri) => put(lang, k, (RATING_LABELS[lang] ?? RATING_LABELS.en)[ri]));
            else (q.options || []).forEach((opt, oi) => put(lang, `${P}_q${i + 1}_o${oi + 1}`, lq.options?.[oi] ?? opt));
          });
        }
        tasks.push({ type: "QUESTIONNAIRE", ...common, questions, length: num(params.duration, 300) });
        continue;
      }

      if (category === CUSTOM_SPEECH) {
        // saveProtocol copies params to every variant, so the primary's texts
        // normally hold every language; a variant's own entry for its language wins.
        const pool = { ...(params.texts && typeof params.texts === "object" ? params.texts : {}) };
        for (const lang of languages) {
          const own = paramsFor(lang, task.task_order).texts?.[lang];
          if (own && typeof own === "object") pool[lang] = own;
        }
        const resolved = Object.fromEntries(languages.map((lang) => [lang, resolveCustomSpeechTexts(pool, lang, defaultLanguage, locales)]));
        // Every key exists in every language: n = the most cards any language
        // shows; shorter languages get "" for the rest. No cards anywhere -> no
        // keys at all (an empty key would render as an empty card).
        const n = Math.max(0, ...Object.values(resolved).map((r) => r.cards.length));
        for (const lang of languages) {
          const r = resolved[lang];
          put(lang, common.titleKey, r.title);
          for (let i = 0; i < n; i++) put(lang, `${P}_instr${i + 1}`, r.cards[i] ?? "");
          // Logged by the caller; a task with no cards in any language is not a fallback.
          if (r.titleFrom !== lang) fallbacks.push({ protocol: name, order: task.task_order, category, language: lang, field: "title", from: r.titleFrom });
          if (r.cardsFrom && r.cardsFrom !== lang) fallbacks.push({ protocol: name, order: task.task_order, category, language: lang, field: "instructions", from: r.cardsFrom });
        }
        tasks.push({
          type: "VOCAL",
          subtype,
          ...common,
          instructionKeys: Array.from({ length: n }, (_, i) => `${P}_instr${i + 1}`),
          length: num(params.duration, 0),
          showIndicator: bool(params.showIndicator, false),
          recordVideo: bool(params.recordVideo, false),
        });
        continue;
      }

      // VOCAL: paragraph count comes from the default language so every key
      // exists in every strings.<lang>.
      const primaryTexts = taskTexts(category, params, defaultLanguage, locales);
      const primaryParagraphs = vocalParagraphs(subtype, category, params, defaultLanguage, locales, primaryTexts);
      const n = Math.max(1, primaryParagraphs.length);
      for (const lang of languages) {
        const lp = paramsFor(lang, task.task_order);
        const texts = lang === defaultLanguage ? primaryTexts : taskTexts(category, lp, lang, locales);
        const paragraphs = lang === defaultLanguage ? primaryParagraphs : vocalParagraphs(subtype, category, lp, lang, locales, texts);
        put(lang, common.titleKey, texts.title);
        for (let i = 0; i < n; i++) put(lang, `${P}_instr${i + 1}`, paragraphs[i] ?? "");
      }
      const vocal = {
        type: "VOCAL",
        subtype,
        ...common,
        instructionKeys: Array.from({ length: n }, (_, i) => `${P}_instr${i + 1}`),
        length: num(params.duration, num(params.minDuration, 0) || num(params.maxDuration, 0)),
        showIndicator: bool(params.showIndicator, SHOW_INDICATOR_DEFAULT[category] ?? false),
        recordVideo: bool(params.recordVideo, false),
      };
      const audio = audioUrl(category, params);
      if (audio) vocal.audioExamplePath = audio;
      tasks.push(vocal);
    }

    // patientFields (row 6/7): objects, or legacy string ids mapped onto the catalogue.
    const fields = (Array.isArray(primary.protocol.required_identifiers) ? primary.protocol.required_identifiers : [])
      .map((f) => (typeof f === "string"
        ? (LEGACY_ID_MAP[f] ? { name: LEGACY_ID_MAP[f], catalogue: true, ...CATALOGUE[LEGACY_ID_MAP[f]] } : null)
        : f))
      .filter((f) => f && typeof f === "object" && f.name);
    const patientFields = fields.map((f) => {
      const base = f.catalogue ? CATALOGUE[f.name] ?? {} : {};
      const labelKey = `p${gid}_f_${f.name}_label`;
      const helpKey = `p${gid}_f_${f.name}_help`;
      for (const lang of languages) {
        const cat = f.catalogue
          ? (locales[lang]?.common?.identifiers?.catalogue?.[f.name] ?? locales.en?.common?.identifiers?.catalogue?.[f.name])
          : null;
        put(lang, labelKey, cat?.label ?? f.label ?? f.name);
        put(lang, helpKey, cat?.help ?? f.help ?? "");
      }
      // Numbered like questionnaire options; one label text for every language.
      const typed = typedPatientField(f, (i, label) => {
        const key = `p${gid}_f_${f.name}_o${i + 1}`;
        for (const lang of languages) put(lang, key, label);
        return key;
      });
      return {
        name: f.name,
        labelKey,
        helpKey,
        placeholder: f.placeholder ?? base.placeholder ?? "",
        regex: f.regex ?? base.regex ?? "",
        required: bool(f.required, base.required ?? false),
        ...typed,
      };
    });

    // Description is per variant (language); fall back to the primary's text for languages without one.
    const descriptionKey = `p${gid}_description`;
    const descriptionOf = (a) => {
      const d = a.protocol.description?.trim();
      return d && !isLegacyDescription(d) ? d : ""; // F-069 placeholder is never sent
    };
    const hasDescription = variants.some((v) => descriptionOf(v));
    if (hasDescription) {
      for (const lang of languages) put(lang, descriptionKey, descriptionOf(byLang[lang] ?? primary) || descriptionOf(primary));
    }

    const out = { name, version: num(primary.protocol.version, 1), project: projectName };
    if (hasDescription) out.descriptionKey = descriptionKey;
    if (primary.protocol.instructions_pdf_url) out.protocolInstructionsPdfUrl = primary.protocol.instructions_pdf_url;
    out.recordingsFileName = primary.protocol.recordings_file_name || DEFAULT_RECORDINGS_FILE_NAME;
    out.patientFields = patientFields;
    out.tasks = tasks;
    return out;
  };

  // Flat protocols[]; a protocol linked to several of the site's projects is
  // listed once per project, each entry naming its parent in `project`.
  const outProtocols = projects.flatMap((project) => {
    const groups = new Map();
    const seen = new Set();
    for (const a of project.protocols) {
      if (!a?.protocol || seen.has(a.protocol.id)) continue;
      seen.add(a.protocol.id);
      const gid = a.protocol.protocol_group_id ?? a.protocol.id;
      if (!groups.has(gid)) groups.set(gid, []);
      groups.get(gid).push(a);
    }
    return [...groups.values()].map((variants) => mapProtocolGroup(variants, project.name));
  });

  const config = {
    schemaVersion: SCHEMA_VERSION,
    configVersion,
    siteName: site?.name ?? "",
    defaultLanguage,
    languages,
    defaultMicName: settings.defaultMicName,
    ...(settings.defaultMicGain !== undefined && { defaultMicGain: settings.defaultMicGain }),
    enableEditor: settings.enableEditor,
    indicatorType: settings.indicatorType,
    useCalibration: settings.useCalibration,
    protocols: outProtocols,
    strings,
  };
  return { config, skipped, fallbacks };
}