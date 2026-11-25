// src/config/constants.js
// Central place for tunable business-rule parameters shared across the backend.

// How many hours a participant can leave an in-progress protocol and still
// resume exactly where they left off. After this window elapses, opening
// the link again starts the protocol over from the beginning.
//
// Used by:
//  - sessionController.initSession (the actual resume gate)
//  - the v_session_summary DB view, which drives the admin Fieldwork table's
//    "In Progress" vs "Incomplete" status (kept in sync automatically —
//    run `npm run db:views` after changing this value to push it into the DB)
export const SESSION_RESUME_WINDOW_HOURS = 72;

// What counts as a break in the admin Fieldwork table's Duration column,
// which shows active time only:
//  - no logged event for longer than AWAY_GAP_MINUTES, or
//  - more than RESUME_BREAK_SECONDS between the last event and the moment the
//    participant came back to the link (the page was closed in between). Such
//    a return, after starting and before finishing, is the Resumed flag.
// Anything shorter counts as time in the protocol (a long recording, reading
// instructions, a quick page reload).
//
// Used by the v_session_summary DB view only (kept in sync automatically —
// run `npm run db:views` after changing a value to push it into the DB). The
// offline QC report (data_qc/session_qc.py: away_gap_min, resume_break_s) has
// its own copy of both — change them together so the two stay comparable.
export const AWAY_GAP_MINUTES = 10;
export const RESUME_BREAK_SECONDS = 60;

// Whether reopening the access link after a protocol was already completed
// starts a brand-new run instead of just showing the existing completed one.
// Off by default (production): a finished assignment is terminal, and
// sessionController.initSession always hands back the existing completed
// session rather than inserting a new one. Set ALLOW_PROTOCOL_RERUN=true in
// .env for environments (e.g. internal testing) where deliberately re-running
// an already-completed protocol needs to work.
export const ALLOW_PROTOCOL_RERUN = process.env.ALLOW_PROTOCOL_RERUN === "true";

// Upper bound on how many sessions a single admin "download session data"
// export (see sessionDataController.js) can bundle into one zip. Keeps a
// single request from streaming an unbounded number of audio files into
// memory/response at once -- an admin who needs more must narrow their
// date range/protocol filter or select sessions explicitly in smaller
// batches.
export const MAX_EXPORT_SESSIONS = 300;

// Minimum number of days after a participant completes a protocol before
// they're eligible to book the in-person follow-up retest (avoids a
// learning-effect confound). Used by bookingServiceClient.buildBookingLink
// to compute the earliest date booking-service is allowed to offer.
export const BOOKING_ELIGIBILITY_DAYS = 14;
