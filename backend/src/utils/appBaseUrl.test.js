import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./logger.js", () => ({ logToFile: vi.fn() }));

const { getAppBaseUrl } = await import("./appBaseUrl.js");
const { logToFile } = await import("./logger.js");

describe("getAppBaseUrl", () => {
  const original = process.env.APP_BASE_URL;
  afterEach(() => {
    if (original === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = original;
    logToFile.mockClear();
  });

  it("returns the configured URL without a trailing slash", () => {
    process.env.APP_BASE_URL = "https://example.org/";
    expect(getAppBaseUrl()).toBe("https://example.org");
  });

  it("keeps a sub-path, so the app can live below the domain root", () => {
    process.env.APP_BASE_URL = " https://example.org/test/dist/ ";
    expect(getAppBaseUrl()).toBe("https://example.org/test/dist");
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["missing the scheme", "example.org"],
    ["not http(s)", "javascript:alert(1)"],
  ])("returns null and logs an error when it is %s", (_label, value) => {
    if (value === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = value;

    expect(getAppBaseUrl()).toBeNull();
    expect(logToFile).toHaveBeenCalledWith("ERROR", expect.stringContaining("APP_BASE_URL"), expect.any(Object));
  });
});
