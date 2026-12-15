// src/components/ProtocolEditor/CustomSpeechModal.jsx — the dialog of the author-written speech task
// (category customSpeech): per protocol language a plain-text title and instruction cards
// (bold/italic only), then the standard voice settings. Mounted only while open, so its state
// starts from initialData.
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Modal from "./Modal";
import { Button, IconButton } from "../ui";
import { getAllParams, getDefaultParams, translateTaskName } from "../../utils/translations";
import {
  ASSUMED_DEFAULT_LANGUAGE,
  CUSTOM_SPEECH,
  CUSTOM_SPEECH_LIMITS as LIMITS,
  isCardEmpty,
  normalizeCardHtml,
  normalizeTitle,
  plainTextToCardHtml,
  resolveCustomSpeech,
} from "../../utils/customSpeech";
import { cardContent } from "../../utils/customSpeechRender";
import "./CustomSpeechModal.css";

const SETTINGS = ["duration", "repeat", "canRepeat", "canSkip", "showIndicator", "recordVideo"];
// Show the character counter from this length of a card's normalized HTML.
const COUNTER_FROM = Math.round(LIMITS.card * 0.9);

let nextCardId = 1;
// Stored card HTML is normalized before it reaches the state (and so any innerHTML).
const newCard = (html = "") => ({ id: nextCardId++, html: normalizeCardHtml(html) });

/** Inserts already-sanitized HTML at the caret inside `root` (or at its end when the caret is elsewhere). */
function insertAtCaret(root, html) {
  const sel = window.getSelection?.();
  let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (!range || !root.contains(range.commonAncestorContainer)) {
    range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
  }
  range.deleteContents();
  const frag = range.createContextualFragment(html);
  const lastNode = frag.lastChild;
  range.insertNode(frag);
  if (lastNode && sel) {
    const after = document.createRange();
    after.setStartAfter(lastNode);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }
}

function commandState(cmd) {
  try {
    return typeof document.queryCommandState === "function" ? !!document.queryCommandState(cmd) : false;
  } catch {
    return false;
  }
}

