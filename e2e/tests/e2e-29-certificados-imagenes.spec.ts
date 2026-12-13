import { expect, test, type Page } from '@playwright/test';
import { accounts, type Account } from '../support/accounts';
import { api, apiLogin, apiPublic } from '../support/api';
import { expectNoSeriousViolations } from '../support/a11y';
import { IMAGES, PASSWORD, certificateTeacher, imageCount, list, pdfBytes, pdfText, png, removeAsset, uploadAsset, type Named, type Teacher } from '../support/certificates';
import { releaseCycles } from '../support/setup';
import { loginUi } from '../support/ui';

// E2E-29 (imágenes y diseño del certificado): la administración guarda en «Diseño del certificado» el logo de la universidad, el de la
// facultad, otro logo, el sello de fondo, un diseño en PDF y su firma; los certificados que se generan después los incorporan y los ya
// emitidos no cambian. Una cuenta de la escuela sin permiso de marca solo puede guardar su firma, y esa firma no la usa otra cuenta. Los
// archivos dañados o demasiado grandes se rechazan sin guardar nada. La sección se usa en pantalla ancha y en 375 px sin desbordar.
// Además, la ciudad de la fecha es la de la sede, y el título, el departamento y quien firma se configuran desde la pantalla.
// Todo con docentes, cuentas e imágenes de datos ficticios; necesita la bandeja de correo de pruebas (Mailpit).
test.describe.configure({ mode: 'serial' });

const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3000/api';
const stamp = Date.now().toString(36);
const SCHOOL = 'Ingeniería de Sistemas';
const CYCLE = 10;
const KINDS = ['universityLogo', 'facultyLogo', 'extraLogo', 'watermark', 'design', 'signature'] as const;
type Kind = (typeof KINDS)[number];
const LABELS: Record<Kind, string> = {
  universityLogo: 'Logo de la universidad',
  facultyLogo: 'Logo de la facultad',
  extraLogo: 'Otro logo (opcional)',
  watermark: 'Sello de fondo',
  design: 'Diseño de fondo (opcional)',
  signature: 'Mi firma',
};

interface Asset {
  kind: string;
  configured: boolean;
  editable: boolean;
}

const s = {
  adminToken: '',
  issuerToken: '',
  outsiderToken: '',
  periodId: '',
  school: { id: '', name: '' },
  otherSchool: { id: '', name: '' },
  teacher: undefined as unknown as Teacher,
  current: '',
  baselineId: '',
  configuredId: '',
};

const admin = (method: string, path: string, body?: unknown) => api(s.adminToken, method, path, body);
const assets = async (token: string, schoolId: string) => {
  const res = await api<{ assets: Asset[] }>(token, 'GET', `/certificates/visual-settings/${schoolId}`);
  return { status: res.status, assets: res.body?.assets ?? [] };
};
const issue = (token: string, extra: Record<string, unknown> = {}) =>
  api<{ certificate: { id: string; number: string }; error?: string }>(token, 'POST', '/certificates', { tutorId: s.teacher.id, periodId: s.periodId, schoolId: s.school.id, ...extra });

/** Anula el certificado vigente del docente (si lo hay): así puede emitirse otro y ver qué cambia. */
async function voidCurrent(): Promise<void> {
  if (s.current) expect((await admin('POST', `/certificates/${s.current}/void`, { reason: 'Se vuelve a emitir en la prueba' })).status).toBe(200);
  s.current = '';
}
async function reissue(extra: Record<string, unknown> = {}, token = s.adminToken): Promise<string> {
  await voidCurrent();
  const created = await issue(token, extra);
  expect(created.status, created.body.error).toBe(201);
  s.current = created.body.certificate.id;
  return s.current;
}

async function openDesign(page: Page) {
  await page.goto(`/certificados?escuela=${s.school.id}`);
  await page.getByText('Diseño del certificado', { exact: true }).click();
  await expect(page.getByText(/Cargando configuración/)).toHaveCount(0);
}
const form = (page: Page, kind: Kind) => page.locator('form', { has: page.getByLabel(LABELS[kind], { exact: true }) });

