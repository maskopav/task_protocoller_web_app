// src/utils/customSpeechRender.js — renders author-written customSpeech card HTML as React elements.
// No innerHTML, no i18next (<Trans>, interpolation, $t() nesting) and no {{slot}} handling: the
// author's text is shown literally, with only <strong>, <em> and <br> turned into elements.
import { createElement, Fragment } from "react";
import { normalizeCardHtml, substituteLength } from "./customSpeech.js";

const TAGS = { STRONG: "strong", EM: "em" };

function toNodes(parent, keyPrefix) {
  const out = [];
  parent.childNodes.forEach((n, i) => {
    const key = `${keyPrefix}${i}`;
    if (n.nodeType === 3) out.push(n.nodeValue);
    else if (n.nodeType === 1 && n.tagName === "BR") out.push(createElement("br", { key }));
    else if (n.nodeType === 1 && TAGS[n.tagName]) out.push(createElement(TAGS[n.tagName], { key }, ...toNodes(n, `${key}.`)));
    else if (n.nodeType === 1) out.push(...toNodes(n, `${key}.`));
  });
  return out;
}

/**
 * One card's content as React nodes (the HTML is normalized first, then parsed inertly). With a
 * `duration`, "{length}" is replaced by it, as the desktop app does.
 */
export function cardContent(html, duration) {
  const normalized = normalizeCardHtml(html);
  const clean = duration === undefined || duration === null ? normalized : substituteLength(normalized, duration);
  if (!clean) return null;
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${clean}</body>`, "text/html");
  return createElement(Fragment, null, ...toNodes(doc.body, "n"));
}

/**
 * Instructions for the in-browser flow, laid out like the desktop: card 1 on its own, cards 2..n
 * as paragraphs of a second block. On a repetition only `repeatNotice` (plain text) is shown,
 * as the desktop replaces card 1 with it and hides the rest.
 */
export function customSpeechInstructions(cards, repeatNotice, duration) {
  if (repeatNotice) {
    return createElement("div", { className: "custom-speech-instructions" }, createElement("p", null, repeatNotice));
  }
  if (!cards.length) return null;
  const [first, ...rest] = cards;
  return createElement(
    "div",
    { className: "custom-speech-instructions" },
    createElement("p", { className: "custom-speech-card" }, cardContent(first, duration)),
    rest.length > 0 && createElement(
      "div",
      { className: "custom-speech-card custom-speech-rest" },
      ...rest.map((c, i) => createElement("p", { key: i }, cardContent(c, duration))),
    ),
  );
}
