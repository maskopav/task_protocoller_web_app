import { describe, it, expect } from "vitest";
import { detectDevice } from "./deviceDetection";

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  linuxDesktop: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
};

// A fake browser: `pointer` is what (pointer: …) matches, null = unsupported
const env = ({ pointer, width, height, touch = 0, ua }) => ({
  matches: (q) => q === `(pointer: ${pointer})`,
  screenWidth: width,
  screenHeight: height,
  viewportWidth: width,
  maxTouchPoints: touch,
  userAgent: ua,
});
const kindOf = (e) => detectDevice(env(e)).kind;

describe("detectDevice", () => {
  it("phones, also in landscape", () => {
    expect(kindOf({ pointer: "coarse", width: 390, height: 844, touch: 5, ua: UA.iphone })).toBe("phone");
    expect(kindOf({ pointer: "coarse", width: 915, height: 412, touch: 5, ua: UA.android })).toBe("phone");
  });

  it("a phone in desktop-site mode is still a phone, flagged desktopSite", () => {
    for (const ua of [UA.linuxDesktop, UA.mac]) {
      expect(detectDevice(env({ pointer: "coarse", width: 412, height: 915, touch: 5, ua })))
        .toMatchObject({ kind: "phone", desktopSite: true });
    }
    expect(detectDevice(env({ pointer: "coarse", width: 390, height: 844, ua: UA.iphone })).desktopSite).toBe(false);
  });

  it("tablets: iPads (which claim to be Macs) and Android tablets like S619", () => {
    expect(detectDevice(env({ pointer: "coarse", width: 820, height: 1180, touch: 5, ua: UA.mac })))
      .toMatchObject({ kind: "tablet", desktopSite: false });
    expect(kindOf({ pointer: "coarse", width: 800, height: 1340, touch: 10, ua: UA.linuxDesktop })).toBe("tablet");
  });

  it("600 px short side is the first tablet width", () => {
    expect(kindOf({ pointer: "coarse", width: 599, height: 960, ua: UA.android })).toBe("phone");
    expect(kindOf({ pointer: "coarse", width: 600, height: 960, ua: UA.android })).toBe("tablet");
  });

  it("mouse or touchpad means a computer, whatever the screen", () => {
    expect(kindOf({ pointer: "fine", width: 1920, height: 1080, ua: UA.windows })).toBe("computer");
    expect(kindOf({ pointer: "fine", width: 1536, height: 864, touch: 10, ua: UA.windows })).toBe("computer"); // touchscreen laptop
    expect(kindOf({ pointer: "fine", width: 400, height: 700, ua: UA.windows })).toBe("computer");
  });

  it("browsers without the pointer media feature fall back to touch support", () => {
    const phone = detectDevice(env({ pointer: null, width: 360, height: 640, touch: 5, ua: UA.android }));
    expect(phone).toMatchObject({ kind: "phone", pointer: "unknown" });
    expect(kindOf({ pointer: null, width: 1366, height: 768, ua: UA.windows })).toBe("computer");
  });
});
