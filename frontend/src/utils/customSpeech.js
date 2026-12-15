// src/utils/customSpeech.js — helpers for the author-written "customSpeech" voice task.
// Params: texts = { <lang>: { title, instructions: [cardHtml, ...] } }. Card HTML keeps only
// <strong>, <em> and <br> (the desktop app renders inline bold/italic and nothing else).

export const CUSTOM_SPEECH = "customSpeech";

/**
 * The language the desktop app falls back to first is the SITE's defaultLanguage, which the
 * editor and the browser flow cannot know. It is normally "en" (the MCP preview assumes the same),
 * so previews and warnings use "en" and word the fallback as "usually".
 */
export const ASSUMED_DEFAULT_LANGUAGE = "en";

/**
 * The desktop app replaces "{length}" in instruction text with the task's target duration
 * (NewShare TaskContent.kt). Applied to normalized card HTML; the duration is a number, so the
 * result stays safe HTML.
 */
export function substituteLength(cardHtml, duration) {
  const n = Number(duration);
  return String(cardHtml).replace(/\{length\}/g, Number.isFinite(n) ? String(n) : "{length}");
}

const BLOCK_TAGS = new Set([
  "P", "DIV", "LI", "UL", "OL", "DL", "DT", "DD", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE",
  "PRE", "TABLE", "TBODY", "THEAD", "TFOOT", "TR", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "NAV",
  "FIGURE", "FIGCAPTION", "ADDRESS", "HR",
]);
// Never carry their text content over (code, metadata, embedded documents).
const DROP_TAGS = new Set([
  "SCRIPT", "STYLE", "TEMPLATE", "HEAD", "TITLE", "META", "LINK", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED",
  "SVG", "MATH", "CANVAS", "VIDEO", "AUDIO", "SELECT", "TEXTAREA", "BUTTON", "INPUT",
]);

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function styleWeight(el) {
  const w = el.style?.fontWeight;
  if (!w) return null;
  if (w === "bold" || w === "bolder") return true;
  const n = Number(w);
  if (!Number.isNaN(n)) return n >= 600;
  return false; // "normal", "lighter"
}

function styleItalic(el) {
  const s = el.style?.fontStyle;
  if (!s) return null;
  return s === "italic" || s === "oblique";
}

/**
 * Normalizes one card's HTML to text with only <strong>, <em> and <br>: other tags are unwrapped,
 * attributes dropped, block boundaries become line breaks, whitespace collapses, leading and
 * trailing breaks/space are trimmed. Bold/italic from <b>/<i> or inline styles (paste from Word or
 * Google Docs) is kept. Returns "" for a card without text.
 * Canonical text form (same as the backend's sanitizeCardHtml): every entity is decoded to its
 * character, non-breaking spaces count as whitespace (collapsed to one space), and only &, < and >
 * are re-escaped. So a card of only "&nbsp;" or "&#32;" is empty.
 */
