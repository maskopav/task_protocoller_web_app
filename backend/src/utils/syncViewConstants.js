// src/utils/syncViewConstants.js
import fs from 'fs/promises';
import {
  SESSION_RESUME_WINDOW_HOURS,
  BOOKING_ELIGIBILITY_DAYS,
  AWAY_GAP_MINUTES,
  RESUME_BREAK_SECONDS,
} from '../config/constants.js';

// Keeps constant literals baked into create_views.sql in sync with their
// canonical source in config/constants.js. Run this before (re)creating the
// views so editing a constant and re-running the DB init/migration scripts
// is enough — no need to hunt the number down inside the SQL file by hand.
export async function syncViewConstants(viewsPath) {
  const raw = await fs.readFile(viewsPath, 'utf-8');
  // Global: every `INTERVAL <n> HOUR` in this file represents the same
  // resume window (the protocol_status cutoff and the resumable_until
  // deadline), so all occurrences are kept in sync together. Likewise every
  // `INTERVAL <n> DAY` is the follow-up booking eligibility window
  // (reservation_eligible_at), and every `INTERVAL <n> MINUTE` / `SECOND` is
  // a break limit of v_session_summary's `activity` join.
  let synced = raw
    .replace(/INTERVAL \d+ HOUR/g, `INTERVAL ${SESSION_RESUME_WINDOW_HOURS} HOUR`)
    .replace(/INTERVAL \d+ DAY/g, `INTERVAL ${BOOKING_ELIGIBILITY_DAYS} DAY`)
    .replace(/INTERVAL \d+ MINUTE/g, `INTERVAL ${AWAY_GAP_MINUTES} MINUTE`)
    .replace(/INTERVAL \d+ SECOND/g, `INTERVAL ${RESUME_BREAK_SECONDS} SECOND`);

  if (synced !== raw) {
    await fs.writeFile(viewsPath, synced, 'utf-8');
    console.log(`Synced SESSION_RESUME_WINDOW_HOURS (${SESSION_RESUME_WINDOW_HOURS}h), BOOKING_ELIGIBILITY_DAYS (${BOOKING_ELIGIBILITY_DAYS}d), AWAY_GAP_MINUTES (${AWAY_GAP_MINUTES}min) and RESUME_BREAK_SECONDS (${RESUME_BREAK_SECONDS}s) into ${viewsPath}`);
  }
}
