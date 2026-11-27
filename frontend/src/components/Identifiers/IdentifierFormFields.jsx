import React from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeIdentifiers, CATALOGUE_OPTIONS } from './IdentifierFields';
import './Identifiers.css';

// The participant-identifier inputs ("patientFields") as the desktop app shows
// them: current_date auto-filled, sex/education fixed-option selects, every
// other field free text with its placeholder and regex. Shared by the
// participant form (Identifiers.jsx) and the protocol editor's live preview
// (readOnly), so the preview cannot drift from what is really rendered.
// untitledLabel: shown (muted) for a draft field with no label yet; editor preview only.
export default function IdentifierFormFields({ fields, values = {}, onChange = () => {}, readOnly = false, idPrefix = '', untitledLabel = '' }) {
  const { t } = useTranslation(['common']);
  const today = new Date().toISOString().slice(0, 10);

  const labelOf = (f) => (f.catalogue ? t(`identifiers.catalogue.${f.name}.label`, f.name) : f.label || f.name);
  const helpOf = (f) => (f.catalogue ? t(`identifiers.catalogue.${f.name}.help`, '') : f.help || '');

  const renderControl = (f, id) => {
    if (f.name === 'current_date') {
      return <input id={id} type="date" value={today} readOnly />;
    }
    const options = f.catalogue ? CATALOGUE_OPTIONS[f.name] : null;
    if (options) {
      return (
        <select id={id} value={values[f.name] || ''} onChange={(e) => onChange(f.name, e.target.value)} required={f.required} disabled={readOnly}>
          <option value="" disabled>{t('identifiers.selectOption')}</option>
          {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
        </select>
      );
    }
    return (
      <input
        id={id}
        type="text"
        value={values[f.name] || ''}
        onChange={(e) => onChange(f.name, e.target.value)}
        placeholder={f.placeholder || labelOf(f)}
        pattern={f.regex || undefined}
        required={f.required}
        readOnly={readOnly}
      />
    );
  };

  // The editor's preview (idPrefix set) can hold drafts with an empty or
  // duplicate name, so its ids are positional; the participant form keeps f.name.
  return normalizeIdentifiers(fields).map((f, i) => {
    const id = idPrefix ? `${idPrefix}${i}` : f.name;
    return (
      <div key={`${i}-${f.name}`} className="identifiers-form-group">
        <label htmlFor={id}>
          {labelOf(f) || (untitledLabel && <span className="identifier-preview-untitled">{untitledLabel}</span>)}{f.required ? ' *' : ''}
        </label>
        {renderControl(f, id)}
        {helpOf(f) && <small>{helpOf(f)}</small>}
      </div>
    );
  });
}
