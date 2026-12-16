import { describe, it, expect } from 'vitest';
import { codeFromLabel, renderFileNameExample } from './IdentifierFields';

describe('codeFromLabel', () => {
  it('makes a file-name-safe code from a label', () => {
    expect(codeFromLabel('Levák')).toBe('levak');
    expect(codeFromLabel("  Parkinson's disease (PD) ")).toBe('parkinson_s_disease_pd');
    expect(codeFromLabel('Groß Łódź Ørsted')).toBe('gross_lodz_orsted');
    expect(codeFromLabel('Да')).toBe('');
    expect(codeFromLabel(undefined)).toBe('');
    expect(codeFromLabel('x'.repeat(80))).toHaveLength(50);
  });
});

describe('renderFileNameExample with typed custom fields', () => {
  it('shows a possible answer', () => {
    const fields = [
      { name: 'hand', label: 'H', type: 'single', options: [{ value: 'left', label: 'Left-handed' }] },
      { name: 'score', label: 'S', type: 'number', min: 0, max: 132 },
      { name: 'dx', label: 'D', type: 'date' },
    ];
    expect(renderFileNameExample('${field.hand}_${field.score}_${field.dx}', fields)).toBe('left_0_2026-03-14.wav');
  });
});
