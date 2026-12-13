import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'http';
import { prisma } from '../../src/infrastructure/database/prisma';
import { LocalEvidenceStorage } from '../../src/infrastructure/services/LocalEvidenceStorage';
import { TEST_PERIOD_CREATED_AT } from '../helpers/currentPeriod';
import { DEMO_PASSWORD, removeOwnUserTraces } from '../helpers/ownUsers';

/**
 * Emisión del certificado en un paso, descarga y anulación por HTTP real y base real de pruebas: requisitos (tutoría llevada, logos y
 * firma), número correlativo, huella, alcance por escuela, integridad del archivo y concurrencia. Datos PROPIOS (periodo, facultades,
 * escuelas, roles, cuentas, designaciones, sesiones, imágenes, certificados y archivos) que crea y borra. Se omite sin base de datos,
 * salvo REQUIRE_DB_TESTS=1.
 */
const REQUIRE_DB = process.env.REQUIRE_DB_TESTS === '1';
jest.setTimeout(240_000);

const stamp = String(Date.now());
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const NUMBER_FORMAT = /^\d{3,}-\d{4}\/UNTRM\/[A-Z0-9]+-EP[A-Z0-9]+$/;
const IMAGE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=', 'base64');

type Who = 'admin' | 'issuer' | 'downloader' | 'viewer' | 'otherSchool';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('certificado de tutoría: emisión, descarga y anulación', () => {
  let server: http.Server | undefined;
  let baseUrl = '';
  let dbUp = false;
  const tokens = {} as Record<Who, string>;
  let periodId = '';
  let schoolA = { id: '', name: '' };
  let schoolB = { id: '', name: '' };
  let adminId = '';
  let cycle = 0;
  let tutorRoleId = '';
  const storage = new LocalEvidenceStorage();
  const roleIds: string[] = [];
  const userIds: string[] = [];
  const schoolIds: string[] = [];
  const facultyIds: string[] = [];
  const assignmentIds: string[] = [];
  const sessionIds: string[] = [];
  const certificateIds: string[] = [];
  const accountIds = {} as Record<Who, string>;

  const call = (method: string, path: string, who: Who | null, body?: unknown) =>
    fetch(`${baseUrl}/api${path}`, {
      method,
      headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const json = async (res: Response) => (await res.json()) as Record<string, any>;
  const login = async (email: string, password: string) =>
    ((await json(await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }))).data as { accessToken: string }).accessToken;

  async function roleWith(label: string, codes: string[]): Promise<string> {
    const role = await prisma.role.create({ data: { name: `Rol emisión ${label} ${stamp}`, description: 'Rol ficticio de prueba' } });
    roleIds.push(role.id);
    const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
    expect(permissions).toHaveLength(codes.length);
    await prisma.rolePermission.createMany({ data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })) });
    return role.id;
  }

  async function account(label: Who, roleId: string, schoolsScope: string[]): Promise<void> {
    const hash = (await prisma.user.findFirstOrThrow({ where: { email: 'elena.ramirez@untrm.edu.pe' } })).passwordHash;
    const user = await prisma.user.create({ data: { email: `emi-${label}-${stamp}@untrm.edu.pe`, passwordHash: hash, firstName: 'Cuenta', lastName: `Emisión ${label}`, roleId } });
    userIds.push(user.id);
    accountIds[label] = user.id;
    await prisma.userAccessPolicy.create({ data: { userId: user.id, roleId, kind: 'SCHOOLS', schoolIds: schoolsScope } });
  }

  async function makeTutor(label: string, { sessions = 1 } = {}): Promise<string> {
    const hash = (await prisma.user.findFirstOrThrow({ where: { email: 'elena.ramirez@untrm.edu.pe' } })).passwordHash;
    const user = await prisma.user.create({
      data: { email: `emi-doc-${label}-${stamp}@untrm.edu.pe`, passwordHash: hash, firstName: 'Docente', lastName: `Ficticio ${label}`, roleId: tutorRoleId, schoolId: schoolA.id },
    });
    userIds.push(user.id);
    cycle += 1;
    const assignment = await prisma.cycleTutorAssignment.create({ data: { periodId, schoolId: schoolA.id, cycle, tutorId: user.id, assignedById: adminId, acceptanceStatus: 'ACEPTADA', respondedAt: new Date() } });
    assignmentIds.push(assignment.id);
    for (let i = 0; i < sessions; i += 1) {
      const session = await prisma.session.create({
        data: { tutorId: user.id, topic: 'Tutoría de prueba', scheduledAt: new Date(`2026-03-0${i + 1}T15:00:00.000Z`), durationMinutes: 45, endsAt: new Date(`2026-03-0${i + 1}T15:45:00.000Z`) },
      });
      sessionIds.push(session.id);
    }
    return user.id;
  }

  const issue = (who: Who | null, tutorId: string, over: Record<string, unknown> = {}) => call('POST', '/certificates', who, { tutorId, periodId, schoolId: schoolA.id, ...over });
  const issued = async (who: Who, tutorId: string, over: Record<string, unknown> = {}) => {
    const res = await issue(who, tutorId, over);
    expect(res.status).toBe(201);
    const certificate = (await json(res)).certificate;
    certificateIds.push(certificate.id);
    return certificate;
  };

  const upload = (who: Who, kind: string, file: Buffer = IMAGE, school = schoolA.id) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file)]), 'archivo.png');
    return fetch(`${baseUrl}/api/certificates/visual-settings/${school}/${kind}`, { method: 'PUT', headers: { Authorization: `Bearer ${tokens[who]}` }, body: form });
  };

  const storedFile = async (id: string) => {
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id }, select: { unsignedStorageKey: true, unsignedSha256: true } });
    return { key: row.unsignedStorageKey as string, sha: row.unsignedSha256 as string, path: storage.resolvePath(row.unsignedStorageKey as string) };
  };

  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbUp = true;
    } catch (error) {
      if (REQUIRE_DB) throw new Error(`REQUIRE_DB_TESTS=1 pero no hay base de datos: ${String(error)}`);
      console.warn('Sin base de datos: se omite la prueba HTTP de generación de certificados.');
      return;
    }
    const reference = await prisma.school.findFirstOrThrow({ where: { name: 'Ingeniería de Sistemas' } });
    for (const label of ['A', 'B']) {
      const faculty = await prisma.faculty.create({ data: { name: `Facultad de Emisión ${label} ${stamp}` } });
      facultyIds.push(faculty.id);
      const school = await prisma.school.create({ data: { name: `Escuela de Emisión ${label} ${stamp}`, facultyId: faculty.id, campusId: reference.campusId } });
      schoolIds.push(school.id);
    }
    schoolA = { id: schoolIds[0]!, name: `Escuela de Emisión A ${stamp}` };
    schoolB = { id: schoolIds[1]!, name: `Escuela de Emisión B ${stamp}` };
    periodId = (await prisma.academicPeriod.create({ data: { name: `Prueba emisión ${stamp}`, startDate: new Date('2026-01-05'), endDate: new Date('2026-06-30'), isActive: true, createdAt: TEST_PERIOD_CREATED_AT } })).id;
    adminId = (await prisma.user.findFirstOrThrow({ where: { email: '7183255722@untrm.edu.pe' } })).id;
    tutorRoleId = (await prisma.role.findFirstOrThrow({ where: { name: 'Docente Tutor' } })).id;

    await account('issuer', await roleWith('emisor', ['certificados:emitir', 'certificados:descargar', 'certificados:consultar']), [schoolA.id]);
    await account('downloader', await roleWith('descarga', ['certificados:descargar', 'certificados:consultar']), [schoolA.id]);
    await account('viewer', await roleWith('consulta', ['certificados:consultar']), [schoolA.id]);
    await account('otherSchool', await roleWith('otra-escuela', ['certificados:emitir', 'certificados:descargar', 'certificados:administrar', 'certificados:consultar']), [schoolB.id]);

    const { default: app } = await import('../../src/app');
    const listening = app.listen(0);
    await new Promise<void>((resolve) => listening.once('listening', () => resolve()));
    server = listening;
    const address = listening.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    baseUrl = `http://localhost:${address.port}`;
    tokens.admin = await login('7183255722@untrm.edu.pe', 'Admin2026!');
    for (const who of ['issuer', 'downloader', 'viewer', 'otherSchool'] as Who[]) tokens[who] = await login(`emi-${who}-${stamp}@untrm.edu.pe`, DEMO_PASSWORD);
  });

  afterAll(async () => {
    const running = server;
    if (running) await new Promise((resolve) => running.close(resolve));
    if (dbUp) {
      // Los PDF guardados se borran del disco antes de borrar el trámite que los referencia.
      const files = await prisma.certificate.findMany({ where: { id: { in: certificateIds }, unsignedStorageKey: { not: null } }, select: { unsignedStorageKey: true } });
      for (const f of files) await storage.delete(f.unsignedStorageKey as string);
      await prisma.certificateEvidence.deleteMany({ where: { certificateId: { in: certificateIds } } });
      await prisma.certificate.deleteMany({ where: { id: { in: certificateIds } } });
      // El contador no tiene columna `id`: el registro de origen de las pruebas no lo ve, así que se borra aquí.
      await prisma.certificateSequence.deleteMany({ where: { scope: { contains: '-EP' } } });
      await prisma.certificateVisualAsset.deleteMany({ where: { OR: [{ key: 'universityLogo' }, ...facultyIds.map((id) => ({ key: { contains: id } })), ...schoolIds.map((id) => ({ key: { contains: id } }))] } });
      await prisma.certificateSchoolSettings.deleteMany({ where: { schoolId: { in: schoolIds } } });
      await prisma.session.deleteMany({ where: { id: { in: sessionIds } } });
      await prisma.cycleTutorAssignment.deleteMany({ where: { id: { in: assignmentIds } } });
      await prisma.userAccessPolicy.deleteMany({ where: { userId: { in: userIds } } });
      await removeOwnUserTraces(prisma, userIds, certificateIds);
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: roleIds } } });
      await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.academicPeriod.deleteMany({ where: { id: periodId } });
      await prisma.school.deleteMany({ where: { id: { in: schoolIds } } });
      await prisma.faculty.deleteMany({ where: { id: { in: facultyIds } } });
    }
    await prisma.$disconnect();
  });

  const guard = (fn: () => Promise<void>) => async () => {
    if (!dbUp) return;
    await fn();
  };

  describe('requisitos', () => {
    let tutor = '';
    beforeAll(async () => {
      if (dbUp) tutor = await makeTutor('requisitos');
    });

    it('exige sesión y `certificados:emitir`, dentro de la escuela propia', guard(async () => {
      expect((await issue(null, tutor)).status).toBe(401);
      expect((await issue('viewer', tutor)).status).toBe(403);
      expect((await issue('downloader', tutor)).status).toBe(403);
      expect((await issue('otherSchool', tutor)).status).toBe(404);
    }));

    it('no emite sin los logos ni la firma de quien emite, y dice cuáles faltan', guard(async () => {
      const res = await issue('issuer', tutor);
      expect(res.status).toBe(409);
      expect((await json(res)).error).toMatch(/logo de la universidad.*logo de la facultad.*tu firma/);
      expect((await upload('admin', 'universityLogo')).status).toBe(204);
      expect((await upload('admin', 'facultyLogo')).status).toBe(204);
      expect((await upload('issuer', 'universityLogo')).status).toBe(403);
      expect((await json(await issue('issuer', tutor))).error).toMatch(/tu firma/);
      expect((await upload('issuer', 'signature')).status).toBe(204);
      expect(await prisma.certificate.count({ where: { tutorId: tutor } })).toBe(0);
    }));

    it('no emite a un docente que no llevó ninguna sesión', guard(async () => {
      const res = await issue('issuer', await makeTutor('sin-sesiones', { sessions: 0 }));
      expect(res.status).toBe(409);
      expect((await json(res)).error).toMatch(/sesión de tutoría realizada/);
    }));

    it('el diseño de fondo admite un PDF válido y rechaza uno dañado', guard(async () => {
      expect((await upload('admin', 'design', Buffer.from('%PDF-1.4 roto'))).status).toBe(400);
      expect((await upload('admin', 'design', IMAGE)).status).toBe(204);
      expect((await call('DELETE', `/certificates/visual-settings/${schoolA.id}/design`, 'admin')).status).toBe(204);
    }));
  });

  describe('emisión', () => {
    it('emite en un paso: número correlativo, grado guardado, huella y bitácora', guard(async () => {
      const first = await issued('issuer', await makeTutor('uno'), { tutorDegree: ' Mg. ' });
      const second = await issued('issuer', await makeTutor('dos'));
      expect(first).toMatchObject({ status: 'EMITIDO', hasPdf: true });
      expect(first.number).toMatch(NUMBER_FORMAT);
      expect(Number(second.number.split('-')[0])).toBe(Number(first.number.split('-')[0]) + 1);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: first.tutorId } })).academicDegree).toBe('Mg.');
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: first.id } });
      expect(row.isDemo).toBe(false);
      expect(row.snapshot).toMatchObject({ tutorDegree: 'Mg.', sessionsHeld: 1, signatoryName: 'Cuenta Emisión issuer' });
      expect(await prisma.auditLog.count({ where: { entityId: first.id, action: 'CERTIFICATE_GENERATED' } })).toBe(1);

      const download = await call('GET', `/certificates/${first.id}/pdf`, 'downloader');
      expect(download.status).toBe(200);
      const bytes = Buffer.from(await download.arrayBuffer());
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(first.pdfSha256);
    }));

    it('dos emisiones simultáneas del mismo docente dejan un solo certificado', guard(async () => {
      const tutor = await makeTutor('simultaneo');
      const results = await Promise.all([issue('issuer', tutor), issue('issuer', tutor)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const rows = await prisma.certificate.findMany({ where: { tutorId: tutor } });
      expect(rows).toHaveLength(1);
      certificateIds.push(rows[0]!.id);
    }));

    it('un trámite de demostración anterior no se muestra ni impide emitir', guard(async () => {
      const tutor = await makeTutor('antes');
      const demo = await prisma.certificate.create({ data: { periodId, schoolId: schoolA.id, tutorId: tutor, createdById: adminId, status: 'APROBADO', isDemo: true } });
      certificateIds.push(demo.id);
      expect((await call('GET', `/certificates/${demo.id}`, 'admin')).status).toBe(404);
      await issued('issuer', tutor);
    }));
  });

  describe('descarga y anulación', () => {
    it('no entrega un archivo alterado ni a otra escuela', guard(async () => {
      const certificate = await issued('issuer', await makeTutor('integridad'));
      expect((await call('GET', `/certificates/${certificate.id}/pdf`, 'otherSchool')).status).toBe(404);
      expect((await call('GET', `/certificates/${certificate.id}/pdf`, 'viewer')).status).toBe(403);
      expect((await call('GET', `/certificates/${UNKNOWN_ID}/pdf`, 'issuer')).status).toBe(404);
      const file = await storedFile(certificate.id);
      await fs.appendFile(file.path, 'x');
      expect((await call('GET', `/certificates/${certificate.id}/pdf`, 'issuer')).status).toBe(500);
    }));

    it('anular exige permiso y motivo, y permite emitir otro con número nuevo', guard(async () => {
      const tutor = await makeTutor('anula');
      const certificate = await issued('issuer', tutor);
      const voidIt = (who: Who, reason?: string) => call('POST', `/certificates/${certificate.id}/void`, who, { reason });
      expect((await voidIt('issuer', 'Motivo suficientemente largo')).status).toBe(403);
      expect((await voidIt('admin', 'corto')).status).toBe(400);
      expect((await voidIt('admin', 'El nombre salió mal escrito')).status).toBe(200);
      expect((await voidIt('admin', 'El nombre salió mal escrito')).status).toBe(409);
      const again = await issued('issuer', tutor);
      expect(again.number).not.toBe(certificate.number);
    }));
  });

  describe('docentes por certificar', () => {
    it('lista a quien aceptó y no tiene certificado, con sus sesiones y grado', guard(async () => {
      const pending = await makeTutor('pendiente', { sessions: 2 });
      const res = await call('GET', `/certificates/candidates?periodId=${periodId}`, 'issuer');
      expect(res.status).toBe(200);
      const candidates = (await json(res)).candidates as { tutorId: string; sessionsHeld: number }[];
      expect(candidates.find((c) => c.tutorId === pending)).toMatchObject({ sessionsHeld: 2, academicDegree: null });
      expect((await call('GET', `/certificates/candidates?periodId=${periodId}`, 'viewer')).status).toBe(403);
    }));
  });
});
