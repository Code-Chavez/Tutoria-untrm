import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { accounts, type Account } from '../support/accounts';
import { api, apiLogin, apiPublic } from '../support/api';
import { PASSWORD, certificateTeacher, ensureIssueImages, list, type Named, type Teacher } from '../support/certificates';
import { releaseCycles } from '../support/setup';
import { goToMenu, loginUi } from '../support/ui';

// E2E-26 (la pantalla de certificados, issue #365): la administración abre «Certificados» desde Periodo académico, filtra por escuela,
// genera en un paso el certificado de un docente que llevó la tutoría, lo descarga y lo anula. Comprueba el estado en la URL (recargar,
// otra pestaña, Atrás y Adelante), que el motivo queda como borrador y no en la URL, y los permisos: una cuenta que solo consulta ve la
// pantalla sin acciones y una cuenta sin permisos no entra. Datos ficticios; necesita la bandeja de correo de pruebas (Mailpit).
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const SCHOOL = 'Ingeniería de Sistemas';
const CYCLES = [6, 7];

const s = {
  adminToken: '',
  school: { id: '', name: '' },
  held: undefined as unknown as Teacher,
  idle: undefined as unknown as Teacher,
  viewer: undefined as unknown as Account,
  certificateId: '',
};

const admin = (method: string, path: string, body?: unknown) => api(s.adminToken, method, path, body);
const detail = (page: Page) => page.getByRole('dialog', { name: `Certificado de ${s.held.fullName}` });
const generate = (page: Page, teacher: Teacher) => page.getByRole('button', { name: `Generar certificado de ${teacher.fullName}` });

