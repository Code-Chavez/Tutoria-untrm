import { describe, expect, it } from 'vitest';
import { STATUS_LABEL, STATUS_OPTIONS, tutoringSummary } from './certificateLabels';

describe('etiquetas de certificados', () => {
  it('un certificado solo está emitido o anulado', () => {
    expect(STATUS_OPTIONS.map((s) => s.value)).toEqual(['EMITIDO', 'ANULADO']);
    expect(STATUS_LABEL.EMITIDO).toBe('Emitido');
  });

  it('resume la tutoría del periodo', () => {
    expect(tutoringSummary({ sessionsHeld: 0, semesterReportSubmitted: false })).toBe('Sin sesiones realizadas.');
    expect(tutoringSummary({ sessionsHeld: 1, semesterReportSubmitted: false })).toBe('1 sesión realizada.');
    expect(tutoringSummary({ sessionsHeld: 3, semesterReportSubmitted: true })).toBe('3 sesiones realizadas e informe semestral presentado.');
  });
});
