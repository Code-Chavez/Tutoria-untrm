import { expect, test } from '@playwright/test';
import { accounts, type Account } from '../support/accounts';
import { api, apiLogin, apiPublic } from '../support/api';
import { PASSWORD, certificateTeacher, ensureIssueImages, list, pdfText, removeAsset, type Named, type Teacher } from '../support/certificates';
import { releaseCycles } from '../support/setup';

// E2E-24 (emisión del certificado del docente tutor, issue #365): se emite en un solo paso. El único requisito de fondo es que el
// docente haya llevado la tutoría (designación aceptada y una sesión realizada) y para el documento hacen falta los dos logos y la
// firma de quien emite. No hay revisión, aprobación ni resolución. El número es correlativo, no hay marcas de demostración, un
// certificado vigente por docente, escuela y periodo, y la anulación no reutiliza el número. Datos ficticios; necesita Mailpit.
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const SCHOOL = 'Ingeniería de Sistemas';
const CYCLES = [4, 5];
const NUMBER = /^\d{3,}-\d{4}\/UNTRM\/[A-Z]+-[A-Z]+$/;

interface Issued {
  id: string;
  number: string;
  status: string;
}

const s = {
  adminToken: '',
  issuerToken: '',
  outsiderToken: '',
  school: { id: '', name: '' },
  otherSchool: { id: '', name: '' },
  periodId: '',
  held: undefined as unknown as Teacher,
  idle: undefined as unknown as Teacher,
  certificate: undefined as unknown as Issued,
};

const admin = (method: string, path: string, body?: unknown) => api(s.adminToken, method, path, body);
const issue = (token: string, tutorId: string, extra: Record<string, unknown> = {}) =>
  api<{ certificate: Issued; error?: string }>(token, 'POST', '/certificates', { tutorId, periodId: s.periodId, schoolId: s.school.id, ...extra });

async function account(label: string, permissions: string[], schoolId: string): Promise<string> {
  const role = await api<{ role: Named }>(s.adminToken, 'POST', '/roles', { name: `Emision ${label} E2E ${stamp}`, description: 'Ficticio (E2E)', permissions });
  expect(role.status).toBe(201);
  const who: Account = { email: `emision.${label}.${stamp}@untrm.edu.pe`, password: PASSWORD, role: label, greeting: 'Cuenta' };
  const created = await api<{ user: { id: string }; invitation: { link: string } }>(s.adminToken, 'POST', '/users', { email: who.email, firstName: 'Cuenta', lastName: `Emision ${label}`, roleId: role.body.role.id });
  expect(created.status).toBe(201);
  expect((await apiPublic('POST', '/auth/reset-password', { token: created.body.invitation.link.split('/').pop(), newPassword: PASSWORD })).status).toBe(200);
  expect((await admin('PUT', `/users/${created.body.user.id}/access`, { kind: 'SCHOOLS', schoolIds: [schoolId] })).status).toBe(200);
  return apiLogin(who);
}

