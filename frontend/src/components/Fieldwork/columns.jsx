// src/components/Fieldwork/columns.jsx
import {
  getInitials,
  formatDateTime,
  formatWallClockDateTime,
  formatDuration,
  csvDateTime,
  csvUtcDateTime,
  csvDuration,
  formatMicCheck,
  statusValue,
  isOpenedOnly,
  isResumeRelevant,
  formatRelative,
} from "./formatters";
import { STATUS_META, STATUS_ORDER } from "./statusMeta";
import {
  reservationState,
  reservationLabel,
  reservationMeta,
  reservationFilterKey,
  reservationSortValue,
  reservationLink,
  reservationNotes,
} from "./reservationStatus";
import { RESERVATIONS_ENABLED } from "../../config/features";

const startedText = (r) => formatDateTime(r.session_started_at);
const lastActivityText = (r) => formatDateTime(r.session_last_activity_at);
const durationText = (r) => formatDuration(r.active_duration_seconds);
// last_activity_task_name is the raw internal task type/category (see
// v_session_summary) -- every value already reads fine as-is except
// "followup_booking", which this humanizes to match the "Reservation"
// label used elsewhere (e.g. the Reservation column) for the same step.
const currentStepLabel = (r) =>
  r.last_activity_task_name === "followup_booking"
    ? (RESERVATIONS_ENABLED ? "reservation" : r.last_activity_task_name)
    : r.last_activity_task_name;
const currentStepText = (r) => currentStepLabel(r) || "—";
const languageCodeText = (r) => r.protocol_language_code || "—";
const sessionIdText = (r) => (r.session_id ?? "—").toString();
const CONTACT_CONSENT_LABELS = { yes: "Yes", no: "No" };

// Every column pulls straight from `v_session_summary` fields. `required`
// columns can't be hidden (need at least identity + status); the rest are
// user-toggleable via the "Columns" menu, defaulting per `defaultVisible`.
//
// `value` returns the plain-text form used by CSV export, so the export
// always matches whatever columns are currently shown on screen; `render`
// is the (usually richer) on-screen JSX for the same data.
//
// `filterValue` is what the column's header filter matches against (falls
// back to `value` when omitted). `filterType: "select"` renders a dropdown
// of `filterOptions` instead of a free-text input. `sortValue` is the
// comparable primitive used when the column's sort is active (falls back
// to `value` when omitted).
const RESERVATION_COLUMN_IDS = ["reservation", "reservationLink", "reservationNotes"];