/** One card: a contentEditable with Bold/Italic. Holds raw editor HTML; normalized on save. */
function CardEditor({ value, onChange, label, placeholder, boldLabel, italicLabel, testId }) {
  const ref = useRef(null);
  const lastHtml = useRef(null);
  const [pressed, setPressed] = useState({ bold: false, italic: false });

  // Write the value into the DOM only when it did not come from this editor (initial load), so
  // typing never resets the caret. Normalized again here: nothing unsanitized reaches innerHTML.
  useLayoutEffect(() => {
    if (ref.current && value !== lastHtml.current) {
      ref.current.innerHTML = normalizeCardHtml(value);
      lastHtml.current = value;
    }
  }, [value]);

  // aria-pressed of B/I follows the formatting at the caret.
  useEffect(() => {
    const onSel = () => {
      const node = window.getSelection?.()?.anchorNode;
      if (!node || !ref.current?.contains(node)) return;
      setPressed({ bold: commandState("bold"), italic: commandState("italic") });
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, []);

  const emit = () => {
    const html = ref.current.innerHTML;
    lastHtml.current = html;
    onChange(html);
  };

  const format = (cmd) => {
    // Focusing an unfocused editor would move the caret; the toolbar keeps focus (mousedown).
    if (document.activeElement !== ref.current) ref.current.focus();
    document.execCommand?.(cmd, false);
    setPressed({ bold: commandState("bold"), italic: commandState("italic") });
    emit();
  };

  const onKeyDown = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "b" || k === "i") {
      e.preventDefault();
      format(k === "b" ? "bold" : "italic");
    } else if (k === "u") {
      e.preventDefault(); // no underline on the desktop
    }
  };

  const onPaste = (e) => {
    e.preventDefault();
    const data = e.clipboardData;
    const html = data?.getData("text/html");
    const clean = html ? normalizeCardHtml(html) : plainTextToCardHtml(data?.getData("text/plain"));
    if (clean) insertAtCaret(ref.current, clean);
    emit();
  };

  // Keep the caret and selection in the editor when a toolbar button is pressed.
  const keepSelection = (e) => e.preventDefault();

  return (
    <div className="csm-card-editor">
      <div className="csm-format" role="toolbar" aria-label={label}>
        <button type="button" className="csm-format-btn" title={boldLabel} aria-label={boldLabel} aria-pressed={pressed.bold}
          onMouseDown={keepSelection} onClick={() => format("bold")} data-testid={`${testId}-bold`}>
          <strong>B</strong>
        </button>
        <button type="button" className="csm-format-btn" title={italicLabel} aria-label={italicLabel} aria-pressed={pressed.italic}
          onMouseDown={keepSelection} onClick={() => format("italic")} data-testid={`${testId}-italic`}>
          <em>I</em>
        </button>
      </div>
      <div
        ref={ref}
        className={`csm-card-input${isCardEmpty(value) ? " csm-empty" : ""}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={emit}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onDrop={(e) => e.preventDefault()}
        data-testid={testId}
      />
    </div>
  );
}

function initialTexts(texts, codes) {
  const out = {};
  for (const code of codes) {
    const entry = texts?.[code] && typeof texts[code] === "object" ? texts[code] : {};
    const stored = (Array.isArray(entry.instructions) ? entry.instructions : []).filter((h) => typeof h === "string");
    const cards = stored.slice(0, LIMITS.cards).map((h) => newCard(h));
    out[code] = {
      title: typeof entry.title === "string" ? normalizeTitle(entry.title).slice(0, LIMITS.title) : "",
      cards: cards.length ? cards : [newCard()],
    };
  }
  return out;
}

/** The language's texts as they would be saved: { title, instructions } (normalized, empty cards dropped). */
const savedForm = (lt) => ({
  title: normalizeTitle(lt.title),
  instructions: lt.cards.map((c) => normalizeCardHtml(c.html)).filter(Boolean),
});

const positiveNumber = (v) => {
  const n = Number(v);
  return v !== "" && v !== null && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {boolean} props.creating a new task (title "Add task") or an edit
 * @param {object} props.initialData the task as in the editor (flat params)
 * @param {string[]} props.languages the protocol's language codes (tabs, in order)
 * @param {string} [props.currentLanguage] the tab to start on
 * @param {string} [props.defaultLanguage] the first fallback language assumed for the desktop app
 * @param {() => void} props.onClose
 * @param {(task: object) => void} props.onSave
 */
export default function CustomSpeechModal({
  open, creating, initialData, languages = [], currentLanguage, defaultLanguage, onClose, onSave,
}) {
  const { t } = useTranslation(["admin", "tasks"]);
  const ids = useId();

  const protocolCodes = languages.length ? [...new Set(languages)] : [currentLanguage || "en"];
  // Texts in languages the protocol no longer has are kept (and shown last, marked).
  const [orphanCodes] = useState(() => Object.keys(initialData?.texts || {}).filter((c) => !protocolCodes.includes(c)));
  const allCodes = [...protocolCodes, ...orphanCodes];
  const fallbackLanguage = defaultLanguage || ASSUMED_DEFAULT_LANGUAGE;

  const [texts, setTexts] = useState(() => initialTexts(initialData?.texts, allCodes));
  const [active, setActive] = useState(() => (protocolCodes.includes(currentLanguage) ? currentLanguage : protocolCodes[0]));
  const [settings, setSettings] = useState(() => {
    const defaults = getDefaultParams(CUSTOM_SPEECH);
    return Object.fromEntries(SETTINGS.map((k) => [k, initialData?.[k] ?? defaults[k]]));
  });
  const [saveTried, setSaveTried] = useState(false);

  if (!open) return null;

  const params = getAllParams(CUSTOM_SPEECH);
  const defaults = getDefaultParams(CUSTOM_SPEECH);
  const name = translateTaskName(CUSTOM_SPEECH);
  const tc = (k, opts) => t(`protocolEditor.customSpeech.${k}`, opts);
  const upper = (c) => String(c || "").toUpperCase();

  // What would be saved, and what the desktop app would show per language.
  const saved = Object.fromEntries(allCodes.map((c) => [c, savedForm(texts[c])]));
  const filled = Object.fromEntries(Object.entries(saved).filter(([, v]) => v.title || v.instructions.length));
  const anyText = Object.keys(filled).length > 0;
  const tooLong = allCodes.flatMap((code) => texts[code].cards.map((c, i) => ({ code, n: i + 1, len: normalizeCardHtml(c.html).length })))
    .filter((x) => x.len > LIMITS.card);
  const tooManyLanguages = Object.keys(filled).length > LIMITS.languages;

  /** The warnings of one language (missing title / missing cards), with the desktop's fallback. */
  const warningsFor = (code) => {
    const own = saved[code];
    const shown = resolveCustomSpeech(filled, code, fallbackLanguage);
    const out = [];
    if (!own.title) out.push(shown.titleFrom ? tc("noTitle", { lang: upper(shown.titleFrom) }) : tc("noTitleAnywhere"));
    if (!own.instructions.length) out.push(shown.cardsFrom ? tc("noCards", { lang: upper(shown.cardsFrom) }) : tc("noCardsAnywhere"));
    return out;
  };

  const current = texts[active];
  const activeOrphan = orphanCodes.includes(active);
  const activeWarnings = activeOrphan ? [] : warningsFor(active);
  const shown = resolveCustomSpeech(filled, active, fallbackLanguage);

  const updateLang = (fn) => setTexts((prev) => ({ ...prev, [active]: fn(prev[active]) }));
  const setTitle = (title) => updateLang((lt) => ({ ...lt, title }));
  const setCard = (id, html) => updateLang((lt) => ({ ...lt, cards: lt.cards.map((c) => (c.id === id ? { ...c, html } : c)) }));
  const addCard = () => updateLang((lt) => (lt.cards.length >= LIMITS.cards ? lt : { ...lt, cards: [...lt.cards, newCard()] }));
  const removeCard = (id) => updateLang((lt) => ({ ...lt, cards: lt.cards.filter((c) => c.id !== id) }));
  const moveCard = (idx, delta) => updateLang((lt) => {
    const cards = [...lt.cards];
    const [moved] = cards.splice(idx, 1);
    cards.splice(idx + delta, 0, moved);
    return { ...lt, cards };
  });

  const handleSave = () => {
    setSaveTried(true);
    if (!anyText || tooLong.length || tooManyLanguages) return;
    // Empty languages are left out (the desktop app falls back to a filled one); titles are one
    // plain-text line, cards normalized to <strong>/<em>/<br>, empty cards dropped.
    const out = Object.fromEntries(Object.entries(filled).map(([code, v]) => [code, { ...v, title: v.title.slice(0, LIMITS.title) }]));
    // An empty, zero or negative number never saves: repeat falls back to 1, duration to its default.
    const repeat = positiveNumber(settings.repeat);
    const duration = positiveNumber(settings.duration);
    onSave({
      ...initialData,
      category: CUSTOM_SPEECH,
      type: initialData?.type || "voice",
      texts: out,
      ...Object.fromEntries(SETTINGS.map((k) => [k, settings[k]])),
      repeat: repeat ? Math.max(1, Math.floor(repeat)) : 1,
      duration: duration ?? defaults.duration,
    });
  };

  // The desktop replaces "{length}" with the target duration; the preview does the same.
  const previewDuration = positiveNumber(settings.duration) ?? defaults.duration;
  const [firstCard, ...restCards] = shown.cards;
  const fromMark = (code) => (code && code !== active
    ? <span className="csm-from" data-testid="csm-preview-from">{tc("fromLanguage", { lang: upper(code) })}</span>
    : null);

  return (
    <Modal open={open} onClose={onClose} onSave={handleSave} size="xl">
      <div className="modal-title">
        {creating ? t("protocolEditor.addTask", { category: name }) : t("protocolEditor.editTask", { category: name })}
      </div>

      <div className="csm" data-testid="custom-speech-modal">
        <div className="csm-tabs" role="tablist" aria-label={tc("languages")}>
          {allCodes.map((code) => {
            const orphan = orphanCodes.includes(code);
            const warnings = orphan ? [] : warningsFor(code);
            const note = orphan ? tc("notProtocolLanguage") : warnings.join(" ") || undefined;
            return (
              <button
                key={code}
                type="button"
                role="tab"
                id={`${ids}-tab-${code}`}
                aria-selected={code === active}
                aria-controls={`${ids}-panel`}
                className={`csm-tab${code === active ? " csm-tab-active" : ""}${orphan ? " csm-tab-orphan" : ""}`}
                title={note}
                onClick={() => setActive(code)}
                data-testid={`csm-tab-${code}`}
              >
                {upper(code)}
                {warnings.length > 0 && (
                  <span className="csm-tab-warn" role="img" aria-label={note} data-testid={`csm-tab-warn-${code}`}>!</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="csm-body">
          <div className="csm-editor" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${active}`}>
            {activeOrphan && <div className="csm-note" data-testid="csm-orphan-note">{tc("notProtocolLanguage")}</div>}
            {activeWarnings.length > 0 && (
              <div className="duration-warning csm-lang-warning" data-testid="csm-empty-warning">
                {activeWarnings.map((w) => <div key={w}>{w}</div>)}
              </div>
            )}

            <label className="csm-field">
              <span>{tc("taskTitle")}</span>
              <input
                type="text"
                value={current.title}
                maxLength={LIMITS.title}
                placeholder={tc("taskTitlePlaceholder")}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => setTitle(normalizeTitle(current.title))}
                data-testid="csm-title"
              />
            </label>

            <div className="csm-cards-head">
              <span className="csm-cards-label">{tc("cards")}</span>
              <small className="csm-hint">{tc("cardsHint")}</small>
            </div>

            <ol className="csm-cards">
              {current.cards.map((card, idx) => {
                const len = normalizeCardHtml(card.html).length;
                return (
                  <li key={card.id} className="csm-card" data-testid="csm-card">
                    <div className="csm-card-head">
                      <span className="csm-card-num">{tc("card", { n: idx + 1 })}</span>
                      <span className="csm-card-tools">
                        <IconButton icon="chevron" className="csm-up" label={tc("moveUp")} disabled={idx === 0}
                          onClick={() => moveCard(idx, -1)} data-testid={`csm-card-up-${idx}`} />
                        <IconButton icon="chevron" className="csm-down" label={tc("moveDown")} disabled={idx === current.cards.length - 1}
                          onClick={() => moveCard(idx, 1)} data-testid={`csm-card-down-${idx}`} />
                        <IconButton icon="x" label={tc("removeCard")} onClick={() => removeCard(card.id)} data-testid={`csm-card-remove-${idx}`} />
                      </span>
                    </div>
                    <CardEditor
                      value={card.html}
                      onChange={(html) => setCard(card.id, html)}
                      label={tc("card", { n: idx + 1 })}
                      placeholder={tc("cardPlaceholder")}
                      boldLabel={tc("bold")}
                      italicLabel={tc("italic")}
                      testId={`csm-card-input-${idx}`}
                    />
                    {len >= COUNTER_FROM && (
                      <small className={`csm-counter${len > LIMITS.card ? " csm-counter-over" : ""}`} data-testid={`csm-card-counter-${idx}`}>
                        {tc("cardCounter", { count: len, max: LIMITS.card })}
                      </small>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="csm-add-row">
              <Button size="sm" icon="plus" className="csm-add-card" onClick={addCard}
                disabled={current.cards.length >= LIMITS.cards} data-testid="csm-add-card">
                {tc("addCard")}
              </Button>
              {current.cards.length >= LIMITS.cards && <small className="csm-hint">{tc("cardLimit", { max: LIMITS.cards })}</small>}
            </div>
          </div>

          {/* What the desktop app shows for this language, fallbacks included. Rendered as React
              elements (no innerHTML); the title is plain text. */}
          <aside className="instructions-preview csm-preview" data-testid="csm-preview">
            <label>{tc("preview", { lang: upper(active) })}</label>
            <div className="csm-preview-screen">
              <div className="csm-preview-title" data-testid="csm-preview-title">
                {shown.title || name} {fromMark(shown.titleFrom)}
              </div>
              {firstCard ? (
                <>
                  {fromMark(shown.cardsFrom)}
                  <div className="instructions-preview-card" data-testid="csm-preview-card"><p>{cardContent(firstCard, previewDuration)}</p></div>
                  {restCards.length > 0 && (
                    <div className="instructions-preview-card" data-testid="csm-preview-card">
                      {restCards.map((c, i) => <p key={i}>{cardContent(c, previewDuration)}</p>)}
                    </div>
                  )}
                </>
              ) : (
                <p className="csm-preview-empty">{tc("previewEmpty")}</p>
              )}
            </div>
          </aside>
        </div>

        {saveTried && !anyText && <div className="error-text csm-error" role="alert" data-testid="csm-no-text">{tc("noText")}</div>}
        {saveTried && tooLong.map((x) => (
          <div key={`${x.code}-${x.n}`} className="error-text csm-error" role="alert" data-testid="csm-too-long">
            {tc("tooLong", { n: x.n, lang: upper(x.code), count: x.len, max: LIMITS.card })}
          </div>
        ))}
        {saveTried && tooManyLanguages && (
          <div className="error-text csm-error" role="alert">{tc("tooManyLanguages", { max: LIMITS.languages })}</div>
        )}

        <h5 className="csm-settings-head">{tc("settings")}</h5>
        <div className="modal-form csm-settings">
          {SETTINGS.map((key) => {
            const p = params[key];
            if (!p) return null;
            const value = settings[key];
            return (
              <div key={key} className="form-group">
                <label htmlFor={`${ids}-${key}`}>{p.label}</label>
                {p.type === "boolean" ? (
                  <input
                    id={`${ids}-${key}`}
                    type="checkbox"
                    checked={value === true || value === "true"}
                    onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.checked }))}
                    data-testid={`csm-setting-${key}`}
                  />
                ) : (
                  <input
                    id={`${ids}-${key}`}
                    type="number"
                    min={1}
                    step={key === "repeat" ? 1 : "any"}
                    value={value ?? ""}
                    onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
                    data-testid={`csm-setting-${key}`}
                  />
                )}
                {p.help && <small className="param-help">{p.help}</small>}
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
