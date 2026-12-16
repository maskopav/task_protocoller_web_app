// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import i18n from "../../i18n";
import { render, click, act } from "../ui/renderUtil.jsx";
import CustomFieldCard from "./CustomFieldCard";
import IdentifierFormFields from "./IdentifierFormFields";
import { cleanCustomField, emptyCustomField, isValidFieldValue, storedFieldValue } from "./IdentifierFields";

beforeAll(async () => { await i18n.changeLanguage("en"); });
afterEach(() => { document.body.innerHTML = ""; });

const type = (el, value) => act(() => {
  const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});

const options = [{ value: "left", label: "Left-handed" }, { value: "right", label: "Right-handed" }];
const base = { ...emptyCustomField(), name: "x", label: "X" };

describe("CustomFieldCard", () => {
  let field;
  function Harness({ initial, saveTried = false }) {
    const [f, setF] = React.useState(initial);
    field = f;
    return (
      <CustomFieldCard field={f} nameInvalid={false} showError={() => false} saveTried={saveTried}
        onChange={(patch) => setF((p) => ({ ...p, ...patch }))} onTouch={() => {}} onRemove={() => {}} />
    );
  }
  const mount = (initial, props) => {
    const { container } = render(<Harness initial={initial} {...props} />);
    return {
      container,
      type: (v) => type(container.querySelector('[data-testid="custom-field-type"]'), v),
      rows: () => [...container.querySelectorAll('[data-testid="custom-field-option"]')].map((r) => [...r.querySelectorAll("input")]),
      button: (label, i = 0) => container.querySelectorAll(`[aria-label="${label}"]`)[i],
    };
  };

  it("shows only the settings of the chosen type, and switching back loses nothing", () => {
    const c = mount({ ...base, regex: "V\\d+", placeholder: "V0" });
    expect(c.container.textContent).toContain("Allowed format (regex)");
    c.type("single");
    expect(c.container.textContent).not.toContain("Allowed format (regex)");
    expect(c.rows()).toHaveLength(2);
    expect(c.container.querySelector('[data-testid="custom-field-error"]')).toBeNull(); // nothing typed yet
    type(c.rows()[0][0], "Levák");
    c.type("number");
    expect(c.container.textContent).toContain("Minimum");
    expect(c.rows()).toHaveLength(0);
    c.type("single");
    expect(c.rows()[0][0].value).toBe("Levák");
    c.type("text");
    expect(field).toMatchObject({ regex: "V\\d+", placeholder: "V0" });
  });

  it("fills the code of a new option from its label until the code is edited", () => {
    const c = mount({ ...base });
    c.type("multiple");
    type(c.rows()[0][0], "Levák");
    expect(field.options[0].value).toBe("levak");
    type(c.rows()[0][1], "L");
    type(c.rows()[0][0], "Levák (přeučený)");
    expect(field.options[0].value).toBe("L");
  });

  it("never changes a saved option's code by itself, and warns when it is edited", () => {
    const c = mount({ ...base, type: "single", options });
    type(c.rows()[0][0], "Left");
    expect(field.options[0].value).toBe("left");
    expect(c.container.textContent).not.toContain("keep the old code");
    type(c.rows()[0][1], "l");
    expect(c.container.textContent).toContain("keep the old code “left”");
    type(c.rows()[0][1], "left");
    expect(c.container.textContent).not.toContain("keep the old code");
  });

  it("an option of a not yet saved protocol still follows its label after the dialog was saved", () => {
    const first = mount({ ...base, type: "single", options: [{ value: "", label: "", auto: true }, options[1]] });
    type(first.rows()[0][0], "Lft");
    const again = mount(cleanCustomField(field, { draft: true }));
    type(again.rows()[0][0], "Left");
    expect(field.options[0].value).toBe("left");
    type(again.rows()[0][1], "L");
    expect(again.container.textContent).not.toContain("keep the old code");
    expect(cleanCustomField(field).options[0]).toEqual({ value: "L", label: "Left" });
  });

  it("adds, moves and removes options", () => {
    const c = mount({ ...base, type: "single", options });
    expect(c.button("Move option up").disabled).toBe(true);
    click(c.button("Move option down"));
    expect(field.options.map((o) => o.value)).toEqual(["right", "left"]);
    click(c.container.querySelector('[data-testid="add-field-option"]'));
    expect(field.options).toHaveLength(3);
    click(c.button("Remove option", 0));
    expect(field.options.map((o) => o.value)).toEqual(["left", ""]);
  });

  it("explains wrong settings at once and missing ones after a blocked Save", () => {
    const err = (c) => c.container.querySelector('[data-testid="custom-field-error"]')?.textContent;
    expect(err(mount({ ...base, type: "number", min: 5, max: 1 }))).toMatch(/minimum is greater/i);
    expect(err(mount({ ...base, type: "single", options: [options[0], options[0]] }))).toMatch(/must be different/);
    expect(err(mount({ ...base, type: "single", options: [] }))).toBeUndefined();
    expect(err(mount({ ...base, type: "single", options: [] }, { saveTried: true }))).toMatch(/between 2 and 100/);
  });
});