test.beforeAll(async () => {
  s.adminToken = await apiLogin(accounts.admin);
  const schools = list<Named>((await admin('GET', '/schools')).body, 'schools');
  s.school = schools.find((x) => x.name === SCHOOL)!;
  s.otherSchool = schools.find((x) => x.id !== s.school.id)!;
  expect(s.school && s.otherSchool, 'dos escuelas sembradas').toBeTruthy();
  s.periodId = ((await admin('GET', '/periods/current')).body as { period: { id: string } }).period.id;
  await releaseCycles(SCHOOL, accounts.tutor.email, [CYCLE]);
});

test.afterAll(async () => {
  // El diseño de fondo y los adornos no deben quedar para las demás pruebas.
  for (const kind of ['extraLogo', 'watermark', 'design']) await removeAsset(s.adminToken, s.school.id, kind);
  await releaseCycles(SCHOOL, accounts.tutor.email, [CYCLE]);
});

test('1. preparación sin ninguna imagen: un docente que llevó la tutoría, una cuenta de la escuela sin permiso de marca y otra de otra escuela', async () => {
  // Una corrida anterior sobre la misma base pudo dejar imágenes guardadas: se parte sin ninguna.
  for (const kind of KINDS) expect([204, 404]).toContain(await removeAsset(s.adminToken, s.school.id, kind));
  const mk = async (suffix: string, schoolId: string) => {
    const role = await admin('POST', '/roles', { name: `Imagen ${suffix} E2E ${stamp}`, description: 'Ficticio (E2E)', permissions: ['certificados:consultar', 'certificados:emitir', 'certificados:descargar'] });
    expect(role.status).toBe(201);
    const account: Account = { email: `img.${suffix}.${stamp}@untrm.edu.pe`, password: PASSWORD, role: suffix, greeting: 'Cuenta' };
    const user = await api<{ user: { id: string }; invitation: { link: string } }>(s.adminToken, 'POST', '/users', { email: account.email, firstName: 'Cuenta', lastName: `Imagen ${suffix}`, roleId: (role.body as { role: Named }).role.id });
    expect(user.status).toBe(201);
    expect((await apiPublic('POST', '/auth/reset-password', { token: user.body.invitation.link.split('/').pop(), newPassword: PASSWORD })).status).toBe(200);
    expect((await admin('PUT', `/users/${user.body.user.id}/access`, { kind: 'SCHOOLS', schoolIds: [schoolId] })).status).toBe(200);
    return apiLogin(account);
  };
  s.issuerToken = await mk('emisora', s.school.id);
  s.outsiderToken = await mk('ajena', s.otherSchool.id);
  s.teacher = await certificateTeacher({ adminToken: s.adminToken, schoolId: s.school.id, cycle: CYCLE, email: `img.docente.${stamp}@untrm.edu.pe`, lastName: `Ficticio Imagen ${stamp}`, held: true });

  const refused = await issue(s.adminToken);
  expect(refused.status).toBe(409);
  for (const missing of ['el logo de la universidad', 'el logo de la facultad', 'tu firma']) expect(refused.body.error).toContain(missing);
});

test('2. los permisos de edición dependen de la cuenta: la administración edita todo, la emisora solo su firma', async () => {
  const adminView = await assets(s.adminToken, s.school.id);
  expect(adminView.assets.map((a) => a.kind).sort()).toEqual([...KINDS].sort());
  expect(adminView.assets.every((a) => a.editable)).toBe(true);
  expect(adminView.assets.some((a) => a.configured)).toBe(false);

  const issuerView = await assets(s.issuerToken, s.school.id);
  expect(issuerView.assets.filter((a) => a.editable).map((a) => a.kind)).toEqual(['signature']);
  expect((await uploadAsset(s.issuerToken, s.school.id, 'universityLogo', IMAGES.universityLogo)).status).toBe(403);
  expect((await uploadAsset(s.issuerToken, s.school.id, 'design', IMAGES.watermark)).status).toBe(403);

  // Una escuela fuera del alcance no se consulta ni se edita, ni siquiera la firma propia.
  expect((await assets(s.outsiderToken, s.school.id)).status).toBe(403);
  expect((await uploadAsset(s.outsiderToken, s.school.id, 'signature', IMAGES.signature)).status).toBe(403);
  expect((await fetch(`${API_URL}/certificates/visual-settings/${s.school.id}`)).status).toBe(401);
  expect((await assets(s.adminToken, 'no-es-un-uuid')).status).not.toBe(200);
});

