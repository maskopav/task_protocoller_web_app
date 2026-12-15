// src/utils/customSpeechText.js
//
// Save-time normalization of a customSpeech task's params.texts
// ({ <lang>: { title, instructions: [cardHtml, ...] } }). Stored card HTML is
// later put into the editor's DOM, so it is reduced to an allowlist here, on
// the server, whatever the client sent (REST, MCP):
//   - only <strong>, <em> and <br>, never with attributes (<b> -> strong, <i> -> em;
//     bold/italic from an inline font-weight/font-style is kept, as in the editor);
//   - every other tag is unwrapped (its text kept); script/style/iframe/object/svg/
//     math/template/noscript/... are dropped with their content; comments dropped;
//   - block boundaries (p/div/li/h*/...) become <br>; whitespace collapses;
//     leading/trailing breaks are trimmed;
//   - text is canonical HTML text: entities decoded, then only & < > escaped
//     (an author's "<" stays "&lt;", "&eacute;" becomes "é", a bare "&" becomes "&amp;").
// Mirrors frontend/src/utils/customSpeech.js normalizeCardHtml (DOM-based there;
// a small tokenizer here, no dependency).
// Titles are plain text: trimmed, whitespace (incl. newlines) collapsed, nothing stripped or decoded.

import { decodeHtmlEntities, escapeHtmlText } from "./htmlEntities.js";

const BLOCK_TAGS = new Set([
  "p", "div", "li", "ul", "ol", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
  "pre", "table", "tbody", "thead", "tfoot", "tr", "section", "article", "header", "footer", "aside", "nav",
  "figure", "figcaption", "address", "hr",
]);
// Dropped together with everything inside them.
const DROP_TAGS = [
  "script", "style", "template", "head", "title", "noscript", "iframe", "object", "embed",
  "svg", "math", "canvas", "video", "audio", "select", "textarea", "button", "noembed", "noframes", "xmp", "plaintext",
];
// Never have content or a closing tag.
const VOID_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "wbr", "area", "col", "embed", "source", "track", "param", "base"]);

const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*`;
const TOKEN = new RegExp(`<(/?)([A-Za-z][A-Za-z0-9:-]*)(${ATTRS})>|<[!?/]${ATTRS}>|[^<]+|<`, "g");

// Removes comments and drop-with-content elements (repeated until stable, so
// nesting such as <svg><svg></svg>x</svg> cannot smuggle a tag back together).
function stripDropped(html) {
  let s = html;
  for (let prev = null; prev !== s;) {
    prev = s;
    s = s.replace(/<!--[\s\S]*?(-->|$)/g, "");
    for (const tag of DROP_TAGS) {
      s = s.replace(new RegExp(`<${tag}\\b${ATTRS}>[\\s\\S]*?(<\\/${tag}\\s*>|$)`, "gi"), "");
    }
  }
  return s;
}

const styleOf = (attrs) => /\bstyle\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)?.slice(2).find((v) => v !== undefined) ?? "";
function styleWeight(style) {
  const m = /font-weight\s*:\s*([a-z0-9]+)/i.exec(style);
  if (!m) return null;
  const w = m[1].toLowerCase();
  if (w === "bold" || w === "bolder") return true;
  return /^\d+$/.test(w) ? Number(w) >= 600 : false;
}
function styleItalic(style) {
  const m = /font-style\s*:\s*([a-z]+)/i.exec(style);
  return m ? ["italic", "oblique"].includes(m[1].toLowerCase()) : null;
}

// Text as it appears in the source, made safe as HTML text: entities are kept,
// a bare "&" is escaped, "<"/">" are escaped. Non-breaking spaces count as whitespace.
// Text made canonical HTML text, as the editor's DOMParser normalizer produces:
// every entity (named or numeric) decoded to its character, whitespace (incl.
// nbsp) collapsed, then only & < > escaped. An unknown named entity stays
// literal text ("&foo;" -> "&amp;foo;").
const safeText = (raw) => escapeHtmlText(decodeHtmlEntities(raw).replace(/[\s\u00a0]+/g, " "));

/** One card's HTML reduced to <strong>/<em>/<br> and escaped text; "" for a card without text. */
export function sanitizeCardHtml(html) {
  if (typeof html !== "string" || !html) return "";
  const src = stripDropped(html);
  const tokens = [];
  const stack = []; // { tag, b, i }
  let pendingBreak = false;
  const cur = () => stack[stack.length - 1] ?? { b: false, i: false };
  const lastIsBreak = () => tokens.length === 0 || tokens[tokens.length - 1].br;
  const flushBreak = () => {
    if (pendingBreak && !lastIsBreak()) tokens.push({ br: true });
    pendingBreak = false;
  };

  for (const m of src.matchAll(TOKEN)) {
    const [whole, closing, rawTag, attrs] = m;
    if (rawTag === undefined) {
      if (/^<[!?/]/.test(whole) && whole.length > 1 && whole.endsWith(">")) continue; // doctype, PI, bogus close
      let text = safeText(whole);
      flushBreak();
      const prev = tokens[tokens.length - 1];
      if (text.startsWith(" ") && (!prev || prev.br || prev.text.endsWith(" "))) text = text.slice(1); // one space across tags
      if (!text) continue;
      tokens.push({ text, b: cur().b, i: cur().i });
      continue;
    }
    const tag = rawTag.toLowerCase();
    const block = BLOCK_TAGS.has(tag);
    if (closing) {
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at !== -1) stack.length = at;
      if (block) pendingBreak = true;
      continue;
    }
    if (tag === "br") {
      flushBreak();
      tokens.push({ br: true });
      continue;
    }
    if (block) {
      pendingBreak = true;
      flushBreak();
    }
    if (VOID_TAGS.has(tag) || /\/\s*$/.test(attrs)) {
      if (block) pendingBreak = true;
      continue;
    }
    let { b, i } = cur();
    if (tag === "b" || tag === "strong") b = true;
    if (tag === "i" || tag === "em") i = true;
    const style = styleOf(attrs);
    const sw = styleWeight(style);
    if (sw !== null) b = sw;
    const si = styleItalic(style);
    if (si !== null) i = si;
    stack.push({ tag, b, i, block });
  }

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
    curB = curI = false;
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
    out += tok.text;
  }
  close();
  return out;
}

/** A plain-text title: trimmed, runs of whitespace (newlines included) collapsed to one space. */
export const normalizeTitle = (title) => String(title).replace(/\s+/g, " ").trim();

/**
 * params.texts with every card sanitized and every title normalized (a new
 * object; shape assumed valid, see fieldValidation.customSpeechTextsError).
 * Empty cards are kept as "" so card positions do not shift under the editor.
 */
export function sanitizeCustomSpeechTexts(texts) {
  if (!texts || typeof texts !== "object") return texts;
  return Object.fromEntries(Object.entries(texts).map(([lang, t]) => {
    if (!t || typeof t !== "object") return [lang, t];
    const out = { ...t };
    if (typeof t.title === "string") out.title = normalizeTitle(t.title);
    if (Array.isArray(t.instructions)) out.instructions = t.instructions.map(sanitizeCardHtml);
    return [lang, out];
  }));
}
