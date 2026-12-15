import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// Route-level guard: every participant-side write route must run the real
// requireParticipantSession check before its controller. Controllers are
// stubbed (they only report that they were reached); the middleware and the
// routers are the real ones, mounted the way server.js mounts them.

vi.mock("../db/queryHelper.js", () => ({
  executeQuery: vi.fn(),
  executeTransaction: vi.fn(),
}));

vi.mock("../utils/logger.js", () => ({
  logToFile: vi.fn(),
}));

const reached = (name) => (req, res) => res.json({ reached: name });

vi.mock("../controllers/sessionController.js", () => ({
  initSession: reached("initSession"),
  updateProgress: reached("updateProgress"),
  updateSessionIdentifiers: reached("updateSessionIdentifiers"),
}));
vi.mock("../controllers/bookingController.js", () => ({
  getBookingLink: reached("getBookingLink"),
}));
vi.mock("../controllers/taskResultController.js", () => ({
  saveTaskResult: reached("saveTaskResult"),
}));
vi.mock("../controllers/recordingController.js", () => ({
  uploadRecording: reached("uploadRecording"),
  uploadMicCheck: reached("uploadMicCheck"),
}));

const { executeQuery } = await import("../db/queryHelper.js");
const { default: sessionsRouter } = await import("./sessions.js");
const { default: taskResultsRouter } = await import("./taskResults.js");
const { default: recordingsRouter } = await import("./recordings.js");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/sessions", sessionsRouter);
  app.use("/task-results", taskResultsRouter);
  app.use("/recordings", recordingsRouter);
  return app;
}

const AUDIO = Buffer.from("fLaC-not-really-audio");

// Each entry sends a request for session 5, with or without a token header.
const ROUTES = [
  {
    name: "POST /sessions/progress",
    controller: "updateProgress",
    send: (agent) => agent.post("/sessions/progress").send({ sessionId: 5, event: { action: "x" } }),
  },
  {
    name: "PUT /sessions/:id/identifiers",
    controller: "updateSessionIdentifiers",
    send: (agent) => agent.put("/sessions/5/identifiers").send({ identifiers: { year: 1950 } }),
  },
  {
    name: "GET /sessions/:id/booking-link",
    controller: "getBookingLink",
    send: (agent) => agent.get("/sessions/5/booking-link"),
  },
  {
    name: "POST /task-results/save",
    controller: "saveTaskResult",
    send: (agent) => agent.post("/task-results/save").send({ sessionId: 5, protocolTaskId: 1, payload: {} }),
  },
  {
    name: "POST /recordings/upload",
    controller: "uploadRecording",
    send: (agent) => agent.post("/recordings/upload").field("sessionId", "5").attach("audio", AUDIO, "rec.flac"),
  },
  {
    name: "POST /recordings/mic-check",
    controller: "uploadMicCheck",
    send: (agent) => agent.post("/recordings/mic-check").field("sessionId", "5").attach("audio", AUDIO, "mic.flac"),
  },
];

// supertest builds the request lazily, so the header can be set after the body.
const withToken = (req, token) => (token ? req.set("X-Participant-Token", token) : req);

describe("participant write routes require the session's own token", () => {
  beforeEach(() => {
    executeQuery.mockReset();
  });

  for (const route of ROUTES) {
    describe(route.name, () => {
      it("rejects a request with no participant token", async () => {
        const res = await route.send(request(buildApp()));

        expect(res.status).toBe(401);
        expect(res.body.reached).toBeUndefined();
      });

      it("rejects a token that doesn't own the session", async () => {
        executeQuery.mockResolvedValueOnce([]);

        const res = await withToken(route.send(request(buildApp())), "someone-elses-token");

        expect(res.status).toBe(403);
        expect(res.body.reached).toBeUndefined();
      });

      it("reaches the controller with the session's own token", async () => {
        executeQuery.mockResolvedValueOnce([{ id: 5 }]);

        const res = await withToken(route.send(request(buildApp())), "own-token");

        expect(res.status).toBe(200);
        expect(res.body.reached).toBe(route.controller);
        expect(executeQuery.mock.calls[0][1]).toEqual([5, "own-token"]);
      });
    });
  }

  it("still accepts a recording whose token arrives only as a multipart field (older frontend build)", async () => {
    executeQuery.mockResolvedValueOnce([{ id: 5 }]);

    const res = await request(buildApp())
      .post("/recordings/upload")
      .field("sessionId", "5")
      .field("token", "own-token")
      .attach("audio", AUDIO, "rec.flac");

    expect(res.status).toBe(200);
    expect(res.body.reached).toBe("uploadRecording");
  });

  it("leaves POST /sessions/init open -- it checks the token itself", async () => {
    const res = await request(buildApp()).post("/sessions/init").send({ token: "t", taskOrder: [] });

    expect(res.status).toBe(200);
    expect(res.body.reached).toBe("initSession");
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
