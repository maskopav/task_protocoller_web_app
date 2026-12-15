import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setParticipantToken, participantTokenHeader } from "./participantToken";
import { trackProgress, markSessionCompleted, updateSessionIdentifiers } from "./sessions";
import { saveTaskResult } from "./taskResults";
import { getBookingLink } from "./booking";
import { uploadRecording, uploadMicCheck } from "./recordings";

// The backend refuses participant-side writes that don't carry the token
// from the participant's own link (backend middleware/participantSessionAuth.js).
// These check that every helper making such a write actually sends it.

const okResponse = () => ({ ok: true, json: async () => ({ success: true }), text: async () => "" });

const sentToken = (callIndex = 0) => globalThis.fetch.mock.calls[callIndex][1]?.headers?.["X-Participant-Token"];

describe("participantTokenHeader", () => {
  beforeEach(() => setParticipantToken(null));

  it("is empty before a participant link has been loaded", () => {
    expect(participantTokenHeader()).toEqual({});
  });

  it("returns the loaded link's token", () => {
    setParticipantToken("link-token");
    expect(participantTokenHeader()).toEqual({ "X-Participant-Token": "link-token" });
  });

  it("uses an explicitly passed token over the loaded one", () => {
    setParticipantToken("link-token");
    expect(participantTokenHeader("queued-token")).toEqual({ "X-Participant-Token": "queued-token" });
  });
});

describe("participant write helpers send the token", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okResponse()));
    setParticipantToken("link-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setParticipantToken(null);
  });

  it("trackProgress", () => {
    trackProgress(5, { action: "task_opened" });
    expect(sentToken()).toBe("link-token");
  });

  it("markSessionCompleted", async () => {
    await markSessionCompleted(5);
    expect(sentToken()).toBe("link-token");
  });

  it("saveTaskResult", async () => {
    await saveTaskResult({ sessionId: 5, protocolTaskId: 1, payload: {} });
    expect(sentToken()).toBe("link-token");
  });

  it("getBookingLink", async () => {
    await getBookingLink(5);
    expect(sentToken()).toBe("link-token");
  });

  it("updateSessionIdentifiers, with the token it is given", async () => {
    await updateSessionIdentifiers(5, { year: 1950 }, "identifiers-token");
    expect(sentToken()).toBe("identifiers-token");
  });

  it("updateSessionIdentifiers, falling back to the loaded link's token", async () => {
    await updateSessionIdentifiers(5, { year: 1950 });
    expect(sentToken()).toBe("link-token");
  });

  it("uploadRecording, with the queued recording's own token", async () => {
    const blob = new Blob(["x"], { type: "audio/flac" });
    await uploadRecording(blob, { token: "recorded-with-token", sessionId: 5, taskOrder: 1, repeatIndex: 1 });
    expect(sentToken()).toBe("recorded-with-token");
  });

  it("uploadMicCheck, with the queued recording's own token", async () => {
    const blob = new Blob(["x"], { type: "audio/flac" });
    await uploadMicCheck(blob, { token: "recorded-with-token", sessionId: 5, speechSegments: [] });
    expect(sentToken()).toBe("recorded-with-token");
  });
});
