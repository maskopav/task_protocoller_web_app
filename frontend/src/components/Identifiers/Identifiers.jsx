import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import TaskLayout from '../TaskLayout/TaskLayout';
import { normalizeIdentifiers, isValidFieldValue, storedFieldValue, valueOf } from './IdentifierFields';
import IdentifierFormFields from './IdentifierFormFields';
import { updateSessionIdentifiers } from '../../api/sessions';
import { SafeButton } from '../Shared/SafeButton';
import './Identifiers.css';

// In-browser preview of the participant identifiers ("patientFields") the
// desktop app shows before a protocol. The inputs come from
// IdentifierFormFields; this component adds required/format checks and saving.
export default function Identifiers({ requiredIdentifiers = [], onNext, sessionId, token }) {
  const { t } = useTranslation(['common']);
  const [formData, setFormData]       = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError]             = useState(null);

  const fields = normalizeIdentifiers(requiredIdentifiers);
  const today = new Date().toISOString().slice(0, 10);

  const handleChange = (name, value) => {
    setFormData(prev => ({ ...prev, [name]: value }));
    if (error) setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    for (const f of fields) {
      if (f.name === 'current_date') continue;
      const value = valueOf(formData, f.name).trim();
      if (f.required && !value) {
        setError(t('identifiers.fillAllFields'));
        return;
      }
      if (value && !isValidFieldValue(f, value)) {
        setError(t('identifiers.fillAllFields'));
        return;
      }
    }

    // Skip API call if there is no sessionId (e.g., editing/testing mode)
    if (!sessionId) {
      onNext();
      return;
    }

    setIsSubmitting(true);
    try {
      const entered = Object.fromEntries(fields
        .filter((f) => Object.hasOwn(formData, f.name))
        .map((f) => [f.name, storedFieldValue(f, formData[f.name])]));
      await updateSessionIdentifiers(sessionId, { ...entered, current_date: today }, token);
      onNext();
    } catch (err) {
      console.error('Error saving identifiers:', err);
      setError(t('identifiers.saveError'));
      setIsSubmitting(false);
    }
  };

  return (
    <TaskLayout
      showSpacer={true}
      instructions={
        <>
          <div>
            {t('identifiers.description')}
          </div>

          <form id="identifiers-form" onSubmit={handleSubmit} className="identifiers-form">
            {error && <div className="identifiers-error">{error}</div>}

            <IdentifierFormFields fields={fields} values={formData} onChange={handleChange} />
          </form>
        </>
      }
      controls={
        <SafeButton
          type="submit"
          form="identifiers-form"
          className="btn-next"
          disabled={isSubmitting}
        >
          {isSubmitting ? t('buttons.sending') : t('buttons.next')}
        </SafeButton>
      }
    />
  );
}