import React from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeIdentifiers, fieldType, CATALOGUE_OPTIONS, MULTIPLE_SEPARATOR, valueOf } from './IdentifierFields';
import './Identifiers.css';

// The participant-identifier inputs ("patientFields") as the desktop app shows
// them: current_date auto-filled, sex/education fixed-option selects, custom
// fields by their type, everything else free text with its placeholder and regex. Shared by the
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
        <select id={id} value={valueOf(values, f.name)} onChange={(e) => onChange(f.name, e.target.value)} required={f.required} disabled={readOnly}>
          <option value="" disabled>{t('identifiers.selectOption')}</option>
          {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
        </select>
      );
    }
    const type = fieldType(f);
    const value = valueOf(values, f.name);
    const set = (v) => onChange(f.name, v);
    const choices = f.options || [];
    // A draft option without a label yet still shows as a choice.
    const optionText = (o) => o.label?.trim() || o.value || '…';

    if (type === 'single' && f.display === 'dropdown') {
      return (
        <select id={id} value={value} onChange={(e) => set(e.target.value)} required={f.required} disabled={readOnly}>
          <option value="" disabled={f.required}>{t('identifiers.selectOption')}</option>
          {choices.map((o, i) => <option key={i} value={o.value}>{optionText(o)}</option>)}
        </select>
      );
    }
    if (type === 'single' || type === 'multiple') {
      const single = type === 'single';
      const picked = single ? [value] : value.split(MULTIPLE_SEPARATOR);
      const toggle = (code) => {
        const next = picked.includes(code) ? picked.filter((c) => c !== code) : [...picked, code];
        set(choices.map((o) => o.value).filter((c) => next.includes(c)).join(MULTIPLE_SEPARATOR));
      };
      return (
        <div id={id} role={single ? 'radiogroup' : 'group'} aria-labelledby={`${id}-label`} className="identifiers-choices">
          {choices.map((o, i) => (
            <label key={i} className="identifiers-choice">
              <input
                type={single ? 'radio' : 'checkbox'}
                name={id}
                checked={!!o.value && picked.includes(o.value)}
                onChange={() => (single ? set(o.value) : toggle(o.value))}
                // An optional answer can be taken back by clicking it again.
                onClick={single && !f.required && value && value === o.value ? () => set('') : undefined}
                required={single && f.required}
                disabled={readOnly}
              />
              {optionText(o)}
            </label>
          ))}
        </div>
      );
    }
    if (type === 'number') {
      return (
        <span className="identifiers-number">
          <input
            id={id}
            type="number"
            min={f.min ?? undefined}
            max={f.max ?? undefined}
            step={f.decimals ? 'any' : 1}
            value={value}
            onChange={(e) => set(e.target.value)}
            required={f.required}
            readOnly={readOnly}
          />
          {f.unit?.trim() && <span>{f.unit}</span>}
        </span>
      );
    }
    if (type === 'date') {
      return <input id={id} type="date" value={value} onChange={(e) => set(e.target.value)} required={f.required} readOnly={readOnly} />;
    }
    return (
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => set(e.target.value)}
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
    // A group of radios or checkboxes is named by aria-labelledby, not by htmlFor.
    const isGroup = fieldType(f) === 'multiple' || (fieldType(f) === 'single' && f.display !== 'dropdown');
    const Label = isGroup ? 'div' : 'label';
    return (
      <div key={`${i}-${f.name}`} className="identifiers-form-group">
        <Label {...(isGroup ? { id: `${id}-label`, className: 'identifiers-group-label' } : { htmlFor: id })}>
          {labelOf(f) || (untitledLabel && <span className="identifier-preview-untitled">{untitledLabel}</span>)}{f.required ? ' *' : ''}
        </Label>
        {renderControl(f, id)}
        {helpOf(f) && <small>{helpOf(f)}</small>}
      </div>
    );
  });
}
