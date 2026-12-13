import { createHash } from 'node:crypto';
import { CertificatePdfRenderer } from '@application/ports/CertificatePdfRenderer';
import { EvidenceStorage, StoredFileReader } from '@application/ports/EvidenceStorage';
import { CERTIFICATE_TEMPLATE, DEFAULT_CERTIFICATE_CITY, composeCertificateText, peruDate } from '@domain/certification/certificateDocument';
import { deriveAcronym, formatCertificateNumber, schoolRegistryAcronym } from '@domain/certification/certificateNumber';
import { AcademicPeriodRepository } from '@domain/repositories/AcademicPeriodRepository';
import { AuditLogRepository } from '@domain/repositories/AuditLogRepository';
import { CampusRepository } from '@domain/repositories/CampusRepository';
import { CertificateFactsReader } from '@domain/repositories/CertificateFactsReader';
import { CertificateRecord, CertificateRepository } from '@domain/repositories/CertificateRepository';
import { CertificateSchoolSettingsRepository } from '@domain/repositories/CertificateSchoolSettingsRepository';
import { CertificateTemplateRepository } from '@domain/repositories/CertificateTemplateRepository';
import { CertificateWorkflowRepository } from '@domain/repositories/CertificateWorkflowRepository';
import { CycleTutorRepository } from '@domain/repositories/CycleTutorRepository';
import { FacultyRepository } from '@domain/repositories/FacultyRepository';
import { SchoolRepository } from '@domain/repositories/SchoolRepository';
import { UserRepository } from '@domain/repositories/UserRepository';
import { CertificateNotFoundError, CertificateScope, CertificateScopeResolver } from './CertificateQueryUseCases';
import type { CertificateAssetKind, CertificateVisualSettings } from './CertificateVisualSettings';

/** Datos de entrada que no cumplen las reglas (falta un motivo, un docente que no existe…). */
export class InvalidCertificateInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCertificateInputError';
  }
}

/** La acción no procede en el estado actual del certificado. */
export class CertificateStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateStateError';
  }
}

/** El docente no llevó la tutoría en esa escuela y periodo. */
export class CertificateNotEligibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateNotEligibleError';
  }
}

/** Falta algo para generar el documento (un logotipo, la firma de quien emite, datos de la escuela…). */
export class CertificateNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateNotReadyError';
  }
}

/** La escuela está fuera del alcance de quien actúa: se responde como si no existiera. */
export class CertificateSchoolNotFoundError extends Error {
  constructor() {
    super('Escuela no encontrada');
    this.name = 'CertificateSchoolNotFoundError';
  }
}

/** El archivo guardado ya no coincide con su huella (o no existe): no se entrega. */
export class CertificateFileIntegrityError extends Error {
  constructor() {
    super('El archivo del certificado no coincide con su huella registrada y no se entrega; avisa a la administración');
    this.name = 'CertificateFileIntegrityError';
  }
}

const sha256 = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex');
const covers = (scope: CertificateScope, schoolId: string): boolean => scope.kind === 'ALL' || scope.schoolIds.includes(schoolId);

const REQUIRED_IMAGES: [CertificateAssetKind, string][] = [
  ['universityLogo', 'el logo de la universidad'],
  ['facultyLogo', 'el logo de la facultad'],
  ['signature', 'tu firma'],
];

export interface IssueCertificateInput {
  tutorId: string;
  periodId: string;
  schoolId: string;
  /** Sede donde se emite, cuando la escuela se dicta en varias: su ciudad va en la fecha. */
  campusId?: string | null;
  /** Grado académico del docente; si llega (aunque sea vacío) queda guardado en su ficha. */
  tutorDegree?: string | null;
}

export interface IssueCertificateDeps {
  schools: SchoolRepository;
  faculties: FacultyRepository;
  users: UserRepository;
  periods: AcademicPeriodRepository;
  cycleTutors: CycleTutorRepository;
  facts: CertificateFactsReader;
  templates: CertificateTemplateRepository;
  renderer: CertificatePdfRenderer;
  campuses: Pick<CampusRepository, 'findById'> & Partial<Pick<CampusRepository, 'campusIdsOf'>>;
  schoolSettings: Pick<CertificateSchoolSettingsRepository, 'find'>;
  visuals: Pick<CertificateVisualSettings, 'forDocument'>;
  storage: EvidenceStorage;
}

