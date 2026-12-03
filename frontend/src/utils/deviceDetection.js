// src/utils/deviceDetection.js
//
// Is the participant on a smartphone? Decided from how the screen is used,
// not from the user agent, which "desktop site" mode and iPads fake:
//
//   main input is not a finger (mouse, touchpad)        -> computer
//   finger, screen's shorter side < 600 CSS px          -> phone
//   finger, screen's shorter side >= 600 CSS px         -> tablet
//
// 600 px is Android's own phone/tablet line. Cases these rules get wrong (an
// unfolded foldable reads as a tablet, Samsung DeX as a computer) are why the
// participant may continue anyway. desktopSite = a phone whose user agent
// says computer ("desktop site" mode on); logged only.

const MOBILE_UA = /Mobi|iPhone|iPod|Android/i;

function browserEnv() {
  return {
    matches: (query) => !!window.matchMedia?.(query).matches,
    screenWidth: window.screen?.width ?? 0,
    screenHeight: window.screen?.height ?? 0,
    viewportWidth: window.innerWidth,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    userAgent: navigator.userAgent ?? "",
  };
}

// `env` is only passed by tests. The result is flat, ready for a log event.
export function detectDevice(env = browserEnv()) {
  const pointer = ["coarse", "fine", "none"].find((v) => env.matches(`(pointer: ${v})`)) ?? "unknown";
  const uaMobile = MOBILE_UA.test(env.userAgent);
  // Browsers too old for the pointer media feature: touch support counts
  const finger = pointer === "unknown" ? env.maxTouchPoints > 0 || uaMobile : pointer === "coarse";
  const screenShortSide = Math.min(env.screenWidth, env.screenHeight);
  const kind = !finger ? "computer" : screenShortSide < 600 ? "phone" : "tablet";

  return {
    kind,
    desktopSite: kind === "phone" && !uaMobile,
    pointer,
    maxTouchPoints: env.maxTouchPoints,
    screenShortSide,
    viewportWidth: env.viewportWidth, // wider than the screen if laid out as for a computer
    uaMobile,
  };
}
