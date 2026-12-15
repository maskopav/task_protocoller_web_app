// src/routes/sessions.js
import express from "express";
import { initSession, updateProgress, updateSessionIdentifiers } from "../controllers/sessionController.js";
import { getBookingLink } from "../controllers/bookingController.js";
import {
  requireParticipantSession,
  sessionIdFromBody,
  sessionIdFromParams,
} from "../middleware/participantSessionAuth.js";

const router = express.Router();

// /init checks the participant token itself (it's what turns a token into a
// session id). Everything after that must prove the session belongs to the
// caller's token -- see middleware/participantSessionAuth.js.
router.post("/init", initSession);
router.post("/progress", requireParticipantSession(sessionIdFromBody), updateProgress);
router.put("/:id/identifiers", requireParticipantSession(sessionIdFromParams), updateSessionIdentifiers);
router.get("/:id/booking-link", requireParticipantSession(sessionIdFromParams), getBookingLink);

export default router;