test('3. los archivos dañados, de otro tipo o demasiado grandes se rechazan y no dejan nada guardado', async () => {
  const cases: [string, string, Buffer, number][] = [
    ['texto con extensión .png', 'universityLogo', Buffer.from('esto no es una imagen'), 400],
    ['PNG truncado', 'universityLogo', IMAGES.universityLogo.subarray(0, IMAGES.universityLogo.length - 20), 400],
    ['más de 1 MB', 'universityLogo', Buffer.concat([IMAGES.universityLogo.subarray(0, 8), Buffer.alloc(1024 * 1024 + 10, 1)]), 413],
    ['más de 2000 px', 'universityLogo', png(2001, 4, [1, 2, 3]), 400],
    ['PDF dañado como diseño', 'design', Buffer.from('%PDF-1.7 esto no es un PDF'), 400],
    ['diseño de más de 3 MB', 'design', Buffer.alloc(3 * 1024 * 1024 + 10, 1), 413],
  ];
  for (const [label, kind, bytes, status] of cases) {
    expect((await uploadAsset(s.adminToken, s.school.id, kind, bytes)).status, label).toBe(status);
  }
  expect((await uploadAsset(s.adminToken, s.school.id, 'logoInventado', IMAGES.universityLogo)).status).toBeGreaterThanOrEqual(400);
  expect((await assets(s.adminToken, s.school.id)).assets.some((a) => a.configured)).toBe(false);
});

