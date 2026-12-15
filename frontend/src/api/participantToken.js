// src/api/participantToken.js
//
// The backend only accepts participant-side writes (progress events, task
// results, recordings, identifiers, the booking link) that carry the access
// token from the participant's own link -- session ids are sequential, so
// the id alone proves nothing (see backend middleware/participantSessionAuth.js).
//
// ParticipantInterfaceLoader sets the token once per page load, and the api
// helpers attach it, so the many trackProgress(sessionId, ...) call sites
// don't each have to pass it along. Kept in memory rather than localStorage
// so two tabs with different participant links don't overwrite each
// other's token.
let currentToken = null;

export function setParticipantToken(token) {
  currentToken = token || null;
}

// Pass `token` to use a specific one (e.g. a queued recording's own); without
// it, the token of the participant link loaded in this tab is used.
export function participantTokenHeader(token = currentToken) {
  return token ? { "X-Participant-Token": token } : {};
}
