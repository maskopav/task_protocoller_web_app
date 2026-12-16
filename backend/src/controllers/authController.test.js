import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret';
  process.env.JWT_EXPIRES_IN = '8h';
});

vi.mock('../db/queryHelper.js', () => ({
  executeQuery: vi.fn(),
  executeTransaction: vi.fn(),
}));

vi.mock('bcrypt', () => ({
  default: { compare: vi.fn(), hash: vi.fn() },
}));

// Keep test runs out of the real logs/system_log.txt.
vi.mock('../utils/logger.js', () => ({
  logToFile: vi.fn(),
}));

vi.mock('../utils/emailService.js', () => ({
  sendParticipantCredentials: vi.fn().mockResolvedValue(true),
  sendPasswordResetEmail: vi.fn().mockResolvedValue(true),
}));

const { executeQuery, executeTransaction } = await import('../db/queryHelper.js');
const bcrypt = (await import('bcrypt')).default;
const { sendParticipantCredentials, sendPasswordResetEmail } = await import('../utils/emailService.js');
const { adminLogin, setupAdminProfile, participantSignup, forgotPassword, adminForgotPassword } =
  await import('./authController.js');
const { verifyAdminToken } = await import('../utils/jwt.js');

const makeRes = () => {
  const res = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const dbUser = {
  id: 3,
  email: 'master@test.com',
  password_hash: 'hashed',
  full_name: 'Master User',
  role_id: 1,
  role: 'master',
  is_active: 1,
  must_change_password: 0,
};

describe('adminLogin', () => {
  beforeEach(() => {
    executeQuery.mockReset();
    bcrypt.compare.mockReset();
  });

  it('returns a user object and a token that verifies as that user on success', async () => {
    executeQuery.mockResolvedValueOnce([dbUser]);
    bcrypt.compare.mockResolvedValueOnce(true);

    const req = { body: { email: dbUser.email, password: 'correct-password' } };
    const res = makeRes();

    await adminLogin(req, res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledOnce();

    const payload = res.json.mock.calls[0][0];
    expect(payload.success).toBe(true);
    expect(payload.user).toMatchObject({ id: dbUser.id, email: dbUser.email, role: 'master' });
    expect(typeof payload.token).toBe('string');

    const decoded = verifyAdminToken(payload.token);
    expect(decoded).toMatchObject({ id: dbUser.id, email: dbUser.email, role: 'master', role_id: 1 });
  });

  it('returns 401 and no token for a wrong password', async () => {
    executeQuery.mockResolvedValueOnce([dbUser]);
    bcrypt.compare.mockResolvedValueOnce(false);

    const req = { body: { email: dbUser.email, password: 'wrong-password' } };
    const res = makeRes();

    await adminLogin(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    const payload = res.json.mock.calls[0][0];
    expect(payload.token).toBeUndefined();
  });

  it('returns 401 and no token when the email does not exist', async () => {
    executeQuery.mockResolvedValueOnce([]);

    const req = { body: { email: 'nobody@test.com', password: 'whatever' } };
    const res = makeRes();

    await adminLogin(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(bcrypt.compare).not.toHaveBeenCalled();
    const payload = res.json.mock.calls[0][0];
    expect(payload.token).toBeUndefined();
  });

  it('returns 403 and no token for a deactivated account, without checking the password', async () => {
    executeQuery.mockResolvedValueOnce([{ ...dbUser, is_active: 0 }]);

    const req = { body: { email: dbUser.email, password: 'correct-password' } };
    const res = makeRes();

    await adminLogin(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(bcrypt.compare).not.toHaveBeenCalled();
    const payload = res.json.mock.calls[0][0];
    expect(payload.token).toBeUndefined();
  });
});

describe('setupAdminProfile', () => {
  beforeEach(() => {
    executeQuery.mockReset();
    bcrypt.hash.mockReset();
    bcrypt.hash.mockResolvedValue('new-hash');
  });

  // req.admin is what requireAuth sets from the verified login token.
  const makeReq = (body, adminId = 7) => ({ admin: { id: adminId, role: 'admin' }, body });

  it('updates the account from the login token, ignoring a userId in the body', async () => {
    executeQuery.mockResolvedValueOnce({ affectedRows: 1 });

    const req = makeReq({ userId: 1, fullName: 'New Admin', password: 'long-enough-pw' });
    const res = makeRes();

    await setupAdminProfile(req, res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(executeQuery).toHaveBeenCalledOnce();
    const [sql, params] = executeQuery.mock.calls[0];
    expect(params).toEqual(['New Admin', 'new-hash', 7]);
    expect(params).not.toContain(1);
    expect(sql).toMatch(/must_change_password = 1/);
  });

  it('returns 409 and changes nothing once the account has already finished setup', async () => {
    executeQuery.mockResolvedValueOnce({ affectedRows: 0 });

    const req = makeReq({ fullName: 'Admin', password: 'long-enough-pw' });
    const res = makeRes();

    await setupAdminProfile(req, res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].success).toBeUndefined();
  });

  it.each([
    ['too short', 'short'],
    ['missing', undefined],
    ['not a string', 12345678],
  ])('returns 400 without touching the DB when the password is %s', async (_label, password) => {
    const req = makeReq({ fullName: 'Admin', password });
    const res = makeRes();

    await setupAdminProfile(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(bcrypt.hash).not.toHaveBeenCalled();
    expect(executeQuery).not.toHaveBeenCalled();
  });
});

// Email links must come from APP_BASE_URL, never from the request's
// Referer/Origin headers: whoever sends the request controls those, and could
// otherwise have a genuine reset email carry a link (and token) to their site.
describe('email links', () => {
  const FORGED = { referer: 'https://evil.example/', origin: 'https://evil.example' };
  const originalBaseUrl = process.env.APP_BASE_URL;

  beforeEach(() => {
    process.env.APP_BASE_URL = 'https://app.example.org/';
    executeQuery.mockReset();
    executeTransaction.mockReset();
    sendParticipantCredentials.mockClear();
    sendPasswordResetEmail.mockClear();
    bcrypt.hash.mockResolvedValue('hash');
  });
  afterEach(() => {
    if (originalBaseUrl === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = originalBaseUrl;
  });

  it('participant reset link uses APP_BASE_URL, ignoring a forged Referer', async () => {
    executeQuery
      .mockResolvedValueOnce([{ id: 2 }]) // participant lookup by email
      .mockResolvedValueOnce({}); // store reset token
    const req = { headers: FORGED, body: { email: 'p@test.com', protocolToken: 'abc123', lang: 'cs' } };
    const res = makeRes();

    await forgotPassword(req, res);

    expect(res.status).not.toHaveBeenCalled();
    const [to, link, protocolToken] = sendPasswordResetEmail.mock.calls[0];
    expect(to).toBe('p@test.com');
    expect(link).toMatch(/^https:\/\/app\.example\.org\/#\/reset-password\/[0-9a-f]{64}$/);
    expect(protocolToken).toBe('abc123');
  });

  it('admin reset link uses APP_BASE_URL, ignoring a forged Referer', async () => {
    executeQuery
      .mockResolvedValueOnce([{ id: 1 }]) // admin lookup by email
      .mockResolvedValueOnce({}); // store reset token
    const req = { headers: FORGED, body: { email: 'admin@test.com', lang: 'en' } };
    const res = makeRes();

    await adminForgotPassword(req, res);

    expect(res.status).not.toHaveBeenCalled();
    const [, link] = sendPasswordResetEmail.mock.calls[0];
    expect(link).toMatch(/^https:\/\/app\.example\.org\/#\/admin\/reset-password\/[0-9a-f]{64}$/);
  });

  it('sign-up link uses APP_BASE_URL, ignoring a forged Referer', async () => {
    executeQuery
      .mockResolvedValueOnce([{ id: 3, project_id: 1, protocol_id: 2 }]) // project sign-up link
      .mockResolvedValueOnce([]); // no account with this email yet
    const conn = {
      query: vi.fn(async (sql) => {
        if (/FROM participants WHERE external_id/.test(sql)) return [[]];
        if (/INSERT INTO participants/.test(sql)) return [{ insertId: 9 }];
        if (/FROM project_protocols/.test(sql)) return [[{ id: 3 }]];
        if (/FROM participant_protocols WHERE access_token/.test(sql)) return [[]];
        if (/INSERT INTO participant_protocols/.test(sql)) return [{ insertId: 4 }];
        return [{}];
      }),
    };
    executeTransaction.mockImplementationOnce(async (callback) => callback(conn));
    const req = {
      headers: FORGED,
      body: { projectToken: 'pt', full_name: 'P', birth_date: null, sex: 'F', email: 'new@test.com', contact_phone: '' },
    };
    const res = makeRes();

    await participantSignup(req, res);

    const { token } = res.json.mock.calls[0][0];
    const link = sendParticipantCredentials.mock.calls[0][3];
    expect(link).toBe(`https://app.example.org/#/participant/${token}`);
  });

  it.each([
    ['participant forgot-password', forgotPassword, { email: 'p@test.com' }],
    ['admin forgot-password', adminForgotPassword, { email: 'admin@test.com' }],
    ['participant sign-up', participantSignup, { projectToken: 'pt', email: 'new@test.com' }],
  ])('%s refuses with 500, before any lookup, when APP_BASE_URL is not set', async (_label, handler, body) => {
    delete process.env.APP_BASE_URL;
    const res = makeRes();

    await handler({ headers: FORGED, body }, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(executeQuery).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(sendParticipantCredentials).not.toHaveBeenCalled();
  });
});
