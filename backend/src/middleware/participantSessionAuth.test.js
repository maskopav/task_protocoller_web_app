import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../db/queryHelper.js", () => ({
  executeQuery: vi.fn(),
}));

vi.mock("../utils/logger.js", () => ({
  logToFile: vi.fn(),
}));

const { executeQuery } = await import("../db/queryHelper.js");
const { requireParticipantSession, sessionIdFromBody, sessionIdFromParams } = await import(
  "./participantSessionAuth.js"
);

const makeRes = () => {
  const res = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const makeReq = ({ headers = {}, body = {}, params = {} } = {}) => ({
  get: (name) => headers[name.toLowerCase()],
  body,
  params,
  originalUrl: "/test",
});

async function run(middleware, req) {
  const res = makeRes();
  const next = vi.fn();
  await middleware(req, res, next);
  return { res, next };
}

describe("requireParticipantSession", () => {
  const fromBody = requireParticipantSession(sessionIdFromBody);
  const fromParams = requireParticipantSession(sessionIdFromParams);

  beforeEach(() => {
    executeQuery.mockReset();
  });

  it("lets the request through when the session belongs to the token's participant", async () => {
    executeQuery.mockResolvedValueOnce([{ id: 5 }]);
    const req = makeReq({ headers: { "x-participant-token": "tok" }, body: { sessionId: 5 } });

    const { res, next } = await run(fromBody, req);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
    expect(req.participantSession).toEqual({ id: 5 });
    expect(executeQuery.mock.calls[0][1]).toEqual([5, "tok"]);
  });

  it("reads the session id from the URL for /sessions/:id/... routes", async () => {
    executeQuery.mockResolvedValueOnce([{ id: 12 }]);
    const req = makeReq({ headers: { "x-participant-token": "tok" }, params: { id: "12" } });

    const { next } = await run(fromParams, req);

    expect(next).toHaveBeenCalledOnce();
    expect(executeQuery.mock.calls[0][1]).toEqual([12, "tok"]);
  });

  it("accepts the token from a multipart/JSON body field when there is no header", async () => {
    executeQuery.mockResolvedValueOnce([{ id: 5 }]);
    const req = makeReq({ body: { sessionId: "5", token: "body-tok" } });

    const { next } = await run(fromBody, req);

    expect(next).toHaveBeenCalledOnce();
    expect(executeQuery.mock.calls[0][1]).toEqual([5, "body-tok"]);
  });

  it("prefers the header over a body token", async () => {
    executeQuery.mockResolvedValueOnce([{ id: 5 }]);
    const req = makeReq({
      headers: { "x-participant-token": "header-tok" },
      body: { sessionId: 5, token: "body-tok" },
    });

    await run(fromBody, req);

    expect(executeQuery.mock.calls[0][1]).toEqual([5, "header-tok"]);
  });

  it("returns 401 without touching the DB when no token is sent", async () => {
    const { res, next } = await run(fromBody, makeReq({ body: { sessionId: 5 } }));

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    ["text after the digits", "5abc"],
    ["a path", "5/../../x"],
    ["negative", "-1"],
    ["empty", ""],
  ])("returns 400 for a %s session id, before any DB lookup", async (_label, sessionId) => {
    const req = makeReq({ headers: { "x-participant-token": "tok" }, body: { sessionId } });

    const { res, next } = await run(fromBody, req);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("returns 403 when the session belongs to someone else (or doesn't exist)", async () => {
    executeQuery.mockResolvedValueOnce([]);
    const req = makeReq({ headers: { "x-participant-token": "tok" }, body: { sessionId: 99 } });

    const { res, next } = await run(fromBody, req);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
    expect(req.participantSession).toBeUndefined();
  });

  it("fails closed with 500 when the DB check itself fails", async () => {
    executeQuery.mockRejectedValueOnce(new Error("connection lost"));
    const req = makeReq({ headers: { "x-participant-token": "tok" }, body: { sessionId: 5 } });

    const { res, next } = await run(fromBody, req);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(next).not.toHaveBeenCalled();
  });
});
