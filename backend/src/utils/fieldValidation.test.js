import { describe, it, expect } from "vitest";
import { isValidSiteName, customSpeechTextsError, CUSTOM_SPEECH_LIMITS } from "./fieldValidation.js";

describe("isValidSiteName (F-008: free text, 1-64 characters)", () => {
  it.each([
    "Olomouc University Hospital",
    "Fakultní nemocnice Brno",
    "Paris",
    "a",
    "x".repeat(64),
    "  padded  ",
    "Klinika č. 3 (dětská)",
  ])("accepts %j", (name) => {
    expect(isValidSiteName(name)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["65 characters", "x".repeat(65)],
    ["65 after trimming only counts the trimmed text", "x".repeat(65) + "  "],
    ["null", null],
    ["undefined", undefined],
    ["a number", 123],
  ])("rejects %s", (_label, name) => {
    expect(isValidSiteName(name)).toBe(false);
  });

  it("trims before measuring", () => {
    expect(isValidSiteName(` ${"x".repeat(64)} `)).toBe(true);
  });

});

describe("customSpeechTextsError (customSpeech params.texts)", () => {
  it("accepts absent, empty and partially filled texts", () => {
    for (const t of [undefined, null, {}, { en: { title: "T", instructions: ["<b>a</b>", ""] } }, { cs: { title: "" } }, { de: { instructions: [] } }, { en: null }, { "pt-BR": { title: "x", instructions: null } }]) {
      expect(customSpeechTextsError(t), JSON.stringify(t)).toBeNull();
    }
  });
  it("rejects malformed shapes", () => {
    for (const t of ["x", [], 1, { EN: {} }, { "../x": {} }, { en: "title" }, { en: [] }, { en: { title: 3 } }, { en: { instructions: "a" } }, { en: { instructions: ["a", 2] } }]) {
      expect(customSpeechTextsError(t), JSON.stringify(t)).toEqual(expect.any(String));
    }
  });
  it("bounds languages, title, card count and card length", () => {
    const L = CUSTOM_SPEECH_LIMITS;
    expect(customSpeechTextsError({ en: { title: "x".repeat(L.title) } })).toBeNull();
    expect(customSpeechTextsError({ en: { title: "x".repeat(L.title + 1) } })).toMatch(/title/);
    expect(customSpeechTextsError({ en: { instructions: Array(L.cards + 1).fill("a") } })).toMatch(/cards/);
    expect(customSpeechTextsError({ en: { instructions: ["x".repeat(L.card + 1)] } })).toMatch(/instructions\[0\]/);
    const many = Object.fromEntries(Array.from({ length: L.languages + 1 }, (_, i) => [`l${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, {}]));
    expect(customSpeechTextsError(many)).toMatch(/languages/);
  });
});
