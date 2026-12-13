import { expect, test, type Page } from '@playwright/test';
import { accounts, type Account } from '../support/accounts';
import { api, apiLogin, apiPublic } from '../support/api';
import { expectNoSeriousViolations } from '../support/a11y';
import { PASSWORD, certificateTeacher, ensureIssueImages, list, type Named, type Teacher } from '../support/certificates';
import { releaseCycles } from '../support/setup';
import { loginUi } from '../support/ui';

// E2E-27: calidad de la pantalla de certificados más allá del camino feliz. Axe sin infracciones serias en la lista, el certificado y cada
// ventana (administración y cuenta de solo consulta, en escritorio y en móvil), sin desplazamiento horizontal de la página en 375 y 320 px,
// recorrido por teclado (el foco entra al diálogo, Tab no sale, Escape cierra solo el de arriba y el foco vuelve a quien lo abrió) y
// recorrido en móvil por el selector de la sección. Axe no sustituye al lector de pantalla ni al teléfono real. Datos ficticios;
// necesita la bandeja de correo de pruebas (Mailpit).
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const SCHOOL = 'Ingeniería de Sistemas';
const CYCLES = [8, 9];
const MOBILE = { width: 375, height: 812 };
const NARROW = { width: 320, height: 640 };

const s = {
  adminToken: '',
  school: { id: '', name: '' },
  certified: undefined as unknown as Teacher,
  candidate: undefined as unknown as Teacher,
  certificateId: '',
  viewer: undefined as unknown as Account,
};

const admin = (method: string, path: string, body?: unknown) => api(s.adminToken, method, path, body);
const dialog = (page: Page, name: RegExp | string) => page.getByRole('dialog', { name });
const detail = (page: Page) => dialog(page, `Certificado de ${s.certified.fullName}`);
const issued = (page: Page) => page.getByRole('region', { name: 'Certificados emitidos' });
const openButton = (page: Page) => page.getByRole('button', { name: `Ver certificado de ${s.certified.fullName}` });
const generateButton = (page: Page) => page.getByRole('button', { name: `Generar certificado de ${s.candidate.fullName}` });

/** Cuánto se desplaza la página hacia los lados más allá del ancho visible (0 = nada). */
const horizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** El diálogo cabe en el ancho de la pantalla y sus bordes no quedan fuera. */
async function expectFitsViewport(page: Page, name: RegExp | string): Promise<void> {
  const box = await dialog(page, name).boundingBox();
  const viewport = page.viewportSize()!;
  expect(box, 'el diálogo debe estar a la vista').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box!.height).toBeLessThanOrEqual(viewport.height + 0.5);
}

const focusedName = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? '');
const focusIsInside = (page: Page, selector: string) => page.evaluate((sel) => !!document.activeElement?.closest(sel), selector);

/** Pulsa Tab hasta que el foco llegue al elemento con ese nombre (un recorrido real por teclado, no `focus()`). */
async function tabUntil(page: Page, name: string, max = 160): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    if ((await focusedName(page)) === name) return;
  }
  throw new Error(`El foco no llegó a «${name}» tras ${max} pulsaciones de Tab`);
}

