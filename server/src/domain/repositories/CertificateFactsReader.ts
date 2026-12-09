/** Lo que el sistema sabe de la tutoría que llevó el docente: es el requisito para emitir su certificado. */
export interface CertificateFacts {
  /** La designación aceptada que respalda el certificado; null si ya no existe. */
  acceptance: { status: string; respondedAt: Date | null; cycle: number } | null;
  /** Sesiones individuales o grupales del docente en el periodo que ya se realizaron (no canceladas y terminadas). */
  sessionsHeld: number;
  /** Si el docente presentó su informe semestral del periodo (informativo: no es requisito). */
  semesterReportSubmitted: boolean;
}

export interface CertificateFactsReader {
  factsFor(input: { assignmentId: string | null; periodId: string; tutorId: string }): Promise<CertificateFacts>;
  /** Grado académico que se antepone al nombre en el certificado («Mg.», «Dr.»). */
  degreeOf(userId: string): Promise<string | null>;
  saveDegree(userId: string, degree: string | null): Promise<void>;
}