test('4. desde la pantalla se guardan los logos, el sello y la firma, persisten al recargar y se puede quitar y volver a subir uno', async ({ page }, testInfo) => {
  const fromScreen = KINDS.filter((k) => k !== 'design') as Exclude<Kind, 'design'>[];
  await loginUi(page, accounts.admin);
  await openDesign(page);
  for (const kind of fromScreen) {
    const f = form(page, kind);
    await expect(f.getByText('Sin configurar.')).toBeVisible();
    await expect(f.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    await page.getByLabel(LABELS[kind], { exact: true }).setInputFiles({ name: `${kind}.png`, mimeType: 'image/png', buffer: IMAGES[kind] });
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(f.getByText('Archivo guardado.')).toBeVisible();
    await expect(f.getByText('Configurada.')).toBeVisible();
  }
  await expectNoSeriousViolations(page, testInfo, 'diseño del certificado (escritorio)', 'details');

  await openDesign(page);
  for (const kind of fromScreen) await expect(form(page, kind).getByText('Configurada.')).toBeVisible();

  const seal = form(page, 'watermark');
  await seal.getByRole('button', { name: 'Quitar' }).click();
  await expect(seal.getByText('Archivo retirado.')).toBeVisible();
  await expect(seal.getByText('Sin configurar.')).toBeVisible();
  await page.getByLabel(LABELS.watermark, { exact: true }).setInputFiles({ name: 'sello.png', mimeType: 'image/png', buffer: IMAGES.watermark });
  await seal.getByRole('button', { name: 'Guardar' }).click();
  await expect(seal.getByText('Configurada.')).toBeVisible();

  // Un archivo que no es imagen se rechaza con el motivo, sin tocar lo ya guardado.
  const logo = form(page, 'universityLogo');
  await page.getByLabel(LABELS.universityLogo, { exact: true }).setInputFiles({ name: 'falso.png', mimeType: 'image/png', buffer: Buffer.from('no es una imagen') });
  await logo.getByRole('button', { name: 'Guardar' }).click();
  await expect(logo.getByRole('alert')).toContainText(/JPG|PNG/);
  await expect(logo.getByText('Configurada.')).toBeVisible();
});

test('5. la sección se usa en 375 px sin desbordar la pantalla', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await loginUi(page, accounts.admin);
  await openDesign(page);
  for (const kind of KINDS) await expect(form(page, kind).getByRole('button', { name: 'Guardar' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'sin desplazamiento horizontal').toBeLessThanOrEqual(0);
  await expectNoSeriousViolations(page, testInfo, 'diseño del certificado (375 px)', 'details');
});

test('6. el sello y el otro logo salen en el certificado nuevo; el emitido antes no cambia', async () => {
  for (const kind of ['extraLogo', 'watermark']) expect(await removeAsset(s.adminToken, s.school.id, kind)).toBe(204);
  s.baselineId = await reissue();
  const before = await imageCount(s.adminToken, s.baselineId);

  expect((await uploadAsset(s.adminToken, s.school.id, 'extraLogo', IMAGES.extraLogo)).status).toBe(204);
  expect((await uploadAsset(s.adminToken, s.school.id, 'watermark', IMAGES.watermark)).status).toBe(204);
  s.configuredId = await reissue();
  expect(await imageCount(s.adminToken, s.configuredId)).toBe(before + 2);
  expect(await imageCount(s.adminToken, s.baselineId)).toBe(before);
});

test('7. un diseño en PDF queda de fondo del certificado nuevo', async () => {
  const design = await pdfBytes(s.adminToken, s.baselineId);
  expect((await uploadAsset(s.adminToken, s.school.id, 'design', design, 'application/pdf', 'diseno.pdf')).status).toBe(204);
  const oldNumber = ((await admin('GET', `/certificates/${s.baselineId}`)).body as { certificate: { number: string } }).certificate.number;
  const id = await reissue();
  // El texto del diseño (aquí, otro certificado) queda debajo del contenido nuevo.
  expect(await pdfText(s.adminToken, id)).toContain(oldNumber);
  expect(await removeAsset(s.adminToken, s.school.id, 'design')).toBe(204);
});

test('7b. la firma es de quien la guardó: otra cuenta no puede emitir hasta cargar la suya', async () => {
  await voidCurrent();
  const refused = await issue(s.issuerToken);
  expect(refused.status).toBe(409);
  expect(refused.body.error).toContain('tu firma');

  expect((await uploadAsset(s.issuerToken, s.school.id, 'signature', IMAGES.signature)).status).toBe(204);
  await reissue({}, s.issuerToken);
  expect((await removeAsset(s.issuerToken, s.school.id, 'signature'))).toBe(204);
  expect((await assets(s.issuerToken, s.school.id)).assets.find((a) => a.kind === 'signature')?.configured).toBe(false);
  expect((await assets(s.adminToken, s.school.id)).assets.find((a) => a.kind === 'signature')?.configured).toBe(true);
});

test('8. guardar y quitar imágenes queda en la bitácora', async () => {
  let actions: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const audit = await admin('GET', '/audit?entity=CertificateVisualAsset&pageSize=100');
    expect(audit.status).toBe(200);
    actions = list<{ action: string }>(audit.body, 'items').map((e) => e.action);
    if (actions.includes('CERTIFICATE_ASSET_REMOVED')) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  expect(actions).toContain('CERTIFICATE_ASSET_SAVED');
  expect(actions).toContain('CERTIFICATE_ASSET_REMOVED');
});

test('9. la ciudad de la fecha es la de la sede de la escuela, se configura en Sedes y no cambia los PDF ya generados', async ({ page }) => {
  const overview = async () => (await admin('GET', '/campuses')).body as { campuses: { id: string; name: string; city?: string | null; isActive: boolean }[]; schools: { id: string; campusId: string | null }[] };
  let campusId = (await overview()).schools.find((x) => x.id === s.school.id)?.campusId ?? null;
  if (!campusId) {
    campusId = (await overview()).campuses.find((c) => c.isActive)!.id;
    expect((await admin('PUT', `/schools/${s.school.id}/campus`, { campusId })).status).toBe(200);
  }
  const campus = (await overview()).campuses.find((c) => c.id === campusId)!;
  await admin('PATCH', `/campuses/${campus.id}`, { city: null });

  // Sin ciudad en la sede, la fecha usa la predeterminada; este PDF ya existe y no debe cambiar.
  expect(await pdfText(s.adminToken, s.configuredId)).toContain('Chachapoyas, ');

  try {
    await loginUi(page, accounts.admin);
    await page.goto('/sedes');
    const field = page.getByLabel(`Ciudad de ${campus.name}`, { exact: true });
    await field.fill('Bagua Grande');
    await page.locator('form', { has: field }).getByRole('button', { name: 'Guardar ciudad' }).click();
    await expect.poll(async () => (await overview()).campuses.find((c) => c.id === campus.id)?.city).toBe('Bagua Grande');
    await expect(field).toHaveValue('Bagua Grande');

    const id = await reissue();
    const text = await pdfText(s.adminToken, id);
    expect(text).toContain('Bagua Grande, ');
    expect(text).not.toContain('Chachapoyas, ');
    expect(text).not.toContain('[Ciudad]');

    // Cambiar la ciudad después no altera ni el PDF anterior ni este.
    expect(await pdfText(s.adminToken, s.configuredId)).toContain('Chachapoyas, ');
  } finally {
    expect((await admin('PATCH', `/campuses/${campus.id}`, { city: null })).status).toBe(200);
  }
});

test('10. el título, el departamento y la autoridad que firma se configuran desde la pantalla, se imprimen en el PDF nuevo y no cambian el anterior; la sede puede ser filial', async ({ page }) => {
  const view = async () => (await admin('GET', `/certificates/text-settings/${s.school.id}`)).body as { template: { title: string; bodyText: string }; school: { department: string | null; signatoryName: string | null } };
  const original = (await view()).template;
  const before = await reissue();

  try {
    await loginUi(page, accounts.admin);
    await page.goto(`/certificados?escuela=${s.school.id}`);
    await page.getByText('Diseño del certificado', { exact: true }).click();

    await page.getByLabel('Título del documento').fill('CONSTANCIA');
    await page.getByRole('button', { name: 'Guardar texto' }).click();
    await expect.poll(async () => (await view()).template.title).toBe('CONSTANCIA');

    await page.getByLabel('Departamento académico').fill('Sistemicas');
    await page.getByLabel('Nombre y grado de la autoridad que firma').fill('Mg. Ana Perez Rojas');
    await page.getByLabel('Cargo de la autoridad').fill('Directora de la Escuela');
    await page.getByRole('button', { name: 'Guardar datos de la escuela' }).click();
    await expect.poll(async () => (await view()).school.signatoryName).toBe('Mg. Ana Perez Rojas');

    // Persisten al recargar.
    await page.reload();
    await page.getByText('Diseño del certificado', { exact: true }).click();
    await expect(page.getByLabel('Cargo de la autoridad')).toHaveValue('Directora de la Escuela');
    await expect(page.getByLabel('Título del documento')).toHaveValue('CONSTANCIA');

    const after = await reissue();
    const text = await pdfText(s.adminToken, after);
    expect(text).toContain('CONSTANCIA');
    expect(text).toContain('Mg. Ana Perez Rojas');
    expect(text).toContain('Directora de la Escuela');
    expect(text).toContain('Sistemicas');
    expect(text).not.toContain('autoridad firmante]');

    // El generado antes conserva lo que imprimió.
    const old = await pdfText(s.adminToken, before);
    expect(old).not.toContain('Mg. Ana Perez Rojas');
    expect(old).not.toContain('CONSTANCIA');

    // Un valor inválido se rechaza con un mensaje.
    expect((await admin('PUT', `/certificates/text-settings/${s.school.id}/school`, { department: 'x'.repeat(121), signatoryName: null, signatoryRole: null })).status).toBe(400);

    // Sede o filial desde Sedes.
    const campuses = ((await admin('GET', '/campuses')).body as { campuses: { id: string; name: string; kind?: string }[] }).campuses;
    const campus = campuses[0]!;
    await page.goto('/sedes');
    await page.getByLabel(`Tipo de ${campus.name}`, { exact: true }).selectOption('FILIAL');
    await expect.poll(async () => (((await admin('GET', '/campuses')).body as { campuses: { id: string; kind?: string }[] }).campuses.find((c) => c.id === campus.id)?.kind)).toBe('FILIAL');
    expect((await admin('PATCH', `/campuses/${campus.id}`, { kind: campus.kind ?? 'SEDE' })).status).toBe(200);
  } finally {
    await admin('PUT', `/certificates/text-settings/${s.school.id}/template`, { title: original.title, bodyText: original.bodyText });
    await admin('PUT', `/certificates/text-settings/${s.school.id}/school`, { department: null, signatoryName: null, signatoryRole: null });
  }

  // Auditoría.
  let saved: string[] = [];
  for (let i = 0; i < 20 && saved.length === 0; i += 1) {
    const audit = await admin('GET', '/audit?entity=CertificateSchoolSettings&pageSize=100');
    expect(audit.status).toBe(200);
    saved = list<{ action: string }>(audit.body, 'items').map((e) => e.action);
    if (saved.length === 0) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  expect(saved).toContain('CERTIFICATE_TEXT_SAVED');
});

test('11. una escuela se dicta en varias sedes: quien emite elige la sede y se imprime su ciudad; una sede donde no se dicta se rechaza', async ({ page }) => {
  const overview = async () => (await admin('GET', '/campuses')).body as { campuses: { id: string; name: string; city?: string | null; isActive: boolean }[]; schools: { id: string; campusId: string | null; campusIds: string[] }[] };
  const before = (await overview()).schools.find((x) => x.id === s.school.id)!;
  const campuses = (await overview()).campuses.filter((c) => c.isActive);
  const main = campuses.find((c) => c.id === before.campusId) ?? campuses[0]!;
  const other = campuses.find((c) => c.id !== main.id)!;
  const third = campuses.find((c) => c.id !== main.id && c.id !== other.id)!;
  expect((await admin('PUT', `/schools/${s.school.id}/campus`, { campusId: main.id })).status).toBe(200);
  expect((await admin('PUT', `/schools/${s.school.id}/campuses`, { campusIds: [main.id] })).status).toBe(200);
  await admin('PATCH', `/campuses/${main.id}`, { city: 'Chachapoyas' });
  await admin('PATCH', `/campuses/${other.id}`, { city: 'Bagua Grande' });

  try {
    // Desde Sedes se marca la segunda sede.
    await loginUi(page, accounts.admin);
    await page.goto('/sedes');
    await page.getByLabel(`${s.school.name} se dicta en ${other.name}`, { exact: true }).click();
    await expect.poll(async () => (await overview()).schools.find((x) => x.id === s.school.id)?.campusIds.length).toBe(2);

    // La API de emisión valida la sede y la ciudad impresa es la elegida.
    await voidCurrent();
    expect((await issue(s.adminToken, { campusId: third.id })).status).toBe(400);
    const id = await reissue({ campusId: other.id });
    const text = await pdfText(s.adminToken, id);
    expect(text).toContain('Bagua Grande, ');
    expect(text).not.toContain('Chachapoyas, ');
  } finally {
    await admin('PUT', `/schools/${s.school.id}/campuses`, { campusIds: [main.id] });
    await admin('PATCH', `/campuses/${main.id}`, { city: null });
    await admin('PATCH', `/campuses/${other.id}`, { city: null });
  }
});
