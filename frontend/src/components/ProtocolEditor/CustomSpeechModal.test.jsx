// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import i18n from "../../i18n";
import { render, click, act, key } from "../ui/renderUtil.jsx";
import CustomSpeechModal from "./CustomSpeechModal";
import TaskList from "./TaskList";
import ProtocolForm from "./ProtocolForm";
import { getDefaultParams } from "../../utils/translations";
import { normalizeCardHtml, customSpeechTitle, resolveCustomSpeech, normalizeTitle, isCardEmpty, substituteLength } from "../../utils/customSpeech";
import { apiErrorMessage } from "../../utils/apiError";
import FormattedText from "../FormattedText/FormattedText";
import { resolveTask, resolveTasks } from "../../utils/taskResolver";
import { createTask } from "../../tasks";
import { ConfirmDialogProvider } from "../ConfirmDialog/ConfirmDialogContext";

beforeAll(async () => { await i18n.changeLanguage("en"); });
afterEach(() => { document.body.innerHTML = ""; delete document.execCommand; delete document.queryCommandState; });

const $ = (sel) => document.body.querySelector(sel);
const $$ = (sel) => [...document.body.querySelectorAll(sel)];
const newTask = () => ({ category: "customSpeech", type: "voice", recording: { mode: "basicStop" }, ...getDefaultParams("customSpeech") });

function mount({ initialData = newTask(), languages = ["en", "cs"], currentLanguage = "en", onSave = vi.fn() } = {}) {
  render(
    <CustomSpeechModal open creating initialData={initialData} languages={languages}
      currentLanguage={currentLanguage} onClose={() => {}} onSave={onSave} />,
  );
  return onSave;
}

