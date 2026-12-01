// @vitest-environment jsdom
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }),
  Trans: ({ children }) => <>{children}</>,
}));

const { default: SDMTTask } = await import("./SDMTTask");
const { ConfirmDialogContext } = await import("../ConfirmDialog/ConfirmDialogContext");

const confirm = vi.fn().mockResolvedValue(true);

function renderTask(props = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root;
  return {
    container,
    async mount() {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <ConfirmDialogContext.Provider value={{ confirm }}>
            <SDMTTask taskParams={{ duration: 90 }} onComplete={vi.fn()} audioGuideEnabled={false} {...props} />
          </ConfirmDialogContext.Provider>
        );
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

// jsdom has no AudioContext; SDMTTask constructs one on Start to unlock
// audio playback on iOS/Safari.
class FakeAudioContext {
  constructor() {
    this.state = "running";
  }
  resume() {}
}

// jsdom never fetches images, so onload/onerror would never fire. This fake
// settles each preload per `imageOutcome` ("load" | "error" | "pending").
let imageOutcome = "load";
const OriginalImage = window.Image;
class FakeImage {
  set src(value) {
    this._src = value;
    if (imageOutcome === "load") this.onload?.();
    if (imageOutcome === "error") this.onerror?.(new Error("failed"));
  }
  get src() {
    return this._src;
  }
}

describe("SDMTTask — reload/resume behavior", () => {
  beforeEach(() => {
    window.AudioContext = FakeAudioContext;
    window.Image = FakeImage;
    imageOutcome = "load";
    confirm.mockClear().mockResolvedValue(true);
  });

  afterEach(() => {
    window.Image = OriginalImage;
    vi.restoreAllMocks();
  });

  it("shows the one-time demo dialog and the instructions/Start screen on mount", async () => {
    const t = await (async () => {
      const r = renderTask();
      await r.mount();
      return r;
    })();

    expect(confirm).toHaveBeenCalledTimes(1); // the demo dialog
    expect(t.container.querySelector(".btn-start")).toBeTruthy();

    t.unmount();
  });

  it("a reload during an active run drops the participant back to the instructions screen and re-shows the demo dialog", async () => {
    const t1 = renderTask();
    await t1.mount();
    expect(confirm).toHaveBeenCalledTimes(1);

    act(() => t1.container.querySelector(".btn-start").click());
    // Now mid-run: the timer is ticking and taps would be getting recorded,
    // none of which is persisted anywhere (see useSDMTLogic.test.jsx).
    expect(t1.container.querySelector(".sdmt-timer")).toBeTruthy();
    t1.unmount();

    // Simulate a reload: onComplete never fired, so taskIndex never
    // advanced. SDMTTask/useSDMTLogic remount fresh via key={taskIndex};
    // `demoShownRef` is a plain ref, reset to false on the new instance.
    confirm.mockClear();
    const t2 = renderTask();
    await t2.mount();

    expect(confirm).toHaveBeenCalledTimes(1); // demo dialog shown again, not skipped
    expect(t2.container.querySelector(".btn-start")).toBeTruthy(); // back at instructions, not mid-run
    expect(t2.container.querySelector(".sdmt-timer")).toBeFalsy();

    t2.unmount();
  });
});

describe("SDMTTask — taps outside the number keypad", () => {
  beforeEach(() => {
    window.AudioContext = FakeAudioContext;
    window.Image = FakeImage;
    imageOutcome = "load";
    confirm.mockClear().mockResolvedValue(true);
  });

  afterEach(() => {
    window.Image = OriginalImage;
    vi.useRealTimers();
  });

  const tap = (el) => act(() => el.dispatchEvent(new Event("pointerdown", { bubbles: true })));

  it("logs taps that miss the number buttons during a run, with where they landed", async () => {
    const onLogEvent = vi.fn();
    const t = renderTask({ onLogEvent });
    await t.mount();

    tap(document.body); // not running yet
    expect(onLogEvent).not.toHaveBeenCalled();

    vi.useFakeTimers();
    act(() => t.container.querySelector(".btn-start").click());
    tap(document.body); // during the 200 ms blank before the first symbol
    act(() => vi.advanceTimersByTime(200)); // first symbol appears

    tap(t.container.querySelector('.sdmt-key-item[data-digit="3"] img'));
    const numberBtn = t.container.querySelector(".sdmt-keypad-btn");
    tap(numberBtn); // a real answer, recorded by the result instead
    act(() => numberBtn.click());
    tap(document.body);

    expect(onLogEvent.mock.calls).toEqual([
      ["sdmt_off_keypad_tap", { area: "other", shownSymbol: null }],
      ["sdmt_off_keypad_tap", { area: "reference_key", keyDigit: 3, shownSymbol: expect.any(Number) }],
      ["sdmt_off_keypad_tap", { area: "other", shownSymbol: null }], // blank again after the answer
    ]);

    t.unmount();
  });
});

describe("SDMTTask — symbol preloading gate", () => {
  beforeEach(() => {
    window.AudioContext = FakeAudioContext;
    window.Image = FakeImage;
    confirm.mockClear().mockResolvedValue(true);
  });

  afterEach(() => {
    window.Image = OriginalImage;
  });

  it("keeps Start disabled (no timer, no recording) until all symbol images have loaded", async () => {
    imageOutcome = "pending";
    const onTaskActiveChange = vi.fn();
    const t = renderTask({ onTaskActiveChange });
    await t.mount();

    const start = t.container.querySelector(".btn-start");
    expect(start.disabled).toBe(true);
    expect(start.textContent).toBe("sdmt.loadingSymbols");

    act(() => start.click());
    expect(t.container.querySelector(".sdmt-timer")).toBeFalsy();
    expect(onTaskActiveChange).not.toHaveBeenCalledWith(true);

    t.unmount();
  });

  it("enables Start once images are loaded", async () => {
    imageOutcome = "load";
    const t = renderTask();
    await t.mount();

    const start = t.container.querySelector(".btn-start");
    expect(start.disabled).toBe(false);
    expect(start.textContent).toBe("sdmt.start");

    t.unmount();
  });

  it("offers a retry when an image fails, and enables Start after a successful retry", async () => {
    imageOutcome = "error";
    const t = renderTask();
    await t.mount();

    const retry = t.container.querySelector(".btn-start");
    expect(retry.textContent).toBe("sdmt.retryLoading");

    imageOutcome = "load";
    await act(async () => retry.click());

    const start = t.container.querySelector(".btn-start");
    expect(start.disabled).toBe(false);
    expect(start.textContent).toBe("sdmt.start");

    t.unmount();
  });
});
