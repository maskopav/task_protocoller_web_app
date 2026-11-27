import React from "react";
import { useTranslation } from "react-i18next";

// Label input of a custom patient field. Custom label/help are ONE text sent
// unchanged for every language (catalogue fields are translated instead), so
// the editor says so right under the input.
export default function CustomFieldLabelInput({ value, invalid, onChange, onBlur }) {
  const { t } = useTranslation(["admin"]);
  return (
    <div className="identifier-label-cell">
      <label className="identifier-input">
        <span>{t("protocolEditor.identifiers.label", "Label")} *</span>
        <input
          type="text"
          className={invalid ? "name-input-error" : ""}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
      </label>
      <small className="identifier-label-hint">
        {t("protocolEditor.identifiers.labelHint", "Shown as typed in every language.")}
      </small>
    </div>
  );
}
