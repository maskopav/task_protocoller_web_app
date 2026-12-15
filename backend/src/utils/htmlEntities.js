// src/utils/htmlEntities.js
//
// One-pass HTML entity decoding shared by the customSpeech save-time sanitizer
// (customSpeechText.js) and the desktop-config emitter (extConfig.js).
// Numeric (&#60; &#x3C;) and the common HTML5 named entities (Latin-1, Czech/
// Central-European letters, typographic punctuation, arrows, math) decode to
// characters; an unknown named entity is left as written. One pass means
// "&amp;lt;" decodes to the literal text "&lt;", never to "<".

const LATIN1 = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
  "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
  "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
).split(" ");

export const NAMED_ENTITIES = {
  ...Object.fromEntries(LATIN1.map((name, i) => [name, String.fromCodePoint(160 + i)])),
  quot: '"', amp: "&", apos: "'", lt: "<", gt: ">",
  Ccaron: "Č", ccaron: "č", Dcaron: "Ď", dcaron: "ď", Ecaron: "Ě", ecaron: "ě", Ncaron: "Ň", ncaron: "ň",
  Rcaron: "Ř", rcaron: "ř", Scaron: "Š", scaron: "š", Tcaron: "Ť", tcaron: "ť", Zcaron: "Ž", zcaron: "ž",
  Uring: "Ů", uring: "ů", Lstrok: "Ł", lstrok: "ł", OElig: "Œ", oelig: "œ", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ", tilde: "˜",
  ensp: " ", emsp: " ", thinsp: " ", zwnj: "‌", zwj: "‍", lrm: "‎", rlm: "‏",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  dagger: "†", Dagger: "‡", bull: "•", hellip: "…", permil: "‰", prime: "′", Prime: "″", lsaquo: "‹", rsaquo: "›",
  euro: "€", trade: "™", larr: "←", uarr: "↑", rarr: "→", darr: "↓", harr: "↔",
  minus: "−", infin: "∞", asymp: "≈", ne: "≠", le: "≤", ge: "≥", check: "✓", cross: "✗",
};

const ENTITY = /&(#[0-9]{1,8}|#[xX][0-9a-fA-F]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/g;

const fromCode = (n) =>
  n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? "�" : String.fromCodePoint(n);

/**
 * Decodes every known entity in one pass. `overrides` replaces the decoded
 * value of a character (keyed by the decoded character), e.g. { " ": " " }.
 */
export function decodeHtmlEntities(s, overrides = {}) {
  return String(s ?? "").replace(ENTITY, (whole, body) => {
    let ch;
    if (body[0] === "#") ch = fromCode(body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10));
    else ch = Object.hasOwn(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : null;
    if (ch === null) return whole;
    return Object.hasOwn(overrides, ch) ? overrides[ch] : ch;
  });
}

/** Text -> HTML text: only & < > are escaped. */
export const escapeHtmlText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
