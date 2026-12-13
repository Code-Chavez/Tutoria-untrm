import type { CertificateStatus } from './services/certificateService';

type Tone = 'success' | 'neutral' | 'danger' | 'warning' | 'info';

export const STATUS_LABEL: Record<CertificateStatus, string> = {
  EMITIDO: 'Emitido',
  ANULADO: 'Anulado',
};

export const STATUS_TONE: Record<CertificateStatus, Tone> = {
  EMITIDO: 'success',
  ANULADO: 'danger',
};

export const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as CertificateStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }));

/** La tutoría que el docente llevó en el periodo, en una frase. */
export function tutoringSummary(facts: { sessionsHeld: number; semesterReportSubmitted: boolean }): string {
  const sessions = facts.sessionsHeld === 0 ? 'Sin sesiones realizadas' : facts.sessionsHeld === 1 ? '1 sesión realizada' : `${facts.sessionsHeld} sesiones realizadas`;
  return `${sessions}${facts.semesterReportSubmitted ? ' e informe semestral presentado' : ''}.`;
}