export function normalizeCardHtml(html) {
  if (!html || typeof html !== "string") return "";
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}</body>`, "text/html");
  const tokens = [];
  let pendingBreak = false;
  const lastIsBreak = () => tokens.length === 0 || tokens[tokens.length - 1].br;
  const flushBreak = () => {
    if (pendingBreak && !lastIsBreak()) tokens.push({ br: true });
    pendingBreak = false;
  };

  function walk(node, bold, italic) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.nodeValue.replace(/[\s\u00a0]+/g, " ");
        if (!text) continue;
        flushBreak();
        tokens.push({ text, b: bold, i: italic });
      } else if (child.nodeType === 1) {
        const tag = child.tagName.toUpperCase();
        if (DROP_TAGS.has(tag)) continue;
        if (tag === "BR") {
          flushBreak();
          tokens.push({ br: true });
          continue;
        }
        let b = bold;
        let i = italic;
        if (tag === "B" || tag === "STRONG") b = true;
        if (tag === "I" || tag === "EM") i = true;
        const sw = styleWeight(child);
        if (sw !== null) b = sw;
        const si = styleItalic(child);
        if (si !== null) i = si;
        const block = BLOCK_TAGS.has(tag);
        if (block) {
          pendingBreak = true;
          flushBreak();
        }
        walk(child, b, i);
        if (block) pendingBreak = true;
      }
    }
  }
  walk(doc.body, false, false);

  // Trim breaks and whitespace at both ends.
  while (tokens.length && (tokens[0].br || !tokens[0].text.trim())) tokens.shift();
  while (tokens.length && (tokens[tokens.length - 1].br || !tokens[tokens.length - 1].text.trim())) tokens.pop();
  if (!tokens.length) return "";
  tokens[0] = { ...tokens[0], text: tokens[0].text.replace(/^ +/, "") };
  const last = tokens.length - 1;
  tokens[last] = { ...tokens[last], text: tokens[last].text.replace(/ +$/, "") };

  let out = "";
  let curB = false;
  let curI = false;
  const close = () => {
    if (curI) out += "</em>";
    if (curB) out += "</strong>";
    curB = false;
    curI = false;
  };
  for (const tok of tokens) {
    if (tok.br) {
      close();
      out += "<br>";
      continue;
    }
    if (tok.b !== curB || tok.i !== curI) {
      close();
      if (tok.b) out += "<strong>";
      if (tok.i) out += "<em>";
      curB = tok.b;
      curI = tok.i;
    }
    out += escapeHtml(tok.text);
  }
  close();
  return out;
}

/** Limits the backend enforces (backend/src/utils/fieldValidation.js CUSTOM_SPEECH_LIMITS). */
export const CUSTOM_SPEECH_LIMITS = { languages: 20, title: 500, cards: 20, card: 5000 };

/** A title is one plain-text line: whitespace collapsed, trimmed. Never HTML. */
export function normalizeTitle(title) {
  return String(title ?? "").replace(/[\s\u00a0]+/g, " ").trim();
}

/**
 * True when a card has no text: nothing is left after stripping <strong>/<em>/<br> and whitespace
 * (the backend's "blank" rule). normalizeCardHtml returns "" exactly then.
 */
export function isCardEmpty(html) {
  return normalizeCardHtml(html) === "";
}

/** Plain text (escaped) with newlines as <br>, for a plain-text paste. */
export function plainTextToCardHtml(text) {
  return escapeHtml(String(text || "")).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");
}

const entryTitle = (entry) => (entry && typeof entry === "object" && typeof entry.title === "string" ? normalizeTitle(entry.title) : "");
const entryCards = (entry) => (entry && typeof entry === "object" && Array.isArray(entry.instructions)
  ? entry.instructions.filter((c) => typeof c === "string").map(normalizeCardHtml).filter(Boolean)
  : []);

/** True when the language entry has a title or at least one card with text. */
function hasCustomSpeechText(entry) {
  return !!entryTitle(entry) || entryCards(entry).length > 0;
}

/** Language codes of `texts` that hold any text, sorted. */
export function filledLanguages(texts) {
  if (!texts || typeof texts !== "object") return [];
  return Object.keys(texts).sort().filter((code) => hasCustomSpeechText(texts[code]));
}

/**
 * What the desktop app shows for `lang` (mirrors backend extConfig resolveCustomSpeechTexts): the
 * title and the cards are resolved independently, each from the first language of
 * lang -> defaultLanguage -> the other texts languages in sorted code order that has one.
 * Returns { title, titleFrom, cards, cardsFrom }; title "" / cards [] and *From null when none.
 */
export function resolveCustomSpeech(texts, lang, defaultLanguage) {
  const pool = texts && typeof texts === "object" ? texts : {};
  const chain = [...new Set([lang, defaultLanguage, ...Object.keys(pool).sort()].filter(Boolean))];
  const titleFrom = chain.find((c) => entryTitle(pool[c])) ?? null;
  const cardsFrom = chain.find((c) => entryCards(pool[c]).length) ?? null;
  return {
    title: titleFrom ? entryTitle(pool[titleFrom]) : "",
    titleFrom,
    cards: cardsFrom ? entryCards(pool[cardsFrom]) : [],
    cardsFrom,
  };
}

/** The author's title for a language (with the desktop's fallback), or "". Plain text. */
export function customSpeechTitle(texts, lang, defaultLanguage) {
  return resolveCustomSpeech(texts, lang, defaultLanguage).title;
}
