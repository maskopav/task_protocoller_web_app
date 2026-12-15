// src/mcp/customSpeech.js
//
// The custom speech task (category customSpeech) for MCP: its help text, the
// normalization of what an assistant sends, and the per-language view used by
// the save_protocol preview. Contract: frontend/src/config/tasksBase.ts
// (customSpeech params) and frontend/src/utils/customSpeech.js (card HTML);
// emission and fallback: backend/src/utils/extConfig.js (resolveCustomSpeechTexts);
// limits: backend/src/utils/fieldValidation.js (customSpeechTextsError).
// Card HTML is sanitized by the shared save path, not here.
import { CUSTOM_SPEECH_LIMITS as L } from "../utils/fieldValidation.js";
import { htmlToParagraphs } from "../utils/extConfig.js";
import { normalizeTitle } from "../utils/customSpeechText.js";

export const CUSTOM_SPEECH = "customSpeech";

// tasksBase.ts customSpeech params defaults. extConfig reads a missing duration as 0.
export const CUSTOM_SPEECH_DEFAULTS = {
  duration: 30, repeat: 1, recordVideo: false, canRepeat: true, canSkip: false, showIndicator: false,
};

export const CUSTOM_SPEECH_HELP =
  "Speech task whose texts you write. params: { texts: { <lang code>: { title, instructions: [card, ...] } }, " +
  "duration (seconds, default 30), repeat (default 1), canRepeat (true), canSkip (false), showIndicator (false), recordVideo (false) }. " +
  "title is plain text (one line, not parsed as HTML). Each instructions entry is one card of inline HTML: only <strong>, <em> and <br> " +
  "are kept, other markup and all attributes are stripped on save. Leave out languages you have no text for. " +
  "On the computer card 1 is its own card and cards 2..n are paragraphs of one second card; from the second run on, card 1 is " +
  "replaced by \"Please perform the same task again.\" and the rest are hidden. {length} in a text is replaced by the duration. " +
  "Every language is optional; title and cards fall back independently: the language itself, then the clinic's default language " +
  "(en unless the clinic sets another), then the other languages in code order; no title anywhere = the task name. " +
  `Limits: ${L.languages} languages, title ${L.title} characters, ${L.cards} cards of ${L.card} characters.`;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * params of a customSpeech task with the tasksBase defaults for missing keys
 * (extConfig reads a missing duration as 0). texts is left as sent: the shared
 * save path (prepareProtocolSave) validates it and reduces card HTML to
 * <strong>/<em>/<br>, for the web app and MCP alike.
 */
export function normalizeCustomSpeechParams(params) {
  const p = isObj(params) ? params : {};
  return { ...CUSTOM_SPEECH_DEFAULTS, texts: {}, ...p };
}

// --- per-language view for previews ------------------------------------------------

// A card as the computer shows it, with **bold** and *italic*; "" when nothing but
// markup is left. Text only: the stored (sanitized) HTML is never rendered.
const readable = (html) => {
  const s = htmlToParagraphs(html).join("\n\n");
  if (!s.replace(/<\/?(bold|italic)>/g, "").trim()) return "";
  return s.replace(/<\/?bold>/g, "**").replace(/<\/?italic>/g, "*");
};
// Titles are plain text (shared with the save path and extConfig).
const plainTitle = normalizeTitle;

/**
 * What the computer shows per language: a copy of extConfig resolveCustomSpeechTexts
 * (not exported; keep in step: plain-text titles, empty only when whitespace),
 * title and cards each from the first language of
 * [lang, defaultLanguage, ...texts languages sorted] that has one.
 * titleFrom/cardsFrom name the language used (null: none has one).
 */
export function resolveCustomSpeech(texts, languages, defaultLanguage = "en") {
  const own = (code) => {
    const t = isObj(texts) ? texts[code] : null;
    if (!isObj(t)) return { title: "", cards: [] };
    return {
      title: typeof t.title === "string" ? plainTitle(t.title) : "",
      cards: (Array.isArray(t.instructions) ? t.instructions : []).filter((c) => typeof c === "string").map(readable).filter(Boolean),
    };
  };
  const out = {};
  for (const lang of languages) {
    const chain = [...new Set([lang, defaultLanguage, ...Object.keys(isObj(texts) ? texts : {}).sort()])];
    const titleFrom = chain.find((c) => own(c).title) ?? null;
    const cardsFrom = chain.find((c) => own(c).cards.length) ?? null;
    out[lang] = {
      title: titleFrom ? own(titleFrom).title : null,
      titleFrom,
      cards: cardsFrom ? own(cardsFrom).cards : [],
      cardsFrom,
    };
  }
  return out;
}

/** Which language/field of two texts objects differ: [{ language, field: "title" | "instructions[i]" }]. */
export function customSpeechTextChanges(before, after) {
  const a = isObj(before) ? before : {};
  const b = isObj(after) ? after : {};
  const changes = [];
  for (const lang of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = isObj(a[lang]) ? a[lang] : {};
    const y = isObj(b[lang]) ? b[lang] : {};
    if ((x.title ?? "") !== (y.title ?? "")) changes.push({ language: lang, field: "title" });
    const xi = Array.isArray(x.instructions) ? x.instructions : [];
    const yi = Array.isArray(y.instructions) ? y.instructions : [];
    for (let i = 0; i < Math.max(xi.length, yi.length); i++) {
      if (xi[i] !== yi[i]) changes.push({ language: lang, field: `instructions[${i}]` });
    }
  }
  return changes;
}