test.beforeAll(async () => {
  s.adminToken = await apiLogin(accounts.admin);
  s.school = list<Named>((await admin('GET', '/schools')).body, 'schools').find((x) => x.name === SCHOOL)!;
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test.afterAll(async () => {
  await releaseCycles(SCHOOL, accounts.tutor.email, CYCLES);
});

test('1. preparación: un docente que llevó la tutoría, otro sin sesiones, los logos, la firma y una cuenta de solo consulta', async () => {
  const base = { adminToken: s.adminToken, schoolId: s.school.id };
  s.held = await certificateTeacher({ ...base, cycle: CYCLES[0]!, email: `pantalla.docente.${stamp}@untrm.edu.pe`, lastName: `Ficticio Pantalla ${stamp}`, held: true });
  s.idle = await certificateTeacher({ ...base, cycle: CYCLES[1]!, email: `pantalla.sinsesion.${stamp}@untrm.edu.pe`, lastName: `Ficticio Quieto ${stamp}` });
  await ensureIssueImages(s.adminToken, s.school.id);

  const role = await api<{ role: Named }>(s.adminToken, 'POST', '/roles', { name: `Solo consulta de certificados E2E ${stamp}`, description: 'Ficticio (E2E)', permissions: ['certificados:consultar'] });
  expect(role.status).toBe(201);
  s.viewer = { email: `pantalla.consulta.${stamp}@untrm.edu.pe`, password: PASSWORD, role: 'consulta', greeting: 'Consulta' };
  const account = await api<{ user: { id: string }; invitation: { link: string } }>(s.adminToken, 'POST', '/users', { email: s.viewer.email, firstName: 'Consulta', lastName: 'Ficticia', roleId: role.body.role.id });
  expect(account.status).toBe(201);
  expect((await apiPublic('POST', '/auth/reset-password', { token: account.body.invitation.link.split('/').pop(), newPassword: PASSWORD })).status).toBe(200);
  expect((await admin('PUT', `/users/${account.body.user.id}/access`, { kind: 'SCHOOLS', schoolIds: [s.school.id] })).status).toBe(200);
});

test('2. «Certificados» es una pestaña de Periodo académico, sin avisos de demostración; los filtros quedan en la URL', async ({ page, context }) => {
  await loginUi(page, accounts.admin);
  await goToMenu(page, 'Certificados');
  await expect(page).toHaveURL(/\/certificados/);
  await expect(page.getByRole('heading', { level: 1, name: 'Certificados' }).last()).toBeVisible();
  await expect(page.getByText(/demostraci|sin valor/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /resoluci/i })).toHaveCount(0);
  const tabs = page.getByRole('navigation', { name: 'Secciones de Periodo académico' });
  await expect(tabs.getByRole('link', { name: /^Certificados/ })).toHaveAttribute('aria-current', 'page');

  await page.getByLabel('Escuela profesional', { exact: true }).selectOption(s.school.id);
  await expect(page).toHaveURL(new RegExp(`escuela=${s.school.id}`));
  await page.reload();
  await expect(page.getByLabel('Escuela profesional', { exact: true })).toHaveValue(s.school.id);

  // Un valor inexistente en la URL no rompe la pantalla.
  // Se abre en una pestaña nueva: WebKit en Linux se cae («Page crashed») al navegar con page.goto justo después de recargar la misma pestaña.
  const other = await context.newPage();
  await other.goto('/certificados?periodo=nope&escuela=ajena&estado=INVENTADO&certificado=');
  await expect(other.getByRole('heading', { level: 1, name: 'Certificados' }).last()).toBeVisible();
  await expect(other.getByLabel('Estado')).toHaveValue('');
  await other.close();
});

test('3. quien no tiene sesiones no se puede certificar; al otro se le genera en un paso', async ({ page }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}`);
  const pending = page.getByRole('region', { name: 'Docentes por certificar' });
  await expect(pending.getByRole('row').filter({ hasText: s.idle.fullName })).toContainText('Sin sesiones realizadas');
  await expect(generate(page, s.idle)).toBeDisabled();
  await expect(pending.getByRole('row').filter({ hasText: s.held.fullName })).toContainText('1 sesión realizada');

  await generate(page, s.held).click();
  const form = page.getByRole('dialog', { name: `Certificado de ${s.held.fullName}` });
  await form.getByLabel('Grado académico del docente (opcional)').fill('Mg.');
  await form.getByRole('button', { name: 'Generar certificado' }).click();

  await expect(page).toHaveURL(/certificado=[0-9a-f-]{36}/);
  s.certificateId = new URL(page.url()).searchParams.get('certificado') as string;
  const d = detail(page);
  await expect(d.getByText('Emitido', { exact: true })).toBeVisible();
  await expect(d.getByText(/\d{3,}-\d{4}\/UNTRM\//)).toBeVisible();
  await d.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
  await expect(generate(page, s.held)).toHaveCount(0);
});

test('4. Atrás cierra el certificado y Adelante lo vuelve a abrir; el enlace funciona en otra pestaña y se descarga el PDF', async ({ page, context }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}`);
  await page.getByRole('button', { name: `Ver certificado de ${s.held.fullName}` }).click();
  await expect(detail(page)).toBeVisible();

  await page.goBack();
  await expect(detail(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/certificado=/);
  await page.goForward();
  await expect(detail(page)).toBeVisible();

  const other = await context.newPage();
  await other.goto(page.url());
  await expect(detail(other)).toBeVisible();
  await other.close();

  const downloading = page.waitForEvent('download');
  await detail(page).getByRole('button', { name: 'Descargar PDF' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  expect(readFileSync(await download.path()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await expect(detail(page).getByRole('status').filter({ hasText: 'se descargó' })).toBeVisible();
});

test('5. una cuenta de solo consulta ve el certificado sin acciones y una sin permisos no entra', async ({ page }) => {
  await loginUi(page, s.viewer);
  await page.goto(`/certificados?certificado=${s.certificateId}`);
  await expect(detail(page)).toBeVisible();
  for (const name of ['Descargar PDF', 'Anular']) await expect(detail(page).getByRole('button', { name })).toHaveCount(0);
  await detail(page).getByRole('button', { name: 'Cerrar', exact: true }).last().click();
  await expect(page.getByRole('region', { name: 'Docentes por certificar' })).toHaveCount(0);
  await expect(page.getByText('Diseño del certificado', { exact: true })).toHaveCount(0);
});

test('6. el docente sin permisos de certificación no entra a la pantalla', async ({ page }) => {
  await loginUi(page, accounts.tutor);
  await page.goto('/certificados');
  await expect(page.locator('#contenido').getByRole('heading', { name: 'Acceso denegado' })).toBeVisible();
});

test('7. al anular, el motivo escrito queda como borrador (no en la URL) y el certificado queda anulado', async ({ page }) => {
  await loginUi(page, accounts.admin);
  await page.goto(`/certificados?escuela=${s.school.id}&certificado=${s.certificateId}`);
  const reason = page.getByRole('dialog', { name: 'Anular el certificado' });
  await detail(page).getByRole('button', { name: 'Anular', exact: true }).click();
  await reason.getByLabel('Motivo de la anulación').fill('Emitido por error en la prueba');
  expect(page.url()).not.toContain('error');
  await reason.getByRole('button', { name: 'Cancelar' }).click();

  await detail(page).getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(reason.getByLabel('Motivo de la anulación')).toHaveValue('Emitido por error en la prueba');
  await reason.getByRole('button', { name: 'Anular el certificado' }).click();
  await expect(detail(page).getByText('Anulado', { exact: true })).toBeVisible();
  await expect(detail(page).getByText('Emitido por error en la prueba')).toBeVisible();
  await detail(page).getByRole('button', { name: 'Cerrar', exact: true }).last().click();
  await expect(generate(page, s.held)).toBeEnabled(); // anulado: se puede volver a emitir
});