/**
 * Emite el certificado en un solo paso. El único requisito de fondo es que el docente haya llevado la tutoría: designación aceptada
 * en esa escuela y periodo y al menos una sesión realizada. El registro, el número y la referencia al archivo se escriben en la misma
 * transacción: si algo falla no queda nada, el número no se consume y el archivo guardado se borra.
 */
export class IssueCertificateUseCase {
  constructor(
    private readonly scopes: CertificateScopeResolver,
    private readonly workflow: CertificateWorkflowRepository,
    private readonly audit: AuditLogRepository,
    private readonly deps: IssueCertificateDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(requesterId: string, input: IssueCertificateInput, ip?: string | null): Promise<CertificateRecord> {
    const scope = await this.scopes.resolve(requesterId);
    const school = await this.deps.schools.findById(input.schoolId);
    if (!school || !covers(scope, school.id)) throw new CertificateSchoolNotFoundError();
    const period = await this.deps.periods.findById(input.periodId);
    if (!period) throw new InvalidCertificateInputError('El periodo no existe');
    const tutor = await this.deps.users.findById(input.tutorId);
    if (!tutor || tutor.isActive === false) throw new InvalidCertificateInputError('El docente no existe o está inactivo');
    const degree = typeof input.tutorDegree === 'string' ? input.tutorDegree.trim().replace(/\s+/g, ' ') : undefined;
    if (degree !== undefined && (degree.length > 20 || /\p{Cc}/u.test(degree))) throw new InvalidCertificateInputError('El grado académico admite hasta 20 caracteres (por ejemplo, «Mg.»)');

    const accepted = (await this.deps.cycleTutors.listByTutor(period.id, tutor.id)).find((a) => a.schoolId === school.id && a.acceptanceStatus === 'ACEPTADA');
    if (!accepted) throw new CertificateNotEligibleError('El docente no tiene una designación aceptada en esa escuela y periodo');
    const facts = await this.deps.facts.factsFor({ assignmentId: accepted.id, periodId: period.id, tutorId: tutor.id });
    if (facts.sessionsHeld < 1) throw new CertificateNotEligibleError('El docente todavía no tiene ninguna sesión de tutoría realizada en el periodo');

    const faculty = (await this.deps.faculties.findAll()).find((f) => f.id === school.facultyId);
    if (!faculty) throw new CertificateNotReadyError('La escuela no tiene una facultad registrada');
    const visuals = await this.deps.visuals.forDocument(requesterId, school.id, faculty.id);
    const missing = REQUIRED_IMAGES.filter(([kind]) => !visuals[kind]).map(([, label]) => label);
    if (missing.length > 0) throw new CertificateNotReadyError(`Antes de emitir, carga en «Diseño del certificado»: ${missing.join(', ')}`);

    // Una escuela puede dictarse en varias sedes: quien emite elige y se imprime la ciudad; sin elegir, la principal.
    if (input.campusId) {
      const taughtIn = (await this.deps.campuses.campusIdsOf?.(school.id)) ?? (school.campusId ? [school.campusId] : []);
      if (!taughtIn.includes(input.campusId)) throw new InvalidCertificateInputError('La escuela no se dicta en la sede elegida');
    }
    const campusId = input.campusId || school.campusId || null;
    const campus = campusId ? await this.deps.campuses.findById(campusId) : null;

    const configured = await this.deps.schoolSettings.find(school.id);
    const signer = await this.deps.users.findById(requesterId);
    const signerDegree = await this.deps.facts.degreeOf(requesterId);
    const signatoryName = configured?.signatoryName || [signerDegree, signer?.firstName, signer?.lastName].filter(Boolean).join(' ');
    const tutorDegree = degree === undefined ? await this.deps.facts.degreeOf(tutor.id) : degree || null;
    const template = await this.deps.templates.ensure({ ...CERTIFICATE_TEMPLATE, isDemo: false });

    let savedKey: string | undefined;
    let issued: CertificateRecord;
    try {
      issued = await this.workflow.issue({ periodId: period.id, schoolId: school.id, tutorId: tutor.id, assignmentId: accepted.id, createdById: requesterId }, async (tools) => {
        const issuedOn = this.now();
        const year = peruDate(issuedOn).getUTCFullYear();
        const facultyAcronym = deriveAcronym(faculty.name);
        const schoolAcronym = schoolRegistryAcronym(school.name);
        const number = formatCertificateNumber(await tools.nextSequence(`${facultyAcronym}-${schoolAcronym}`, year), year, facultyAcronym, schoolAcronym);
        const printed = {
          number,
          tutorName: `${tutor.firstName} ${tutor.lastName}`,
          tutorDegree,
          schoolName: school.name,
          facultyName: faculty.name,
          department: configured?.department || school.name,
          periodName: period.name,
          city: campus?.city?.trim() || DEFAULT_CERTIFICATE_CITY,
          issuedOn,
          signatoryName,
          signatoryRole: configured?.signatoryRole || `Director de Escuela de ${school.name}`,
        };
        const buffer = await this.deps.renderer.render(composeCertificateText({ ...printed, title: template.title, bodyTemplate: template.bodyText }), visuals);
        savedKey = await this.deps.storage.save(buffer, `${number}.pdf`);
        return {
          status: 'EMITIDO',
          number,
          templateId: template.id,
          unsignedSha256: sha256(buffer),
          unsignedStorageKey: savedKey,
          snapshot: {
            ...printed,
            tutorId: tutor.id,
            schoolId: school.id,
            facultyId: faculty.id,
            periodId: period.id,
            campusId: campus?.id ?? null,
            campusName: campus?.name ?? null,
            template: { id: template.id, name: template.name, version: template.version, title: template.title },
            visualSignatureOwnerId: requesterId,
            sessionsHeld: facts.sessionsHeld,
          },
        };
      });
    } catch (error) {
      // La transacción no confirmó: el archivo que se alcanzó a guardar queda huérfano y se borra.
      if (savedKey) await this.deps.storage.delete(savedKey).catch(() => undefined);
      throw error;
    }
    if (degree !== undefined) await this.deps.facts.saveDegree(tutor.id, degree || null);
    await this.audit.create({ userId: requesterId, action: 'CERTIFICATE_GENERATED', entity: 'Certificate', entityId: issued.id, details: `${issued.number} → ${issued.status}`, ipAddress: ip ?? null });
    return issued;
  }
}

const REASON_MIN = 10;
const REASON_MAX = 500;

/** Anula un certificado: motivo obligatorio, con quién y cuándo. El número no se reutiliza. */
export class VoidCertificateUseCase {
  constructor(
    private readonly scopes: CertificateScopeResolver,
    private readonly certificates: CertificateRepository,
    private readonly workflow: CertificateWorkflowRepository,
    private readonly audit: AuditLogRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(requesterId: string, id: string, input: { reason?: unknown }, ip?: string | null): Promise<CertificateRecord> {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) throw new InvalidCertificateInputError(`El motivo de la anulación debe tener entre ${REASON_MIN} y ${REASON_MAX} caracteres`);
    const scope = await this.scopes.resolve(requesterId);
    const row = await this.certificates.findById(id);
    if (!row || !covers(scope, row.schoolId)) throw new CertificateNotFoundError();
    const voidedAt = this.now();
    const updated = await this.workflow.transition(id, (current) => {
      if (current.status !== 'EMITIDO') throw new CertificateStateError('El certificado ya está anulado');
      return { status: 'ANULADO', voidedById: requesterId, voidedAt, voidReason: reason };
    });
    if (!updated) throw new CertificateNotFoundError();
    // Nunca se guarda el texto libre en la bitácora: solo qué pasó, con qué certificado y quién.
    await this.audit.create({ userId: requesterId, action: 'CERTIFICATE_VOIDED', entity: 'Certificate', entityId: id, details: `→ ${updated.status}`, ipAddress: ip ?? null });
    return updated;
  }
}

export interface CertificatePdf {
  buffer: Buffer;
  fileName: string;
}

/** Entrega el PDF a quien lo ve; verifica la huella sobre los mismos bytes que envía. Fuera del alcance: «no encontrado». */
export class DownloadCertificatePdfUseCase {
  constructor(
    private readonly scopes: CertificateScopeResolver,
    private readonly certificates: CertificateRepository,
    private readonly reader: StoredFileReader,
  ) {}

  async execute(requesterId: string, id: string): Promise<CertificatePdf> {
    const scope = await this.scopes.resolve(requesterId);
    const row = await this.certificates.findById(id);
    if (!row || !covers(scope, row.schoolId)) throw new CertificateNotFoundError();
    const location = await this.certificates.pdfLocationOf(id);
    if (!location || !row.number) throw new CertificateStateError('El certificado no tiene un PDF');
    let buffer: Buffer;
    try {
      buffer = await this.reader.read(location.storageKey);
    } catch {
      throw new CertificateFileIntegrityError();
    }
    if (sha256(buffer) !== location.sha256) throw new CertificateFileIntegrityError();
    return { buffer, fileName: `certificado-${row.number}`.replace(/[^A-Za-z0-9._-]+/g, '-') + '.pdf' };
  }
}