describe("cleanCustomField", () => {
  it("drops draft keys and the settings of other types", () => {
    const draft = { ...base, regex: "a", placeholder: "b", type: "single", display: "dropdown", min: 1, unit: "kg", options: [{ ...options[0], savedValue: "l" }, { ...options[1], auto: true }] };
    expect(cleanCustomField(draft)).toEqual({ ...base, type: "single", display: "dropdown", options });
    expect(cleanCustomField({ ...draft, type: "text" })).toEqual({ ...base, regex: "a", placeholder: "b" });
    expect(cleanCustomField({ ...base, type: "number", min: null, max: 5, decimals: false })).toEqual({ ...base, type: "number", max: 5, decimals: false });
  });
  it("keeps an already clean field byte-identical, so saving the dialog does not make the protocol dirty", () => {
    for (const f of [base, { ...base, type: "single", options }, { name: "mcp", label: "M", type: "single", options }, { name: "old", label: "Old" }]) {
      expect(JSON.stringify(cleanCustomField(f))).toBe(JSON.stringify(f));
      expect(JSON.stringify(cleanCustomField(f, { draft: true }))).toBe(JSON.stringify(f));
    }
  });
});

describe("typed fields in the participant form", () => {
  let values;
  function Form({ field, initial = "" }) {
    const [v, setV] = React.useState({ x: initial });
    values = v;
    return <IdentifierFormFields fields={[field]} values={v} onChange={(n, val) => setV((p) => ({ ...p, [n]: val }))} />;
  }
  const inputs = (c) => [...c.querySelectorAll("input")];

  it("single choice: radios store the code; an optional answer can be taken back", () => {
    const { container } = render(<Form field={{ ...base, type: "single", options }} />);
    expect(container.querySelector('[role="radiogroup"]').getAttribute("aria-labelledby")).toBe("x-label");
    click(inputs(container)[1]);
    expect(values.x).toBe("right");
    click(inputs(container)[1]);
    expect(values.x).toBe("");
  });

  it("single choice as a dropdown", () => {
    const { container } = render(<Form field={{ ...base, type: "single", display: "dropdown", options }} />);
    const select = container.querySelector("select");
    expect([...select.options].map((o) => o.textContent)).toEqual(["Select an option...", "Left-handed", "Right-handed"]);
    type(select, "left");
    expect(values.x).toBe("left");
  });

  it("multiple choice: codes joined in option order, whatever the click order", () => {
    const { container } = render(<Form field={{ ...base, type: "multiple", options }} />);
    click(inputs(container)[1]);
    click(inputs(container)[0]);
    expect(values.x).toBe("left;right");
    click(inputs(container)[0]);
    expect(values.x).toBe("right");
  });

  it("number shows its limits and unit; date is a date input", () => {
    const num = render(<Form field={{ ...base, type: "number", min: 30, max: 250, decimals: true, unit: "kg" }} />).container;
    const input = num.querySelector("input");
    expect([input.type, input.min, input.max, input.step]).toEqual(["number", "30", "250", "any"]);
    expect(num.textContent).toContain("kg");
    expect(render(<Form field={{ ...base, type: "date" }} />).container.querySelector("input").type).toBe("date");
  });

  it("survives a field named like an object member", () => {
    for (const t of [undefined, "single", "multiple", "number"]) {
      const { container } = render(<IdentifierFormFields fields={[{ ...base, name: "constructor", type: t, options }]} values={{}} />);
      expect(inputs(container).every((i) => !i.checked)).toBe(true);
    }
  });

  it("checks values by type", () => {
    const ok = (over, v) => isValidFieldValue({ ...base, ...over }, v);
    expect(ok({ type: "single", options }, "left")).toBe(true);
    expect(ok({ type: "single", options }, "Left-handed")).toBe(false);
    expect(ok({ type: "multiple", options }, "left;up")).toBe(false);
    expect(ok({ type: "number", min: 0, max: 10 }, "10")).toBe(true);
    expect(ok({ type: "number", min: 0, max: 10 }, "11")).toBe(false);
    expect(ok({ type: "number" }, "1.5")).toBe(false);
    expect(ok({ type: "number", decimals: true }, "1.5")).toBe(true);
    expect(ok({ type: "number", decimals: true }, ".5")).toBe(true);
    expect(storedFieldValue({ ...base, type: "number" }, ".5")).toBe("0.5");
    expect(storedFieldValue({ ...base, type: "number" }, "1e2")).toBe("100");
    expect(ok({ regex: "V\\d+" }, "V1")).toBe(true);
    expect(ok({ regex: "V\\d+" }, "x")).toBe(false);
  });
});
