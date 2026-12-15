// src/routes/taskResults.js
import express from "express";
import { saveTaskResult } from "../controllers/taskResultController.js";
import { requireParticipantSession, sessionIdFromBody } from "../middleware/participantSessionAuth.js";

const router = express.Router();

router.post("/save", requireParticipantSession(sessionIdFromBody), saveTaskResult);

export default router;