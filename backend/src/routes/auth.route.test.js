import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// Route-level guard for POST /auth/setup-profile. Unlike the other route
// tests, requireAuth is NOT mocked here: the point is to prove the real
// middleware sits in front of this route, and that the account it changes
// comes from the verified login token, not from a userId in the body.

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  process.env.JWT_EXPIRES_IN = "8h";
});

vi.mock("../db/queryHelper.js", () => ({
  executeQuery: vi.fn(),
  executeTransaction: vi.fn(),
}));

vi.mock("bcrypt", () => ({
  default: { compare: vi.fn(), hash: vi.fn().mockResolvedValue("new-hash") },
}));

vi.mock("../utils/logger.js", () => ({
  logToFile: vi.fn(),
}));

const { executeQuery } = await import("../db/queryHelper.js");
const { signAdminToken } = await import("../utils/jwt.js");
const { default: router } = await import("./auth.js");

// Mirrors server.js's mount: app.use("/auth", authRouter).
function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/auth", router);
  return app;
}

const updateCalls = () =>
  executeQuery.mock.calls.filter(([sql]) => /UPDATE\s+users/i.test(sql));

describe("POST /auth/setup-profile", () => {
  beforeEach(() => {
    executeQuery.mockReset();
  });

  it("rejects a request with no login token and never touches the users table", async () => {
    const res = await request(buildApp())
      .post("/auth/setup-profile")
      .send({ userId: 1, fullName: "Attacker", password: "attacker-pass" });

    expect(res.status).toBe(401);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("rejects a forged token", async () => {
    const res = await request(buildApp())
      .post("/auth/setup-profile")
      .set("Authorization", "Bearer not-a-real-token")
      .send({ userId: 1, fullName: "Attacker", password: "attacker-pass" });

    expect(res.status).toBe(401);
    expect(updateCalls()).toHaveLength(0);
  });

  it("with a valid token for user 7, updates user 7 even if the body names user 1", async () => {
    // 1st query: requireAuth's is-the-account-still-active check.
    executeQuery.mockResolvedValueOnce([{ is_active: 1, role: "admin" }]);
    // 2nd query: the controller's UPDATE.
    executeQuery.mockResolvedValueOnce({ affectedRows: 1 });

    const token = signAdminToken({ id: 7, email: "new-admin@test.com", role: "admin", role_id: 2 });
    const res = await request(buildApp())
      .post("/auth/setup-profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ userId: 1, fullName: "New Admin", password: "long-enough-pw" });

    expect(res.status).toBe(200);
    const updates = updateCalls();
    expect(updates).toHaveLength(1);
    const [, params] = updates[0];
    expect(params[params.length - 1]).toBe(7);
  });
});

// Participants are created only by admins; public self sign-up was removed.
describe("POST /auth/signup", () => {
  it("no longer exists and creates nothing", async () => {
    executeQuery.mockReset();

    const res = await request(buildApp())
      .post("/auth/signup")
      .send({ projectToken: "pt", full_name: "Anyone", email: "anyone@test.com" });

    expect(res.status).toBe(404);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
