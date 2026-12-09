import { CertificateRecord } from './CertificateRepository';

export interface NewCertificate {
  periodId: string;
  schoolId: string;
  tutorId: string;
  assignmentId: string | null;
  createdById: string;
}

/** Lo que se escribe al emitir o anular; los campos ausentes no se tocan. */
export interface CertificatePatch {
  status: string;
  voidedById?: string | null;
  voidedAt?: Date | null;
  voidReason?: string | null;
  number?: string;
  templateId?: string;
  snapshot?: unknown;
  unsignedSha256?: string;
  unsignedStorageKey?: string;
}

/** Lo que `decide` puede usar dentro de la transacción. */
export interface TransitionTools {
  /** Siguiente número del contador del ámbito y año, tomado en esta misma transacción: si se revierte, no se consume. */
  nextSequence(scope: string, year: number): Promise<number>;
}

/** Ya hay un certificado vigente para ese docente, escuela y periodo (lo impone la base de datos). */
export class CertificateAlreadyExistsError extends Error {
  constructor() {
    super('Ese docente ya tiene un certificado vigente en esa escuela y periodo; anúlalo antes de emitir otro');
    this.name = 'CertificateAlreadyExistsError';
  }
}

export interface CertificateWorkflowRepository {
  /** Crea el certificado y completa sus datos en una sola transacción: si `decide` falla no queda nada ni se consume número. */
  issue(input: NewCertificate, decide: (tools: TransitionTools) => Promise<CertificatePatch>): Promise<CertificateRecord>;
  /** Bloquea la fila antes de decidir. Devuelve null si no existe. `decide` puede lanzar: entonces no se escribe nada. */
  transition(id: string, decide: (current: CertificateRecord) => CertificatePatch): Promise<CertificateRecord | null>;
}