test.beforeAll(async () => {
  s.adminToken = await apiLogin(accounts.admin);
  const schools = list<Named>((await admin('GET', '/schools')).body, 'schools');
  s.school = schools.find((x) => x.name === SCHOOL)!;
  s.otherSchool = schools.find((x) => x.id !== s.school.id)!;
  s.periodId = ((await admin('GET', '/periods/current')).body as { period: { id: string } }).period.id;
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test.afterAll(async () => {
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test('1. preparación: un docente con una sesión realizada, otro sin sesiones, una cuenta emisora de la escuela y otra de otra escuela', async () => {
  const base = { adminToken: s.adminToken, schoolId: s.school.id };
  s.held = await certificateTeacher({ ...base, cycle: CYCLES[0]!, email: `emision.docente.${stamp}@untrm.edu.pe`, lastName: `Ficticio Emision ${stamp}`, held: true });
  s.idle = await certificateTeacher({ ...base, cycle: CYCLES[1]!, email: `emision.sinsesion.${stamp}@untrm.edu.pe`, lastName: `Ficticio Sinsesion ${stamp}` });
  const permissions = ['certificados:consultar', 'certificados:emitir', 'certificados:descargar'];
  s.issuerToken = await account('emisora', permissions, s.school.id);
  s.outsiderToken = await account('ajena', permissions, s.otherSchool.id);
});

test('2. la lista de docentes por certificar dice qué tutoría llevó cada uno', async () => {
  const res = await api<{ candidates: { tutorId: string; sessionsHeld: number }[] }>(s.issuerToken, 'GET', `/certificates/candidates?periodId=${s.periodId}&schoolId=${s.school.id}`);
  expect(res.status).toBe(200);
  expect(res.body.candidates.find((c) => c.tutorId === s.held.id)?.sessionsHeld).toBe(1);
  expect(res.body.candidates.find((c) => c.tutorId === s.idle.id)?.sessionsHeld).toBe(0);
});

test('3. sin logos o sin la firma de quien emite no se genera nada y se dice qué falta', async () => {
  await ensureIssueImages(s.adminToken, s.school.id, s.issuerToken);
  expect(await removeAsset(s.issuerToken, s.school.id, 'signature')).toBe(204);
  const unsigned = await issue(s.issuerToken, s.held.id);
  expect(unsigned.status).toBe(409);
  expect(unsigned.body.error).toContain('tu firma');
  await ensureIssueImages(s.adminToken, s.school.id, s.issuerToken);
});

test('4. un docente sin sesiones realizadas, una escuela ajena y una petición sin sesión se rechazan', async () => {
  const idle = await issue(s.issuerToken, s.idle.id);
  expect(idle.status).toBe(409);
  expect(idle.body.error).toContain('sesión de tutoría');
  expect((await issue(s.outsiderToken, s.held.id)).status).toBe(404);
  expect((await issue('', s.held.id)).status).toBe(401);
  expect((await issue(s.held.token, s.held.id)).status).toBe(403);
});

test('5. se emite en un solo paso: número de registro, PDF con los datos reales y sin nada de demostración', async () => {
  const created = await issue(s.issuerToken, s.held.id, { tutorDegree: 'Mg.' });
  expect(created.status, created.body.error).toBe(201);
  s.certificate = created.body.certificate;
  expect(s.certificate.status).toBe('EMITIDO');
  expect(s.certificate.number).toMatch(NUMBER);

  const text = await pdfText(s.issuerToken, s.certificate.id);
  expect(text).toContain('CERTIFICADO');
  expect(text).toContain(`Mg. ${s.held.fullName.toUpperCase()}`);
  expect(text).toContain(`REG. ${s.certificate.number}`);
  expect(text).toContain(SCHOOL.slice(0, 10));
  expect(text).not.toMatch(/demostraci|sin valor|DEMO|resoluci/i);
});

test('6. no hay dos certificados vigentes del mismo docente y la descarga respeta el alcance', async () => {
  expect((await issue(s.adminToken, s.held.id)).status).toBe(409);
  const issuedList = await api<{ certificates: Issued[] }>(s.issuerToken, 'GET', `/certificates?schoolId=${s.school.id}`);
  expect(issuedList.body.certificates.map((c) => c.id)).toContain(s.certificate.id);
  expect((await api(s.outsiderToken, 'GET', `/certificates/${s.certificate.id}`)).status).toBe(404);
  expect((await api(s.outsiderToken, 'GET', `/certificates/${s.certificate.id}/pdf`)).status).toBe(404);
});

test('7. la anulación pide motivo, solo la hace quien administra y el número no se reutiliza', async () => {
  const path = `/certificates/${s.certificate.id}/void`;
  expect((await api(s.issuerToken, 'POST', path, { reason: 'Motivo ficticio de la prueba' })).status).toBe(403);
  expect((await admin('POST', path, { reason: 'corto' })).status).toBe(400);
  expect((await admin('POST', path, { reason: 'Motivo ficticio de la prueba' })).status).toBe(200);
  expect((await admin('POST', path, { reason: 'Motivo ficticio de la prueba' })).status).toBe(409);

  // Con el anterior anulado se puede emitir otro, con el número siguiente. La firma es la de la administración.
  await ensureIssueImages(s.adminToken, s.school.id);
  const again = await issue(s.adminToken, s.held.id);
  expect(again.status, again.body.error).toBe(201);
  expect(parseInt(again.body.certificate.number, 10)).toBe(parseInt(s.certificate.number, 10) + 1);
  expect(await pdfText(s.adminToken, again.body.certificate.id)).toContain('Mg. '); // el grado quedó guardado en la ficha del docente
});

test('8. emitir y anular quedan en la bitácora', async () => {
  let actions: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const audit = await admin('GET', '/audit?entity=Certificate&pageSize=100');
    expect(audit.status).toBe(200);
    actions = list<{ action: string }>(audit.body, 'items').map((e) => e.action);
    if (actions.includes('CERTIFICATE_VOIDED') && actions.includes('CERTIFICATE_GENERATED')) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  expect(actions).toContain('CERTIFICATE_GENERATED');
  expect(actions).toContain('CERTIFICATE_VOIDED');
});
