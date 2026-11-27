// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import i18n from "../../i18n";
import { render } from "../ui/renderUtil.jsx";
import IdentifierFormFields from "./IdentifierFormFields";
import { catalogueField, emptyCustomField } from "./IdentifierFields";

afterEach(() => { document.body.innerHTML = ""; });
beforeAll(async () => { await i18n.changeLanguage("en"); });

const custom = {
  ...emptyCustomField(),
  name: "diagnosis_code", label: "Diagnosis code", help: "ICD-10 code", placeholder: "G20", regex: "[A-Z]\\d{2}", required: true,
};
const groups = (c) => [...c.querySelectorAll(".identifiers-form-group")];

describe("identifier form fields (editor preview + participant form)", () => {
  it("shows a custom field's label, required marker, help, placeholder and pattern", () => {
    const { container } = render(<IdentifierFormFields fields={[custom]} readOnly />);
    const [g] = groups(container);
    expect(g.querySelector("label").textContent).toBe("Diagnosis code *");
    expect(g.querySelector("small").textContent).toBe("ICD-10 code");
    const input = g.querySelector("input");
    expect(input.placeholder).toBe("G20");
    expect(input.getAttribute("pattern")).toBe("[A-Z]\\d{2}");
    expect(input.readOnly).toBe(true);
  });

  it("drops the marker for an optional field and renders catalogue fields as the app does", () => {
    const fields = [{ ...custom, required: false }, catalogueField("sex"), catalogueField("current_date")];
    const { container } = render(<IdentifierFormFields fields={fields} readOnly />);
    const [c, sex, date] = groups(container);
    expect(c.querySelector("label").textContent).toBe("Diagnosis code");
    expect(sex.querySelector("label").textContent).toBe("Sex *");
    expect(sex.querySelector("select").disabled).toBe(true);
    expect([...sex.querySelectorAll("option")].map((o) => o.value)).toEqual(["", "male", "female"]);
    expect(date.querySelector("input").type).toBe("date");
  });

  it("labels an unlabelled draft only when the editor asks for it", () => {
    const draft = emptyCustomField();
    const preview = render(<IdentifierFormFields fields={[draft, draft]} readOnly idPrefix="preview-" untitledLabel="New custom field" />);
    expect(groups(preview.container).map((g) => g.querySelector("label").textContent)).toEqual(["New custom field", "New custom field"]);
    // Two empty drafts still get distinct ids, so each label points at its own input.
    expect(groups(preview.container).map((g) => g.querySelector("input").id)).toEqual(["preview-0", "preview-1"]);
    preview.unmount();

    // Same for two drafts that share a (not yet unique) name.
    const dup = render(<IdentifierFormFields fields={[custom, custom]} readOnly idPrefix="preview-" />);
    expect(groups(dup.container).map((g) => g.querySelector("input").id)).toEqual(["preview-0", "preview-1"]);
    dup.unmount();

    // The participant form keeps the field name as the id.
    const named = render(<IdentifierFormFields fields={[custom]} />);
    expect(named.container.querySelector("input").id).toBe("diagnosis_code");
    named.unmount();

    const form = render(<IdentifierFormFields fields={[draft]} />);
    expect(form.container.querySelector("label").textContent).toBe("");
  });
});
