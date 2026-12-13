import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaCertificateSequenceRepository } from './PrismaCertificateSequenceRepository';
import { CertificateRecord } from '@domain/repositories/CertificateRepository';
import { CertificateAlreadyExistsError, CertificatePatch, CertificateWorkflowRepository, NewCertificate, TransitionTools } from '@domain/repositories/CertificateWorkflowRepository';

const CERTIFICATE_SELECT = {
  id: true,
  createdAt: true,
  updatedAt: true,
  periodId: true,
  schoolId: true,
  tutorId: true,
  assignmentId: true,
  createdById: true,
  status: true,
  isDemo: true,
  number: true,
  templateId: true,
  unsignedStorageKey: true,
  unsignedSha256: true,
  approvedById: true,
  approvedAt: true,
  voidedById: true,
  voidedAt: true,
  voidReason: true,
  reviewNote: true,
} as const;

type Row = Omit<CertificateRecord, 'hasUnsignedPdf' | 'pdfSha256'> & { unsignedStorageKey: string | null; unsignedSha256: string | null };
const toRecord = ({ unsignedStorageKey, unsignedSha256, ...rest }: Row): CertificateRecord => ({ ...rest, hasUnsignedPdf: unsignedStorageKey !== null, pdfSha256: unsignedSha256 });

const toData = ({ snapshot, ...rest }: CertificatePatch) => ({ ...rest, ...(snapshot !== undefined && { snapshot: snapshot as Prisma.InputJsonValue }) });

export class PrismaCertificateWorkflowRepository implements CertificateWorkflowRepository {
  constructor(private readonly prisma: PrismaClient) {}

  issue(input: NewCertificate, decide: (tools: TransitionTools) => Promise<CertificatePatch>): Promise<CertificateRecord> {
    return this.prisma.$transaction(
      async (tx) => {
        let id: string;
        try {
          // La restricción única de la base detiene aquí a la segunda de dos emisiones simultáneas, antes de generar nada.
          id = (await tx.certificate.create({ data: { ...input }, select: { id: true } })).id;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new CertificateAlreadyExistsError();
          throw error;
        }
        const patch = await decide({ nextSequence: (scope, year) => new PrismaCertificateSequenceRepository(tx).next(scope, year) });
        return toRecord(await tx.certificate.update({ where: { id }, data: toData(patch), select: CERTIFICATE_SELECT }));
      },
      // Incluye generar el PDF y guardarlo (puede ser en un almacenamiento remoto).
      { timeout: 30_000 },
    );
  }

  transition(id: string, decide: (current: CertificateRecord) => CertificatePatch): Promise<CertificateRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM certificates WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) return null;
      const current = toRecord(await tx.certificate.findUniqueOrThrow({ where: { id }, select: CERTIFICATE_SELECT }));
      return toRecord(await tx.certificate.update({ where: { id }, data: toData(decide(current)), select: CERTIFICATE_SELECT }));
    });
  }
}
