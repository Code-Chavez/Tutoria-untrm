import { deflateSync, inflateSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { accounts } from './accounts';
import { api, apiLogin, apiPublic } from './api';
import { createStudentForElena } from './setup';

// Apoyo de los recorridos de certificados: docentes con tutoría llevada, imágenes ficticias y lectura del PDF.
const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3000/api';
const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';
export const PASSWORD = 'Prueba2026!x';

export interface Named {
  id: string;
  name: string;
}

export const list = <T>(body: unknown, key: string): T[] => (Array.isArray(body) ? (body as T[]) : ((body as Record<string, T[]>)[key] ?? []));

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data: Buffer) => {
  let c = 0xffffffff;
  for (const byte of data) c = (CRC[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
};

/** PNG RGB de 8 bits, sin entrelazar, de un solo color: una imagen ficticia válida. */
export function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

export const IMAGES = {
  universityLogo: png(250, 62, [20, 40, 120]),
  facultyLogo: png(70, 62, [120, 40, 20]),
  extraLogo: png(100, 50, [20, 120, 40]),
  watermark: png(200, 200, [200, 200, 200]),
  signature: png(165, 53, [10, 10, 10]),
} as const;

export async function uploadAsset(token: string, schoolId: string, kind: string, bytes: Buffer, type = 'image/png', name = 'imagen.png') {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  const res = await fetch(`${API_URL}/certificates/visual-settings/${schoolId}/${kind}`, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, body: (await res.json().catch(() => null)) as { error?: string } | null };
}

export const removeAsset = async (token: string, schoolId: string, kind: string) => (await api(token, 'DELETE', `/certificates/visual-settings/${schoolId}/${kind}`)).status;

/** Lo mínimo para emitir: los dos logos (los guarda la administración) y la firma de la cuenta que va a emitir. */
export async function ensureIssueImages(adminToken: string, schoolId: string, issuerToken = adminToken): Promise<void> {
  expect((await uploadAsset(adminToken, schoolId, 'universityLogo', IMAGES.universityLogo)).status).toBe(204);
  expect((await uploadAsset(adminToken, schoolId, 'facultyLogo', IMAGES.facultyLogo)).status).toBe(204);
  expect((await uploadAsset(issuerToken, schoolId, 'signature', IMAGES.signature)).status).toBe(204);
}

async function acceptanceToken(email: string): Promise<string> {
  for (let i = 0; i < 60; i += 1) {
    const found = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email} subject:"docente tutor"`)}`)).json()) as { messages?: { ID: string }[] };
    const message = found.messages?.[0];
    if (message) {
      const full = (await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as { Text: string };
      const match = /\/aceptar-tutoria\/([0-9a-f]{64})/.exec(full.Text);
      if (match) return match[1] as string;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No llegó el correo de aceptación a ${email}`);
}

export interface Teacher {
  id: string;
  fullName: string;
  email: string;
  token: string;
}

/** Una hora dentro del periodo vigente y ya pasada: así la sesión cuenta como realizada. */
async function pastSlot(adminToken: string): Promise<Date> {
  const { period } = (await api<{ period: { startDate: string; endDate: string } }>(adminToken, 'GET', '/periods/current')).body;
  const lastDay = new Date(period.endDate).getTime() + 12 * 3_600_000;
  return new Date(Math.min(Date.now() - 3 * 3_600_000, lastDay));
}

/**
 * Docente ficticio con designación aceptada (por el enlace del correo) en el ciclo indicado. Con `held` además tiene un tutorado
 * propio y una sesión ya realizada, que es lo único que se le pide para certificarlo.
 */
export async function certificateTeacher(input: { adminToken: string; schoolId: string; cycle: number; email: string; lastName: string; held?: boolean }): Promise<Teacher> {
  const { adminToken, schoolId, cycle, email, lastName } = input;
  const admin = (method: string, path: string, body?: unknown) => api(adminToken, method, path, body);
  const roles = list<Named>((await admin('GET', '/roles')).body, 'roles');
  const created = await api<{ user: { id: string }; invitation: { link: string } }>(adminToken, 'POST', '/users', {
    email,
    firstName: 'Docente',
    lastName,
    roleId: roles.find((r) => r.name === 'Docente Tutor')!.id,
    schoolId,
  });
  expect(created.status).toBe(201);
  const id = created.body.user.id;
  // La cuenta se activa antes de pedir la aceptación: ese envío reemplaza el enlace de invitación.
  if (input.held) expect((await apiPublic('POST', '/auth/reset-password', { token: created.body.invitation.link.split('/').pop(), newPassword: PASSWORD })).status).toBe(200);
  expect((await admin('PUT', `/schools/${schoolId}/cycle-tutors/${cycle}`, { tutorId: id })).status).toBe(200);
  expect((await admin('POST', `/schools/${schoolId}/cycle-tutors/${cycle}/acceptance-request`, {})).status).toBe(200);
  expect((await apiPublic('POST', `/tutor-acceptance/${await acceptanceToken(email)}`, { accept: true, availability: [{ day: 3, start: '09:00', end: '11:00', place: 'Aula E2E' }] })).status).toBe(200);

  const teacher: Teacher = { id, fullName: `Docente ${lastName}`, email, token: '' };
  if (!input.held) return teacher;

  teacher.token = await apiLogin({ ...accounts.tutor, email, password: PASSWORD });
  const student = await createStudentForElena(adminToken, id, { cycle, assignToElena: false });
  // Si el ciclo ya tiene a este docente, el tutorado nace con él y asignarlo de nuevo se rechaza; ambos casos sirven.
  expect([200, 409]).toContain((await admin('POST', '/students/assign', { tutorId: id, studentIds: [student.id] })).status);
  const session = await api(teacher.token, 'POST', '/sessions', {
    studentIds: [student.id],
    topic: 'Acompañamiento ficticio (E2E)',
    scheduledAt: (await pastSlot(adminToken)).toISOString(),
    modality: 'PRESENCIAL',
    location: 'Aula E2E',
  });
  expect(session.status, JSON.stringify(session.body)).toBe(201);
  return teacher;
}

export async function pdfBytes(token: string, id: string): Promise<Buffer> {
  const res = await fetch(`${API_URL}/certificates/${id}/pdf`, { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  const raw = Buffer.from(await res.arrayBuffer());
  expect(raw.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  return raw;
}

export const imageCount = async (token: string, id: string) => ((await pdfBytes(token, id)).toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;

/** Texto impreso en un PDF de PDFKit: se inflan sus flujos y se leen las cadenas hexadecimales (el interletrado las parte en trozos). */
export async function pdfText(token: string, id: string): Promise<string> {
  const raw = await pdfBytes(token, id);
  const source = raw.toString('latin1');
  let content = '';
  for (const start of source.matchAll(/stream\r?\n/g)) {
    const from = start.index + start[0].length;
    try {
      content += inflateSync(raw.subarray(from, source.indexOf('endstream', from))).toString('latin1') + '\n';
    } catch {
      // flujos que no son texto comprimido (imágenes): no interesan
    }
  }
  return [...content.matchAll(/<([0-9a-fA-F]{2,})>/g)].map((m) => Buffer.from(m[1] as string, 'hex').toString('latin1')).join('');
}
