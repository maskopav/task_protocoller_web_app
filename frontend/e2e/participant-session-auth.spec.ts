import { test, expect, type APIRequestContext } from '@playwright/test';

// Participant-side writes are keyed by sequential session ids, so the backend
// must refuse any write that doesn't carry the token of the participant who
// owns that session (backend/src/middleware/participantSessionAuth.js).
// Runs against the real E2E backend + DB.
//
// Fixed participant access token from backend/scripts/seed/e2e_participant_seed.sql.
const BACKEND_URL = 'http://localhost:3001';
const PARTICIPANT_TOKEN = 'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2';
const WRONG_TOKEN = 'ffffffffffffffffffffffffffffffff';

async function startSession(request: APIRequestContext): Promise<number> {
  const res = await request.post(`${BACKEND_URL}/sessions/init`, {
    data: { token: PARTICIPANT_TOKEN, taskOrder: [] },
  });
  expect(res.ok()).toBe(true);
  const { sessionId } = await res.json();
  expect(typeof sessionId).toBe('number');
  return sessionId;
}

const progressEvent = (sessionId: number) => ({
  sessionId,
  event: { action: 'e2e_auth_check', timestamp: new Date().toISOString() },
});

test('progress write with no participant token is refused', async ({ request }) => {
  const sessionId = await startSession(request);
  const res = await request.post(`${BACKEND_URL}/sessions/progress`, { data: progressEvent(sessionId) });
  expect(res.status()).toBe(401);
});

test("progress write with another participant's token is refused", async ({ request }) => {
  const sessionId = await startSession(request);
  const res = await request.post(`${BACKEND_URL}/sessions/progress`, {
    data: progressEvent(sessionId),
    headers: { 'X-Participant-Token': WRONG_TOKEN },
  });
  expect(res.status()).toBe(403);
});

test("progress write with the session's own token is accepted", async ({ request }) => {
  const sessionId = await startSession(request);
  const res = await request.post(`${BACKEND_URL}/sessions/progress`, {
    data: progressEvent(sessionId),
    headers: { 'X-Participant-Token': PARTICIPANT_TOKEN },
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).warning).toBeUndefined();
});

test('a valid token cannot write into a session it does not own', async ({ request }) => {
  const sessionId = await startSession(request);
  const res = await request.post(`${BACKEND_URL}/sessions/progress`, {
    data: progressEvent(sessionId + 100000),
    headers: { 'X-Participant-Token': PARTICIPANT_TOKEN },
  });
  expect(res.status()).toBe(403);
});

test('task result, identifiers and booking link are refused without a token', async ({ request }) => {
  const sessionId = await startSession(request);

  const taskResult = await request.post(`${BACKEND_URL}/task-results/save`, {
    data: { sessionId, protocolTaskId: 1, payload: { injected: true } },
  });
  expect(taskResult.status()).toBe(401);

  const identifiers = await request.put(`${BACKEND_URL}/sessions/${sessionId}/identifiers`, {
    data: { identifiers: { injected: true } },
  });
  expect(identifiers.status()).toBe(401);

  const bookingLink = await request.get(`${BACKEND_URL}/sessions/${sessionId}/booking-link`);
  expect(bookingLink.status()).toBe(401);
});

test('recording upload without a token is refused', async ({ request }) => {
  const sessionId = await startSession(request);
  const res = await request.post(`${BACKEND_URL}/recordings/upload`, {
    multipart: {
      sessionId: String(sessionId),
      taskOrder: '1',
      audio: { name: 'x.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio') },
    },
  });
  expect(res.status()).toBe(401);
});
