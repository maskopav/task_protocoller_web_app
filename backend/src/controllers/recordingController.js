// src/controllers/recordingController.js
import fs from "fs";
import path from "path";
import crypto from "crypto";
import pool from "../db/connection.js";
import { logToFile } from '../utils/logger.js';
import { dateInYyyyMmDdHhMmSs } from "../utils/dateFormatter.js";

// Configuration for file storage
const UPLOAD_DIR = process.env.DATA_PATH; 

// Ensure directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// A few segments with their clock anchors are a few KB; anything far larger
// is not this payload.
const MAX_AUDIO_TIMING_BYTES = 1024 * 1024;

// Optional and supplementary: a missing or malformed payload is logged and
// skipped, never failing the upload of the recording itself.
export async function saveAudioTimingSidecar(raw, baseFilename, sessionId) {
  if (!raw) return null;
  try {
    if (raw.length > MAX_AUDIO_TIMING_BYTES) throw new Error(`payload too large (${raw.length} bytes)`);
    const timing = JSON.parse(raw);
    if (!timing || typeof timing !== "object" || !Array.isArray(timing.segments)) {
      throw new Error("not an audio timing object");
    }
    const sidecar = `${baseFilename}.segments.json`;
    await fs.promises.writeFile(path.join(UPLOAD_DIR, sidecar), JSON.stringify(timing, null, 2));
    return sidecar;
  } catch (err) {
    logToFile("WARN", "Audio timing not saved", { sessionId, baseFilename, error: err.message });
    return null;
  }
}

export const uploadRecording = async (req, res) => {
  // 1. Get files from req.files (Multer's object for multiple fields)
  // We keep a fallback to req.file just in case you use this controller elsewhere with .single()
  const audioFile = req.files?.audio ? req.files.audio[0] : req.file;
  const coordsFile = req.files?.coordinates ? req.files.coordinates[0] : null;

  const { sessionId, protocolTaskId, token, taskCategory, repeatIndex, taskOrder, duration } = req.body;

  if (!audioFile || !token) {
    return res.status(400).json({ error: "Missing file or token" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 2. Generate Filename
    // Request values go into the filename only in a safe form: anything else
    // (e.g. "/../") would place the files outside UPLOAD_DIR. The app always
    // sends whole numbers for taskOrder and repeatIndex; sessionId is already
    // digits-only (requireParticipantSession).
    const safeCat = (taskCategory || "task").replace(/[^a-z0-9]/gi, "");
    const safeOrder = /^\d+$/.test(taskOrder) ? taskOrder : "";
    const safeRep = /^\d+$/.test(repeatIndex) ? repeatIndex : "1";
    const timestamp = dateInYyyyMmDdHhMmSs();
    const baseFilename = `S${sessionId}_O${safeOrder}_C${safeCat}_R${safeRep}_D${timestamp}`;
    
    // Save Audio using your existing helper
    const finalFilename = await processAndSaveAudio(audioFile.buffer, baseFilename);

    // Save Coordinates directly to the disk if they exist! The frontend
    // already gzips this payload before upload (see coordinateOptimizer.js)
    // -- write those bytes straight through instead of decompressing, so the
    // file on disk stays compressed too (previously this un-gzipped before
    // writing, throwing away the size savings on every stored recording).
    if (coordsFile) {
      const isGzipped = req.body.coordinatesEncoding === "gzip";
      const extension = isGzipped ? "json.gz" : "json";
      const jsonPath = path.join(UPLOAD_DIR, `${baseFilename}.${extension}`);
      await fs.promises.writeFile(jsonPath, coordsFile.buffer);
    }

    // Segment timing (frontend audioTiming.js): where the file was cut for
    // pauses and how its samples map to the landmark clock. Stored as a
    // sidecar like the coordinates; the same data is also in the FLAC's tags.
    await saveAudioTimingSidecar(req.body.audioTiming, baseFilename, sessionId);

    // 3. Insert directly using the IDs we received
    // Notice we do NOT insert the coordinates into the DB. The DB stays clean!
    await connection.query(
      `INSERT INTO recordings 
      (session_id, protocol_task_id, recording_url, duration_seconds, repeat_index, created_at) 
      VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE 
      recording_url = VALUES(recording_url), 
      duration_seconds = VALUES(duration_seconds),
      created_at = UTC_TIMESTAMP()`,
      [sessionId, protocolTaskId, finalFilename, Math.round(duration || 0), safeRep]
    );

    await connection.commit();
    res.json({ success: true, filename: finalFilename });

  } catch (err) {
    await connection.rollback();
    logToFile("ERROR", "Failed to save recording to database", {
      sessionId,
      protocolTaskId,
      error: err.message,
      stack: err.stack
    });
    res.status(500).json({ error: "Failed to save recording" });
  } finally {
    connection.release();
  }
};


export const uploadMicCheck = async (req, res) => {
  const file = req.file;
  const { sessionId, token, snrScore, duration, speechSegments, attemptNumber } = req.body;

  if (!file || !token || !sessionId) {
    return res.status(400).json({ error: "Missing file, token, or session ID" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Generate a unique filename for the mic check.
    // The attempt number is included for human-readability when browsing
    // files on disk, but it is NOT what guarantees uniqueness — the client's
    // attempt counter can reset (page refresh, resumed session) or race
    // (parallel retries), so it can't be trusted as a collision guard on its
    // own. The random suffix is the actual safety net: it can't collide
    // regardless of what the client sends or gets wrong.
    const timestamp = dateInYyyyMmDdHhMmSs();
    const uniqueSuffix = crypto.randomBytes(4).toString("hex");
    const safeAttempt = parseInt(attemptNumber) || 1;
    const baseFilename = `S${sessionId}_MICCHECK_A${safeAttempt}_D${timestamp}_${uniqueSuffix}`;

    const finalFilename = await processAndSaveAudio(file.buffer, baseFilename);
    
    const parsedSnr = parseFloat(snrScore);
    const safeSnr = Number.isFinite(parsedSnr) ? parsedSnr : null;

    const parsedDuration = parseInt(duration);
    const safeDuration = Number.isFinite(parsedDuration) ? parsedDuration : null;

    // Insert into the new session_mic_checks table
    await connection.query(
      `INSERT INTO session_mic_checks 
      (session_id, recording_url, snr_score, duration_seconds, speech_segments, attempt_number, created_at) 
      VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [
        sessionId, 
        finalFilename, 
        safeSnr, 
        safeDuration, 
        speechSegments ? speechSegments : null, // Express receives this as a stringified JSON
        safeAttempt
      ]
    );  

    await connection.commit();
    res.json({ success: true, filename: finalFilename });

  } catch (err) {
    await connection.rollback();
    logToFile("ERROR", "Failed to save mic check recording", {
      sessionId,
      attemptNumber,
      error: err.message,
      stack: err.stack
    });
    res.status(500).json({ error: "Failed to save mic check" });
  } finally {
    connection.release();
  }
};

// finalizeRecording() on the client uploads FLAC when encoding succeeded,
// WAV as its fallback. The extension is derived from the file's own magic
// bytes here rather than trusted from the client's declared filename, so a
// client-side labeling bug can never leave a file on disk with an extension
// that lies about its actual format.
const isFlac = (buffer) => buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "fLaC";

const processAndSaveAudio = async (buffer, baseFilename) => {
  const extension = isFlac(buffer) ? "flac" : "wav";
  const filename = `${baseFilename}.${extension}`;
  const filePath = path.join(UPLOAD_DIR, filename);

  await fs.promises.writeFile(filePath, buffer);

  return filename;
};