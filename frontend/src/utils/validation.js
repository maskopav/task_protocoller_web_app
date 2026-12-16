// src/utils/validation.js
// Centralized validation logic for TaskProtocoller
import {
  normalizeIdentifiers,
  FIELD_NAME_RE,
  IDENTIFIER_CATALOGUE,
  DEFAULT_RECORDINGS_FILE_NAME,
  customFieldError,
  isFileNameField,
} from "../components/Identifiers/IdentifierFields";

const CATALOGUE_NAMES = new Set(IDENTIFIER_CATALOGUE.map((f) => f.name));

/**
 * Atomic Validation Rules
 */
const rules = {
  isRequired: (value) => value !== null && value !== undefined && value.toString().trim().length > 0,
  
  isValidEmail: (email) => {
    if (!email) return true; // Optional field
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  },

  isValidPhone: (phone) => {
    if (!phone) return true;
    return /^\+?[\d\s-]{9,15}$/.test(phone);
  },

  checkAge: (dobString) => {
    if (!dobString) return "birthDateRequired";
    const today = new Date();
    const birthDate = new Date(dobString);
    
    if (birthDate > today) return "futureDateError";

    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    
    if (age < 18) return "underAge";
    if (age > 120) return "overAge";
    return true; 
  }
};

/**
 * Module-Specific Validation Schemes
 */
export const validate = {
  // Comma-separated email list (projects/sites contact_emails).
  // Returns the first invalid entry, or null when the list is valid or empty.
  // The backend re-checks this — see backend/src/utils/fieldValidation.js.
  emailList: (value) =>
    String(value ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .find((e) => !rules.isValidEmail(e)) ?? null,

  participant: (data) => {
    const errors = {};

    const hasExternalId = rules.isRequired(data.external_id);
    const hasName = rules.isRequired(data.full_name);
    const hasAge = rules.isRequired(data.birth_date) && data.birth_date !== "-"; 
    const hasSex = rules.isRequired(data.sex) && data.sex !== "-";

    // A participant is "identifiable" if they have an ID OR (Name + Valid Age + Sex)
    const isIdentifiable = hasExternalId || (hasName && hasAge && hasSex);

    // If neither method is satisfied, we set a general error
    if (!hasExternalId && !isIdentifiable) {
      errors.identity = "identityRequired"; 
    }

    // Rule: If a field is filled, it MUST be valid...

    // Check Birth Date Integrity (if it's not just "missing", it must be valid)
    const ageStatus = rules.checkAge(data.birth_date);
    if (data.birth_date && ageStatus !== true) {
      errors.birth_date = ageStatus; 
    }
    // Check Email Integrity
    if (data.contact_email && !rules.isValidEmail(data.contact_email)) {
      errors.contact_email = "invalidEmail";
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  },

  protocol: (data) => {
    const errors = {};
    if (!rules.isRequired(data.name)) errors.name = "nameRequired";
    if (!data.language) errors.language = "languageRequired";
    if (!data.tasks || data.tasks.length === 0) errors.tasks = "tasksRequired";

    // Desktop-app fields — the backend re-checks these (fieldValidation.js).
    const ids = normalizeIdentifiers(data.required_identifiers);
    const names = ids.map((f) => f.name);
    const badIdentifier = ids.some((f) =>
      !FIELD_NAME_RE.test(f.name || "") ||
      (!f.catalogue && (!rules.isRequired(f.label) || CATALOGUE_NAMES.has(f.name)))
    );
    if (badIdentifier || new Set(names).size !== names.length) errors.identifiers = "invalidIdentifiers";
    else {
      const typeError = ids.map(customFieldError).find(Boolean);
      if (typeError) errors.identifiers = typeError;
    }

    const tpl = (data.recordings_file_name ?? "").trim() || DEFAULT_RECORDINGS_FILE_NAME;
    if (!tpl.includes("${taskIndex}")) errors.recordings_file_name = "taskIndexRequired";
    else {
      const used = [...tpl.matchAll(/\$\{field\.([^}]*)\}/g)].map((m) => m[1]);
      if (used.some((n) => !names.includes(n))) errors.recordings_file_name = "unknownField";
      else if (ids.some((f) => used.includes(f.name) && !isFileNameField(f))) errors.recordings_file_name = "unusableField";
    }

    if (data.instructions_pdf_url && !/^https?:\/\/\S+$/.test(data.instructions_pdf_url.trim())) {
      errors.instructions_pdf_url = "invalidUrl";
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  },

  auth: {
    field: (name, value, isRequired = false) => {
      if (isRequired && !rules.isRequired(value)) return "required";
      
      if (name === "email" && !rules.isValidEmail(value)) return "invalidEmail";
      
      if (name === "phone" && value && !rules.isValidPhone(value)) return "invalidPhone";
      
      if (name === "birth_date" && value) {
        const ageStatus = rules.checkAge(value);
        return ageStatus === true ? "" : ageStatus;
      }

      if (name === "full_name" && value && value.trim().split(" ").length < 2) {
        return "nameTooShort";
      }

      if (name === "sex" && (value === "not_selected" || value === "-- Choose --")) {
        return "invalidGender";
      }

      return "";
    },
    login: (data) => {
      const errors = {};
      const emailErr = validate.auth.field("email", data.email, true);
      const passErr = validate.auth.field("password", data.password, true);

      if (emailErr) errors.email = emailErr;
      if (passErr) errors.password = passErr;

      return {
        isValid: Object.keys(errors).length === 0,
        errors
      };
    }
  }
};
/**
 * Non-blocking sanity check for a task's duration params (F-073). Only `duration` reaches the
 * desktop app; min/max are guidance, so contradictions are warned about, never rejected.
 * Empty values (null, undefined, "", NaN) are ignored.
 * @returns {string[]} warning codes: minGreaterThanMax, durationBelowMin, durationAboveMax
 */
export function taskDurationWarnings(data) {
  const n = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
  const duration = n(data?.duration);
  const min = n(data?.minDuration);
  const max = n(data?.maxDuration);
  const warnings = [];
  if (min !== null && max !== null && min > max) warnings.push("minGreaterThanMax");
  if (duration !== null && min !== null && duration < min) warnings.push("durationBelowMin");
  if (duration !== null && max !== null && duration > max) warnings.push("durationAboveMax");
  return warnings;
}