const ALL_COLUMN_DEFS = [
  {
    id: "participant",
    label: "External ID",
    required: true,
    value: (r) => r.participant_name || "",
    sortValue: (r) => (r.participant_name || "").toLowerCase(),
    render: (r) => (
      <div className="participant-cell">
        <span className="participant-avatar">{getInitials(r.participant_name)}</span>
        <span className="highlighted">{r.participant_name || "—"}</span>
      </div>
    ),
  },
  {
    id: "protocol",
    label: "Protocol",
    value: (r) => r.protocol_name + (r.protocol_language ? ` (${r.protocol_language})` : ""),
    sortValue: (r) => (r.protocol_name || "").toLowerCase(),
    render: (r) => (
      <div className="protocol-cell">
        <span>{r.protocol_name}</span>
        {r.protocol_language && <span className="protocol-lang-tag">{r.protocol_language}</span>}
      </div>
    ),
  },
  {
    id: "protocolId",
    label: "Protocol ID",
    defaultVisible: false,
    // The actual protocols.id — unlike "Protocol" (name + language, can be
    // shared across variants), this uniquely identifies one specific
    // protocol+language+version. Surfaced so an admin can copy it into the
    // outreach import to disambiguate a respondent with more than one active
    // protocol in this project.
    value: (r) => (r.protocol_id ?? "").toString(),
    sortValue: (r) => r.protocol_id ?? -1,
    render: (r) => (r.protocol_id ?? "—").toString(),
  },
  {
    id: "status",
    label: "Status",
    required: true,
    value: statusValue,
    filterType: "select",
    filterValue: (r) => r.protocol_status,
    filterOptions: STATUS_ORDER.map((key) => ({ value: key, label: STATUS_META[key].label })),
    sortValue: (r) => STATUS_ORDER.indexOf(r.protocol_status),
    render: (r) => {
      const meta = STATUS_META[r.protocol_status] || STATUS_META.created;
      return (
        <>
          <span className="status-badge" title={meta.hint} style={{ backgroundColor: meta.bg, color: meta.text }}>
            <span className="status-dot" style={{ backgroundColor: meta.dot }} />
            {meta.label}
          </span>
          <div className="fieldwork-flags">
            {isOpenedOnly(r) && (
              <span title="Last time the link was opened without clicking anything">
                🔗 Link opened {lastActivityText(r)}
              </span>
            )}
            {r.was_resumed === 1 && <span>🔄 Resumed</span>}
            {r.language_switched === 1 && <span>🌐 Lang. switched</span>}
          </div>
        </>
      );
    },
  },
  {
    id: "progress",
    label: "Progress",
    // Rough gauge of how far into the protocol they are — the whole point
    // is to make sense of a session without knowing this protocol's task
    // list by heart, so it's on by default.
    value: (r) => (r.completion_percent ?? "").toString(),
    sortValue: (r) => r.completion_percent ?? -1,
    render: (r) => {
      if (r.completion_percent === null || r.completion_percent === undefined) {
        return <span className="fieldwork-current-step">—</span>;
      }
      return (
        <div className="fieldwork-progress">
          <div className="fieldwork-progress-track">
            <div className="fieldwork-progress-fill" style={{ width: `${r.completion_percent}%` }} />
          </div>
          <span className="fieldwork-progress-label">{r.completion_percent}%</span>
        </div>
      );
    },
  },
  {
    id: "reservation",
    label: "Reservation",
    // Blank ("—") for any protocol that doesn't use follow-up booking at
    // all — reservationLabel/-Meta already return that for a null state,
    // so no extra guard is needed here.
    value: (r) => reservationLabel(reservationState(r)),
    filterType: "select",
    filterValue: reservationFilterKey,
    filterOptions: [
      { value: "needs_followup", label: "Needs Follow-up" },
      { value: "no_slot_reported", label: "No Slot Found" },
      { value: "cancelled", label: "Cancelled" },
      { value: "pending", label: "Pending" },
      { value: "not_eligible_yet", label: "Not Ready" },
      { value: "booked", label: "Booked" },
    ],
    sortValue: reservationSortValue,
    render: (r) => {
      const state = reservationState(r);
      if (!state) return "—";
      const meta = reservationMeta(state);
      return (
        <span className="status-badge" style={{ backgroundColor: meta.bg, color: meta.text }}>
          <span className="status-dot" style={{ backgroundColor: meta.dot }} />
          {reservationLabel(state)}
        </span>
      );
    },
  },
  {
    id: "contactConsent",
    label: "Contact Consent",
    // Answer to the protocol's Contact Consent questionnaire ('yes'/'no',
    // see v_session_summary.contact_consent). Blank for protocols without
    // that task or participants who haven't reached it yet.
    value: (r) => CONTACT_CONSENT_LABELS[r.contact_consent] || "",
    filterType: "select",
    filterValue: (r) => r.contact_consent || "",
    filterOptions: [
      { value: "yes", label: CONTACT_CONSENT_LABELS.yes },
      { value: "no", label: CONTACT_CONSENT_LABELS.no },
    ],
    sortValue: (r) => r.contact_consent || "",
    render: (r) => CONTACT_CONSENT_LABELS[r.contact_consent] || "—",
  },
  {
    id: "reservationLink",
    label: "Reservation Link",
    // Hidden by default -- it's a staff convenience (resend/reschedule
    // without going back to the outreach export) rather than something
    // that needs to be visible at a glance like the status column above.
    defaultVisible: false,
    value: (r) => reservationLink(r) || "",
    sortValue: (r) => reservationLink(r) || "",
    render: (r) => {
      const link = reservationLink(r);
      if (!link) return "—";
      return (
        <a href={link} target="_blank" rel="noopener noreferrer">
          Link
        </a>
      );
    },
  },
  {
    id: "reservationNotes",
    label: "Reservation Notes",
    // Hidden by default, same reasoning as Reservation Link above -- only
    // ever set for a "no slot works for me" report (reservationState's
    // no_slot_reported kind), so most rows have nothing here at all.
    defaultVisible: false,
    value: (r) => reservationNotes(r) || "",
    sortValue: (r) => reservationNotes(r) || "",
    render: (r) => {
      const notes = reservationNotes(r);
      if (!notes) return "—";
      // Small and truncated on purpose -- this is a free-text aside, not
      // primary data; the full note is still there on hover (title attr).
      return (
        <span
          title={notes}
          className="fieldwork-reservation-notes"
        >
          {notes}
        </span>
      );
    },
  },
  {
    id: "linkSentAt",
    label: "Link Sent",
    // When the survey agency actually contacted the participant with the
    // link — set via the Fieldwork CSV import, distinct from "Started".
    value: (r) => csvDateTime(r.link_sent_at),
    sortValue: (r) => r.link_sent_at || "",
    render: (r) => formatWallClockDateTime(r.link_sent_at),
  },
  // Up to 3 follow-up calls the agency logs when a respondent is stuck —
  // one date + one notes column per call attempt, all hidden by default
  // since most rows never need them.
  ...[1, 2, 3].flatMap((n) => [
    {
      id: `call${n}At`,
      label: `Call ${n}`,
      defaultVisible: false,
      value: (r) => csvDateTime(r[`call_${n}_at`]),
      sortValue: (r) => r[`call_${n}_at`] || "",
      render: (r) => formatWallClockDateTime(r[`call_${n}_at`]),
    },
    {
      id: `call${n}Notes`,
      label: `Call ${n} Notes`,
      defaultVisible: false,
      value: (r) => r[`call_${n}_notes`] || "",
      sortValue: (r) => (r[`call_${n}_notes`] || "").toLowerCase(),
      render: (r) => <span className="fieldwork-current-step">{r[`call_${n}_notes`] || "—"}</span>,
    },
  ]),
  {
    id: "started",
    label: "Started",
    value: (r) => csvUtcDateTime(r.session_started_at),
    sortValue: (r) => r.session_started_at || "",
    render: startedText,
  },
  {
    id: "lastActivity",
    label: "Last Activity",
    defaultVisible: false,
    value: (r) => csvUtcDateTime(r.session_last_activity_at),
    sortValue: (r) => r.session_last_activity_at || "",
    render: lastActivityText,
  },
  {
    id: "resumableUntil",
    label: "Resumable Until",
    defaultVisible: false,
    value: (r) => (isResumeRelevant(r) ? csvUtcDateTime(r.resumable_until) : ""),
    sortValue: (r) => r.resumable_until || "",
    render: (r) => {
      if (!isResumeRelevant(r)) return "—";
      return (
        <span className={r.protocol_status === "incomplete" ? "fieldwork-resumable-expired" : undefined}>
          {formatDateTime(r.resumable_until)}
          {r.protocol_status === "in_progress" && (
            <span className="fieldwork-resumable-relative"> ({formatRelative(r.resumable_until)})</span>
          )}
        </span>
      );
    },
  },
  {
    id: "duration",
    label: "Duration",
    value: (r) => csvDuration(r.active_duration_seconds),
    sortValue: (r) => r.active_duration_seconds ?? -1,
    render: durationText,
  },
  {
    id: "currentStep",
    label: "Current Step",
    value: (r) => currentStepLabel(r) || "",
    sortValue: (r) => (currentStepLabel(r) || "").toLowerCase(),
    render: (r) => <span className="fieldwork-current-step">{currentStepText(r)}</span>,
  },
  {
    id: "languageCode",
    label: "Lang. Code",
    defaultVisible: false,
    value: (r) => r.protocol_language_code || "",
    sortValue: (r) => (r.protocol_language_code || "").toLowerCase(),
    render: languageCodeText,
  },
  {
    id: "sessionId",
    label: "Session ID",
    defaultVisible: false,
    value: (r) => (r.session_id ?? "").toString(),
    sortValue: (r) => r.session_id ?? -1,
    render: sessionIdText,
  },
  {
    id: "micCheck",
    label: "Mic Check",
    defaultVisible: false,
    value: (r) => formatMicCheck(r, ""),
    sortValue: (r) => r.mic_check_attempts ?? -1,
    render: (r) => {
      const text = formatMicCheck(r);
      const failed = r.mic_check_attempts && !r.mic_check_pass_attempt;
      return <span className={failed ? "fieldwork-mic-failed" : undefined}>{text}</span>;
    },
  },
];

export const COLUMN_DEFS = RESERVATIONS_ENABLED
  ? ALL_COLUMN_DEFS
  : ALL_COLUMN_DEFS.filter((c) => !RESERVATION_COLUMN_IDS.includes(c.id));
