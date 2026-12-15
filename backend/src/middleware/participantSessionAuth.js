// backend/src/middleware/participantSessionAuth.js
import { executeQuery } from "../db/queryHelper.js";
import { logToFile } from "../utils/logger.js";

// Participant-side writes (progress events, identifiers, task results,
// recordings, the booking link) name a session by its numeric id. Session ids
// are sequential, so without this check anyone could write into any
// participant's session just by counting. This proves the caller holds the
// access token from that participant's own link.
//
// The token is read from the X-Participant-Token header, falling back to a
// `token` body field: recording uploads have always sent it in their
// multipart body, and a tab still running the previous frontend build keeps
// doing so.
//
// The session only has to belong to the same participant as the token, not
// to the exact participant_protocols row: switching language archives the
// row the session was started under and moves the token to a new row (see
// swapParticipantProtocolLanguage), and a late write for that earlier session
// must not be refused. What this has to stop is everybody else.
const SESSION_ID_RE = /^\d+$/;

export function getParticipantToken(req) {
  const token = req.get("X-Participant-Token") || req.body?.token;
  return typeof token === "string" && token.length > 0 ? token : null;
}

// getSessionId(req) says where this route carries the session id: a URL
// param (/sessions/:id/...) or a body field (sessionId).
export function requireParticipantSession(getSessionId) {
  return async (req, res, next) => {
    const token = getParticipantToken(req);
    if (!token) {
      return res.status(401).json({ error: "Missing participant token" });
    }

    // Digits only. MySQL would otherwise read "5abc" or "5/../x" as session 5
    // and let it through, while the raw string goes on into filenames.
    const rawSessionId = getSessionId(req);
    const sessionId = rawSessionId === undefined || rawSessionId === null ? "" : String(rawSessionId);
    if (!SESSION_ID_RE.test(sessionId)) {
      return res.status(400).json({ error: "Invalid session ID" });
    }

    try {
      const rows = await executeQuery(
        `SELECT s.id
         FROM sessions s
         JOIN participant_protocols session_pp ON session_pp.id = s.participant_protocol_id
         JOIN participant_protocols token_pp ON token_pp.participant_id = session_pp.participant_id
         WHERE s.id = ? AND token_pp.access_token = ?
         LIMIT 1`,
        [Number(sessionId), token]
      );

      // A session that doesn't exist and one that belongs to someone else get
      // the same answer, so the response can't be used to probe which ids exist.
      if (rows.length === 0) {
        logToFile("WARN", "Participant write refused: token does not match session", {
          sessionId,
          path: req.originalUrl,
        });
        return res.status(403).json({ error: "Forbidden" });
      }

      req.participantSession = { id: Number(sessionId) };
      next();
    } catch (err) {
      // Fail closed: if ownership can't be confirmed, don't write.
      logToFile("ERROR", "Participant session check failed", {
        sessionId,
        path: req.originalUrl,
        error: err.message,
      });
      return res.status(500).json({ error: "Could not verify session" });
    }
  };
}

export const sessionIdFromParams = (req) => req.params.id;
export const sessionIdFromBody = (req) => req.body?.sessionId;