test.beforeAll(async () => {
  s.adminToken = await apiLogin(accounts.admin);
  s.school = list<Named>((await admin('GET', '/schools')).body, 'schools').find((x) => x.name === SCHOOL)!;
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test.afterAll(async () => {
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test('1. preparación: un docente con certificado, otro listo para certificar y una cuenta que solo consulta', async () => {
  const base = { adminToken: s.adminToken, schoolId: s.school.id, held: true };
  s.certified = await certificateTeacher({ ...base, cycle: CYCLES[0]!, email: `calidad.docente.${stamp}@untrm.edu.pe`, lastName: `Ficticio Calidad ${stamp}` });
  s.candidate = await certificateTeacher({ ...base, cycle: CYCLES[1]!, email: `calidad.candidato.${stamp}@untrm.edu.pe`, lastName: `Candidato Calidad ${stamp}` });
  await ensureIssueImages(s.adminToken, s.school.id);
  const { period } = (await admin('GET', '/periods/current')).body as { period: { id: string } };
  const created = await admin('POST', '/certificates', { tutorId: s.certified.id, periodId: period.id, schoolId: s.school.id });
  expect(created.status).toBe(201);
  s.certificateId = (created.body as { certificate: { id: string } }).certificate.id;

  const role = await api<{ role: Named }>(s.adminToken, 'POST', '/roles', { name: `Solo consulta calidad E2E ${stamp}`, description: 'Ficticio (E2E)', permissions: ['certificados:consultar'] });
  expect(role.status).toBe(201);
  s.viewer = { email: `calidad.consulta.${stamp}@untrm.edu.pe`, password: PASSWORD, role: 'consulta', greeting: 'Consulta' };
  const account = await api<{ user: { id: string }; invitation: { link: string } }>(s.adminToken, 'POST', '/users', { email: s.viewer.email, firstName: 'Consulta', lastName: 'Ficticia', roleId: role.body.role.id });
  expect(account.status).toBe(201);
  expect((await apiPublic('POST', '/auth/reset-password', { token: account.body.invitation.link.split('/').pop(), newPassword: PASSWORD })).status).toBe(200);
  expect((await admin('PUT', `/users/${account.body.user.id}/access`, { kind: 'SCHOOLS', schoolIds: [s.school.id] })).status).toBe(200);
});

test('2. axe (escritorio, administración): la lista, el certificado y cada ventana no tienen infracciones serias ni de estructura', async ({ page }, testInfo) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}`);
  await expect(issued(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · lista (administración)');

  await openButton(page).click();
  await expect(detail(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · detalle', '[role="dialog"]');

  await detail(page).getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(dialog(page, 'Anular el certificado')).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · anular', '[aria-labelledby="cert-reason-title"]');

  await page.goto(`/certificados?escuela=${s.school.id}`);
  await generateButton(page).click();
  await expect(dialog(page, `Certificado de ${s.candidate.fullName}`)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · generar', '[aria-labelledby="cert-issue-title"]');
});

test('3. axe (escritorio, cuenta de solo consulta): la lista y el certificado sin acciones no tienen infracciones serias', async ({ page }, testInfo) => {
  await loginUi(page, s.viewer);
  await page.goto('/certificados');
  await expect(issued(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · lista (solo consulta)');
  await openButton(page).click();
  await expect(detail(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · detalle (solo consulta)', '[role="dialog"]');
});

for (const [label, viewport] of [['375 px', MOBILE], ['320 px', NARROW]] as const) {
  test(`4. móvil ${label}: la página no se desplaza hacia los lados y cada ventana cabe en la pantalla`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await loginUi(page, accounts.admin);
    await page.goto(`/certificados?escuela=${s.school.id}`);
    await expect(issued(page)).toBeVisible();
    expect(await horizontalOverflow(page), 'la lista no debe desbordar la página').toBe(0);

    await openButton(page).click();
    await expect(detail(page)).toBeVisible();
    await expectFitsViewport(page, `Certificado de ${s.certified.fullName}`);
    expect(await horizontalOverflow(page)).toBe(0);

    await detail(page).getByRole('button', { name: 'Anular', exact: true }).click();
    const voiding = dialog(page, 'Anular el certificado');
    await expect(voiding).toBeVisible();
    await expectFitsViewport(page, 'Anular el certificado');
    // Los botones de la ventana se alcanzan desplazándola, no quedan cortados.
    const submit = voiding.getByRole('button', { name: 'Anular el certificado' });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    expect(await horizontalOverflow(page)).toBe(0);

    await page.goto(`/certificados?escuela=${s.school.id}`);
    await generateButton(page).scrollIntoViewIfNeeded();
    await generateButton(page).click();
    await expectFitsViewport(page, `Certificado de ${s.candidate.fullName}`);
    expect(await horizontalOverflow(page)).toBe(0);
  });
}

test('5. móvil 375 px: se llega por el selector de la sección, se abre el certificado y axe no encuentra infracciones serias', async ({ page }, testInfo) => {
  await page.setViewportSize(MOBILE);
  await loginUi(page, accounts.admin);
  await page.goto('/pedir-listas');
  await page.getByLabel('Tarea del periodo').selectOption({ label: 'Certificados' });
  await expect(page).toHaveURL(/\/certificados/);
  await expect(page.getByRole('heading', { level: 1, name: 'Certificados' }).last()).toBeVisible();
  await expect(issued(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · lista (móvil)');
  await openButton(page).click();
  await expect(detail(page)).toBeVisible();
  await expectNoSeriousViolations(page, testInfo, 'certificados · detalle (móvil)', '[role="dialog"]');
});

test('6. teclado: Tab llega al botón, Enter abre el certificado, el foco queda dentro, Escape cierra solo el diálogo de arriba y el foco vuelve', async ({ page }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}`);
  await expect(openButton(page)).toBeVisible();

  const opener = `Ver certificado de ${s.certified.fullName}`;
  await tabUntil(page, opener);
  await page.keyboard.press('Enter');
  await expect(detail(page)).toBeVisible();
  expect(await focusIsInside(page, '[role="dialog"]'), 'al abrir, el foco pasa al diálogo').toBe(true);

  // Tab no sale del diálogo (se recorre más de una vuelta).
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await focusIsInside(page, '[role="dialog"]'), `Tab nº ${i + 1} no debe sacar el foco del diálogo`).toBe(true);
  }

  // Un segundo diálogo encima: Escape cierra solo el de arriba.
  await detail(page).getByRole('button', { name: 'Anular', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page, 'Anular el certificado')).toBeVisible();
  expect(await focusIsInside(page, '[aria-labelledby="cert-reason-title"]')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page, 'Anular el certificado')).toHaveCount(0);
  await expect(detail(page)).toBeVisible();

  // Escape otra vez cierra el certificado y el foco vuelve al botón que lo abrió.
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);
  expect(await focusedName(page)).toBe(opener);
});

