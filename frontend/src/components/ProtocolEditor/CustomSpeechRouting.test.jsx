// @vitest-environment jsdom
// The editor opens the custom speech dialog (not the generic TaskModal) on add and on edit.
import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import i18n from "../../i18n";
import { render, click, act } from "../ui/renderUtil.jsx";
import { ConfirmDialogProvider, ToastProvider } from "../ui";

vi.mock("../../context/MappingContext", () => ({
  useMappings: () => ({ mappings: { protocols: [], tasks: [], languages: [] }, loading: false, error: null }),
}));
vi.mock("../../hooks/useProtocolManager", () => ({ useProtocolManager: () => ({ saveNewProtocol: vi.fn() }) }));

const { ProtocolEditor } = await import("./ProtocolEditor");

beforeAll(async () => { await i18n.changeLanguage("en"); });
afterEach(() => { document.body.innerHTML = ""; });

const $ = (sel) => document.body.querySelector(sel);

function mount(protocol) {
  return render(
    <ToastProvider>
      <ConfirmDialogProvider>
        <ProtocolEditor projectId={1} study={{ project_id: 1, project_name: "S" }} protocol={protocol} isDraft />
      </ConfirmDialogProvider>
    </ToastProvider>,
  );
}

describe("ProtocolEditor routes customSpeech to its own dialog", () => {
  it("add → CustomSpeechModal with the protocol's languages; save → titled row; edit → same dialog", () => {
    mount({ name: "P", language: ["cs", "en"], required_identifiers: [] });
    click($('[data-testid="task-option-customSpeech"] .ui-icon-btn'));
    expect($('[data-testid="custom-speech-modal"]')).not.toBeNull();
    expect([...document.querySelectorAll('[role="tab"]')].map((b) => b.textContent.replace("!", ""))).toEqual(["CS", "EN"]);
    expect($('[data-testid="csm-tab-cs"]').getAttribute("aria-selected")).toBe("true");

    const title = $('[data-testid="csm-title"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(title, "Přečtěte větu");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click($('[data-testid="modal-save"]'));
    expect($('[data-testid="custom-speech-modal"]')).toBeNull();
    const row = $('[data-testid="protocol-tasks"] .pe-task-title');
    expect(row.textContent).toContain("Přečtěte větu");

    click($('[data-testid="task-edit-0"]'));
    expect($('[data-testid="custom-speech-modal"]')).not.toBeNull();
    expect($('[data-testid="csm-title"]').value).toBe("Přečtěte větu");
    expect(document.body.textContent).not.toContain("[object Object]");
  });
});