const setInput = (input, v) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  act(() => { set.call(input, v); input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const typeCard = (idx, html) => {
  const el = $(`[data-testid="csm-card-input-${idx}"]`);
  act(() => { el.innerHTML = html; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
};
const select = (node, start, end) => {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
};
// Stands in for the browser's execCommand: wraps the selection in <b>/<i> as Chrome does.
const fakeExecCommand = () => {
  document.execCommand = vi.fn((cmd) => {
    const range = window.getSelection().getRangeAt(0);
    range.surroundContents(document.createElement(cmd === "bold" ? "b" : "i"));
    return true;
  });
};
const save = () => click($('[data-testid="modal-save"]'));

describe("normalizeCardHtml", () => {
  it("keeps only strong/em/br, maps b/i and styles, turns blocks into breaks, trims", () => {
    expect(normalizeCardHtml("<b>A</b> <i>b</i>")).toBe("<strong>A</strong> <em>b</em>");
    expect(normalizeCardHtml('<p style="color:red" class="x">One</p><p>Two</p>')).toBe("One<br>Two");
    expect(normalizeCardHtml("a<div><br></div><div>b</div>")).toBe("a<br><br>b");
    expect(normalizeCardHtml('<a href="javascript:x">link</a><img src=x onerror="alert(1)"><script>bad()</script>')).toBe("link");
    expect(normalizeCardHtml('<span style="font-weight:700">B</span><span style="font-style:italic">I</span>')).toBe("<strong>B</strong><em>I</em>");
    expect(normalizeCardHtml('<b style="font-weight:normal">plain</b>')).toBe("plain");
    expect(normalizeCardHtml("<br> &nbsp; <div> </div>")).toBe("");
    expect(normalizeCardHtml("1 &lt; 2 &amp; <u>3</u>")).toBe("1 &lt; 2 &amp; 3");
    expect(normalizeCardHtml("<strong><em>x</em></strong>")).toBe("<strong><em>x</em></strong>");
  });

  it("resolves title and cards independently: own language, default language, then sorted codes", () => {
    // insertion order deliberately not sorted
    const texts = { sk: { title: "Ahoj", instructions: ["s"] }, de: { title: "", instructions: ["d"] }, cs: { title: "Čau", instructions: [] }, en: { title: "Hello", instructions: ["<br> "] } };
    expect(resolveCustomSpeech(texts, "cs", "en")).toEqual({ title: "Čau", titleFrom: "cs", cards: ["d"], cardsFrom: "de" });
    expect(resolveCustomSpeech(texts, "en", "sk")).toMatchObject({ title: "Hello", cardsFrom: "sk" });
    expect(resolveCustomSpeech(texts, "pl", "en")).toMatchObject({ titleFrom: "en", cardsFrom: "de" });
    expect(resolveCustomSpeech(texts, "de", undefined)).toMatchObject({ titleFrom: "cs", cardsFrom: "de" });
    expect(resolveCustomSpeech({}, "cs", "en")).toEqual({ title: "", titleFrom: null, cards: [], cardsFrom: null });
    // no base-language step (matches the backend chain): en-GB does not fall back to en first
    expect(customSpeechTitle(texts, "en-GB")).toBe("Čau");
    expect(customSpeechTitle(texts, "en-GB", "en")).toBe("Hello");
  });

  it("entities have the backend's canonical form; &nbsp;/&#32;-only cards are empty", () => {
    expect(normalizeCardHtml("&eacute;&quot;&#39;&#x41;&copy;")).toBe("é\"'A©");
    expect(normalizeCardHtml("a&nbsp;&nbsp;b &amp;lt; &lt;x&gt; & c")).toBe("a b &amp;lt; &lt;x&gt; &amp; c");
    expect(normalizeCardHtml("\u00a0x\u00a0")).toBe("x");
    for (const blank of ["&nbsp;", "&#32;", "&#160;", "&#xa0;", "\u00a0", "<strong>&nbsp;</strong><br>&#32;"]) {
      expect(isCardEmpty(blank)).toBe(true);
    }
  });

  it("replaces {length} with the duration like the desktop", () => {
    expect(substituteLength("Speak for {length} s, then {length}.", 45)).toBe("Speak for 45 s, then 45.");
    expect(substituteLength("{length}", undefined)).toBe("{length}");
    expect(substituteLength("{{length}} {Length}", 7)).toBe("{7} {Length}");
  });

  it("titles are one plain-text line; a card is empty when only markup and whitespace remain", () => {
    expect(normalizeTitle("  Read\n  the <b>sentence</b>\u00a0 ")).toBe("Read the <b>sentence</b>");
    expect(isCardEmpty("<strong> </strong><br><em>&nbsp;</em>")).toBe(true);
    expect(isCardEmpty("<em>x</em>")).toBe(false);
  });
});

describe("CustomSpeechModal", () => {
  it("creates a task with texts in two languages and the settings", () => {
    const onSave = mount();
    expect($$('[role="tab"]').map((b) => b.textContent.replace("!", ""))).toEqual(["EN", "CS"]);
    expect($('[data-testid="csm-tab-en"]').getAttribute("aria-selected")).toBe("true");

    setInput($('[data-testid="csm-title"]'), "  Read the sentence ");
    typeCard(0, "Say the sentence");
    click($('[data-testid="csm-add-card"]'));
    typeCard(1, "Press START");

    click($('[data-testid="csm-tab-cs"]'));
    expect($('[data-testid="csm-title"]').value).toBe("");
    setInput($('[data-testid="csm-title"]'), "Přečtěte větu");
    typeCard(0, "Řekněte větu");

    setInput($('[data-testid="csm-setting-duration"]'), "45");
    setInput($('[data-testid="csm-setting-repeat"]'), "2");
    click($('[data-testid="csm-setting-canSkip"]'));
    click($('[data-testid="csm-setting-recordVideo"]'));
    click($('[data-testid="csm-setting-canRepeat"]'));
    save();

    expect(onSave).toHaveBeenCalledTimes(1);
    const task = onSave.mock.calls[0][0];
    expect(task).toMatchObject({
      category: "customSpeech", type: "voice", recording: { mode: "basicStop" },
      texts: {
        en: { title: "Read the sentence", instructions: ["Say the sentence", "Press START"] },
        cs: { title: "Přečtěte větu", instructions: ["Řekněte větu"] },
      },
      duration: 45, repeat: 2, canRepeat: false, canSkip: true, showIndicator: false, recordVideo: true,
    });
  });

  it("marks a language without text, and does not block Save for it", () => {
    const onSave = mount();
    expect($('[data-testid="csm-tab-warn-en"]')).not.toBeNull();
    expect($('[data-testid="csm-tab-warn-cs"]')).not.toBeNull();
    setInput($('[data-testid="csm-title"]'), "Only English");
    typeCard(0, "English card");
    expect($('[data-testid="csm-tab-warn-en"]')).toBeNull();
    const badge = $('[data-testid="csm-tab-warn-cs"]');
    expect(badge.getAttribute("role")).toBe("img");
    expect(badge.getAttribute("aria-label")).toMatch(/another language's title \(usually EN\)/);
    expect(badge.getAttribute("aria-label")).toMatch(/another language's cards \(usually EN\)/);
    click($('[data-testid="csm-tab-cs"]'));
    expect($('[data-testid="csm-empty-warning"]')).not.toBeNull();
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].texts).toEqual({ en: { title: "Only English", instructions: ["English card"] } });
  });

  it("blocks Save when no language has any text", () => {
    const onSave = mount();
    typeCard(0, "<br>&nbsp;");
    expect($('[data-testid="csm-no-text"]')).toBeNull();
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect($('[data-testid="csm-no-text"]').textContent).toMatch(/at least one language/);
    typeCard(0, "x");
    expect($('[data-testid="csm-no-text"]')).toBeNull();
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("Bold and Italic (buttons and Ctrl+B / Ctrl+I) end up as <strong> and <em>", () => {
    fakeExecCommand();
    const onSave = mount();
    const el = typeCard(0, "Say the sentence now");
    el.focus();
    select(el.firstChild, 0, 3);
    document.queryCommandState = (cmd) => cmd === "bold";
    click($('[data-testid="csm-card-input-0-bold"]'));
    expect(document.execCommand).toHaveBeenCalledWith("bold", false);
    // B/I reflect the formatting at the caret; mousedown on them keeps the selection
    expect($('[data-testid="csm-card-input-0-bold"]').getAttribute("aria-pressed")).toBe("true");
    expect($('[data-testid="csm-card-input-0-italic"]').getAttribute("aria-pressed")).toBe("false");
    const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    $('[data-testid="csm-card-input-0-italic"]').dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    // " the sentence now" is now the last text node
    const rest = el.lastChild;
    select(rest, 1, 4);
    key(el, "i", { ctrlKey: true });
    expect(document.execCommand).toHaveBeenLastCalledWith("italic", false);
    expect($('[data-testid="csm-preview"]').innerHTML).toContain("<strong>Say</strong> <em>the</em> sentence now");
    save();
    expect(onSave.mock.calls[0][0].texts.en.instructions).toEqual(["<strong>Say</strong> <em>the</em> sentence now"]);
  });

  it("sanitizes pasted HTML to bold/italic/breaks", () => {
    const onSave = mount();
    const el = $('[data-testid="csm-card-input-0"]');
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    const clip = {
      "text/html": '<meta charset="utf-8"><p style="color:red"><b>Bold</b> and <a href="x" onclick="evil()">link</a></p><p><span style="font-style:italic">it</span><img src=x onerror="alert(1)"></p><script>x()</script>',
      "text/plain": "ignored",
    };
    Object.defineProperty(ev, "clipboardData", { value: { getData: (t) => clip[t] || "" } });
    act(() => { el.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    expect(el.querySelector("a, img, script, p, [style]")).toBeNull();
    save();
    expect(onSave.mock.calls[0][0].texts.en.instructions).toEqual(["<strong>Bold</strong> and link<br><em>it</em>"]);
  });

  it("pastes plain text with line breaks as <br>", () => {
    const onSave = mount();
    const el = $('[data-testid="csm-card-input-0"]');
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", { value: { getData: (t) => (t === "text/plain" ? "a <b>\nb" : "") } });
    act(() => { el.dispatchEvent(ev); });
    save();
    expect(onSave.mock.calls[0][0].texts.en.instructions).toEqual(["a &lt;b&gt;<br>b"]);
  });

  it("adds, removes and reorders cards; empty cards are dropped on save", () => {
    const onSave = mount({ initialData: { ...newTask(), texts: { en: { title: "T", instructions: ["one", "two", "three"] } } } });
    const texts = () => $$('[data-testid="csm-card"] [role="textbox"]').map((e) => e.innerHTML);
    expect(texts()).toEqual(["one", "two", "three"]);
    expect($('[data-testid="csm-card-up-0"]').disabled).toBe(true);
    expect($('[data-testid="csm-card-down-2"]').disabled).toBe(true);
    click($('[data-testid="csm-card-down-0"]'));
    expect(texts()).toEqual(["two", "one", "three"]);
    click($('[data-testid="csm-card-up-2"]'));
    expect(texts()).toEqual(["two", "three", "one"]);
    click($('[data-testid="csm-card-remove-1"]'));
    expect(texts()).toEqual(["two", "one"]);
    click($('[data-testid="csm-add-card"]'));
    expect(texts()).toEqual(["two", "one", ""]);
    save();
    expect(onSave.mock.calls[0][0].texts.en.instructions).toEqual(["two", "one"]);
  });

  it("loads an existing task: its settings, its texts, and texts of languages the protocol no longer has", () => {
    const initialData = {
      ...newTask(), duration: 12, repeat: 3, showIndicator: true,
      texts: { cs: { title: "Česky", instructions: ["<strong>A</strong>"] }, de: { title: "Deutsch", instructions: ["x"] } },
    };
    const onSave = mount({ initialData, languages: ["cs", "en"], currentLanguage: "cs" });
    expect($$('[role="tab"]').map((b) => b.textContent.replace("!", ""))).toEqual(["CS", "EN", "DE"]);
    expect($('[data-testid="csm-title"]').value).toBe("Česky");
    expect($('[data-testid="csm-setting-duration"]').value).toBe("12");
    expect($('[data-testid="csm-setting-showIndicator"]').checked).toBe(true);
    click($('[data-testid="csm-tab-de"]'));
    expect($('[data-testid="csm-orphan-note"]')).not.toBeNull();
    save();
    const task = onSave.mock.calls[0][0];
    expect(task.texts).toEqual(initialData.texts);
    expect(task).toMatchObject({ duration: 12, repeat: 3, showIndicator: true });
  });

  it("never puts stored, unsanitized card HTML into the DOM", () => {
    window.__xss = 0;
    const evil = '<img src=x onerror="window.__xss=1">hi<script>window.__xss=2</script><a href="javascript:x" onclick="x()">l</a>';
    const onSave = mount({ initialData: { ...newTask(), texts: { en: { title: "<img src=x onerror=alert(1)>", instructions: [evil] } } } });
    const modal = $('[data-testid="custom-speech-modal"]');
    expect(modal.querySelector("img, script, a, [onerror], [onclick]")).toBeNull();
    const handlers = [...modal.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((n) => n.startsWith("on"));
    expect(handlers).toEqual([]);
    expect($('[data-testid="csm-card-input-0"]').innerHTML).toBe("hil");
    // the title is plain text: shown literally, never parsed
    expect($('[data-testid="csm-preview-title"]').textContent).toContain("<img src=x onerror=alert(1)>");
    expect(window.__xss).toBe(0);
    save();
    expect(onSave.mock.calls[0][0].texts.en).toEqual({ title: "<img src=x onerror=alert(1)>", instructions: ["hil"] });
  });

  it("stores the title trimmed with whitespace collapsed", () => {
    const onSave = mount();
    setInput($('[data-testid="csm-title"]'), "  Read \n  the   sentence ");
    save();
    expect(onSave.mock.calls[0][0].texts.en.title).toBe("Read the sentence");
  });

  it("warns separately about a missing title and missing cards; the preview shows the fallback, marked", () => {
    mount({ initialData: { ...newTask(), texts: { en: { title: "English title", instructions: [] }, cs: { title: "", instructions: ["Česká karta"] } } } });
    // en: title only
    expect($('[data-testid="csm-empty-warning"]').textContent).toBe("No instructions in this language — the desktop app will use another language's cards (usually CS).");
    expect($('[data-testid="csm-preview-title"]').textContent).toContain("English title");
    expect($('[data-testid="csm-preview-card"]').textContent).toBe("Česká karta");
    expect($$('[data-testid="csm-preview-from"]').map((e) => e.textContent)).toEqual(["usually from CS"]);
    // cs: cards only
    click($('[data-testid="csm-tab-cs"]'));
    expect($('[data-testid="csm-empty-warning"]').textContent).toBe("No title in this language — the desktop app will use another language's title (usually EN).");
    expect($('[data-testid="csm-preview-title"]').textContent).toBe("English title usually from EN");
  });

  it("the preview replaces {length} with the current target duration", () => {
    mount({ initialData: { ...newTask(), duration: 40, texts: { en: { title: "T {length}", instructions: ["Speak {length} s", "then {length}"] } } } });
    const boxes = () => $$('[data-testid="csm-preview-card"]').map((b) => b.textContent);
    expect(boxes()).toEqual(["Speak 40 s", "then 40"]);
    expect($('[data-testid="csm-preview-title"]').textContent.trim()).toBe("T {length}");
    setInput($('[data-testid="csm-setting-duration"]'), "25");
    expect(boxes()).toEqual(["Speak 25 s", "then 25"]);
    setInput($('[data-testid="csm-setting-duration"]'), "");
    expect(boxes()).toEqual(["Speak 30 s", "then 30"]);
  });

  it("previews card 1 on its own and cards 2..n together in a second box", () => {
    mount({ initialData: { ...newTask(), texts: { en: { title: "T", instructions: ["one", "<em>two</em>", "three"] } } } });
    const boxes = $$('[data-testid="csm-preview-card"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].innerHTML).toBe("<p>one</p>");
    expect(boxes[1].innerHTML).toBe("<p><em>two</em></p><p>three</p>");
  });

  it("enforces the limits: title length, 20 cards, card length", () => {
    const many = Array.from({ length: 20 }, (_, i) => `c${i}`);
    const onSave = mount({ initialData: { ...newTask(), texts: { en: { title: "T", instructions: many } } } });
    expect($('[data-testid="csm-title"]').getAttribute("maxlength")).toBe("500");
    expect($('[data-testid="csm-add-card"]').disabled).toBe(true);
    click($('[data-testid="csm-card-remove-19"]'));
    expect($('[data-testid="csm-add-card"]').disabled).toBe(false);

    typeCard(0, "x".repeat(4600));
    expect($('[data-testid="csm-card-counter-0"]').textContent).toContain("4600 / 5000");
    typeCard(0, "<b>" + "x".repeat(4990) + "</b>");
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect($('[data-testid="csm-too-long"]').textContent).toMatch(/Card 1 \(EN\) is too long: 5007/);
    typeCard(0, "short");
    expect($('[data-testid="csm-too-long"]')).toBeNull();
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("an empty, zero or negative duration/repeat never saves as 0", () => {
    for (const [dur, rep, want] of [["", "", [30, 1]], ["0", "0", [30, 1]], ["-5", "-2", [30, 1]], ["12.5", "2.7", [12.5, 2]]]) {
      const onSave = mount({ initialData: { ...newTask(), texts: { en: { title: "T", instructions: [] } } } });
      expect($('[data-testid="csm-setting-duration"]').getAttribute("min")).toBe("1");
      expect($('[data-testid="csm-setting-repeat"]').getAttribute("min")).toBe("1");
      setInput($('[data-testid="csm-setting-duration"]'), dur);
      setInput($('[data-testid="csm-setting-repeat"]'), rep);
      save();
      const task = onSave.mock.calls[0][0];
      expect([task.duration, task.repeat]).toEqual(want);
      document.body.innerHTML = "";
    }
  });

  it("is translated (cs, de)", async () => {
    for (const lng of ["cs", "de"]) {
      await act(async () => { await i18n.changeLanguage(lng); });
      mount();
      const html = document.body.innerHTML;
      expect(html).not.toContain("protocolEditor.customSpeech");
      expect(html).not.toContain("Instruction cards");
      document.body.innerHTML = "";
    }
    await act(async () => { await i18n.changeLanguage("en"); });
  });
});

describe("customSpeech outside the dialog", () => {
  it("the catalogue lists it without printing the texts object", () => {
    const { container } = render(<ConfirmDialogProvider><TaskList onCreate={() => {}} /></ConfirmDialogProvider>);
    const row = container.querySelector('[data-testid="task-option-customSpeech"]');
    expect(row.textContent).toContain("Custom speech task");
    expect(container.textContent).not.toContain("[object Object]");
    expect(row.textContent).not.toContain("Texts");
  });

  it("the protocol task list shows the author's title in the protocol language and the filled languages", () => {
    const tasks = [
      { ...newTask(), texts: { en: { title: "Read it", instructions: ["a"] }, cs: { title: "Přečtěte", instructions: [] } } },
      { ...newTask(), texts: {} },
    ];
    const { container } = render(
      <ProtocolForm tasks={tasks} language="cs" readOnly={false} validation={{ errors: {} }} dragIndex={null}
        onDragStart={() => {}} onDrop={() => {}} onEdit={() => {}} onDelete={() => {}} onAddQuestionnaire={() => {}} />,
    );
    const titles = [...container.querySelectorAll(".pe-task-title")].map((e) => e.textContent);
    expect(titles[0]).toContain("Přečtěte");
    expect(titles[1]).toBe("Custom speech task");
    expect(container.textContent).not.toContain("[object Object]");
    expect(container.querySelector(".pe-params").textContent).toContain("CS, EN");
  });

  it("the browser flow resolves it from params.texts, desktop layout, no bogus example file", () => {
    const task = createTask("customSpeech", { texts: { en: { title: "Read", instructions: ["<strong>A</strong><br>b", "c", "d"] } }, repeat: 1 });
    const resolved = resolveTask(task);
    expect(resolved.title).toBe("Read");
    expect(resolved.illustration).toBeUndefined();
    const { container } = render(<FormattedText text={resolved.instructions} />);
    const box = container.querySelector(".custom-speech-instructions");
    expect(box.children[0].innerHTML).toBe("<strong>A</strong><br>b");
    expect([...box.children[1].querySelectorAll("p")].map((p) => p.textContent)).toEqual(["c", "d"]);
    const empty = resolveTask(createTask("customSpeech", {}));
    expect(empty.title).toBe("Custom speech task");
    expect(empty.instructions).toBeNull();
  });

  it("author text is shown literally: no {{slot}} split, interpolation or $t() nesting", () => {
    const literal = "Say {{example}} and $t(common:yes) or <b>{{name}}</b>";
    const task = createTask("customSpeech", { texts: { en: { title: "T {{x}} $t(common:yes)", instructions: [literal] } } });
    const resolved = resolveTask(task);
    expect(resolved.title).toBe("T {{x}} $t(common:yes)");
    const { container } = render(<FormattedText text={resolved.instructions} slots={{ example: <i>SLOT</i> }} />);
    expect(container.textContent).toBe("Say {{example}} and $t(common:yes) or {{name}}");
    expect(container.innerHTML).toContain("<strong>{{name}}</strong>");
  });

  it("the browser flow replaces {length} with the duration", () => {
    const resolved = resolveTask(createTask("customSpeech", { duration: 15, texts: { en: { title: "T", instructions: ["Speak <strong>{length}</strong> s"] } } }));
    const { container } = render(<FormattedText text={resolved.instructions} />);
    expect(container.querySelector(".custom-speech-instructions").innerHTML).toContain("Speak <strong>15</strong> s");
  });

  it("a repetition shows only the repeat notice, like the desktop", () => {
    const [first, second] = resolveTasks([createTask("customSpeech", { texts: { en: { title: "T", instructions: ["one", "two"] } }, repeat: 2 })]);
    const r1 = render(<FormattedText text={first.instructions} />);
    expect(r1.container.textContent).toBe("onetwo");
    const r2 = render(<FormattedText text={second.instructions} />);
    expect(r2.container.textContent).toBe(i18n.t("repetition.notice", { ns: "common" }).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
    expect(r2.container.textContent).not.toContain("one");
  });

  it("the API error codes of a rejected save have translated toasts", () => {
    for (const lng of ["en", "cs", "de"]) {
      const t = i18n.getFixedT(lng);
      for (const code of ["custom_speech_texts_invalid", "invalid_question_rule"]) {
        const msg = apiErrorMessage({ code, message: code }, t);
        expect(msg).not.toBe(code);
        expect(msg.length).toBeGreaterThan(20);
      }
    }
  });
});