test('7. teclado: escribir un motivo y cerrarlo con Escape conserva el borrador y no anula', async ({ page }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?certificado=${s.certificateId}`);
  await expect(detail(page)).toBeVisible();
  const reason = dialog(page, 'Anular el certificado');
  await detail(page).getByRole('button', { name: 'Anular', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(reason).toBeVisible();
  await page.keyboard.type('Motivo escrito solo con el teclado');
  await page.keyboard.press('Escape');
  await expect(reason).toHaveCount(0);

  await detail(page).getByRole('button', { name: 'Anular', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(reason.getByRole('status').filter({ hasText: 'Recuperamos lo que habías escrito' })).toBeVisible();
  await expect(reason.getByLabel('Motivo de la anulación')).toHaveValue('Motivo escrito solo con el teclado');
  await page.keyboard.press('Escape');
  await expect(reason).toHaveCount(0);
  const state = (await admin('GET', `/certificates/${s.certificateId}`)).body as { certificate: { status: string } };
  expect(state.certificate.status).toBe('EMITIDO');
});

test('8. teclado: un certificado se genera solo con el teclado y el resultado recibe el foco', async ({ page }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}`);
  await expect(generateButton(page)).toBeVisible();
  await tabUntil(page, `Generar certificado de ${s.candidate.fullName}`);
  await page.keyboard.press('Enter');
  const form = dialog(page, `Certificado de ${s.candidate.fullName}`);
  await expect(form).toBeVisible();
  expect(await focusIsInside(page, '[role="dialog"]')).toBe(true);
  await tabUntil(page, 'Generar certificado', 20);
  await page.keyboard.press('Enter');
  await expect(form.getByText('Emitido', { exact: true })).toBeVisible();
  expect(await focusIsInside(page, '[role="dialog"]'), 'el certificado recién generado recibe el foco').toBe(true);
});
