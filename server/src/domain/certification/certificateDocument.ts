/**
 * Contenido del certificado del docente tutor. Aquí solo se COMPONE el texto, sin dibujar nada: así se prueba sin leer un PDF y el
 * generador (`CertificatePdfRenderer`) solo lo coloca en la página. La redacción sigue el modelo de la escuela.
 */
import { deriveAcronym } from './certificateNumber';

export const UNIVERSITY_NAME = 'Universidad Nacional Toribio Rodríguez de Mendoza de Amazonas';

export const CERTIFICATE_TEMPLATE = {
  name: 'Certificado de tutoría',
  version: 1,
  title: 'CERTIFICADO',
  // Variables: {escuela}, {facultad}, {departamento}, {periodo}.
  bodyText:
    'Docente adscrito al Departamento Académico de {departamento} de la {facultad}, como miembro de la {{Comisión de Tutoría de Estudiantes}} de la Escuela Profesional de {escuela}, a la fecha desempeñando su labor conforme a las actividades planificadas durante el semestre académico {periodo}.',
} as const;

/** Ciudad que se imprime en la fecha cuando la sede de la escuela no tiene una configurada. */
export const DEFAULT_CERTIFICATE_CITY = 'Chachapoyas';

export interface CertificatePrintData {
  title: string;
  /** Plantilla del cuerpo con variables; `{{…}}` marca el texto en negrita. */
  bodyTemplate: string;
  number: string;
  tutorName: string;
  /** Grado académico del docente («Mg.», «Dr.»); sin él se imprime solo el nombre. */
  tutorDegree?: string | null;
  schoolName: string;
  facultyName: string;
  department: string;
  periodName: string;
  /** Ciudad de la sede de la escuela. */
  city: string;
  signatoryName: string;
  signatoryRole: string;
  issuedOn: Date;
}

export interface TextSegment {
  text: string;
  bold?: boolean;
}

export interface CertificateText {
  title: string;
  intro: string;
  name: string;
  body: TextSegment[];
  dateLine: string;
  signatory: string[];
  numberLine: string;
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const PERU_OFFSET_MS = 5 * 3_600_000;

/** La fecha tal como se ve en el Perú (UTC−5, sin horario de verano), no según el huso del servidor. */
export const peruDate = (date: Date): Date => new Date(date.getTime() - PERU_OFFSET_MS);

/** «04 agosto de 2025», como en el modelo de la escuela. */
export function formatCertificateDate(date: Date): string {
  const local = peruDate(date);
  return `${String(local.getUTCDate()).padStart(2, '0')} ${MONTHS[local.getUTCMonth()]} de ${local.getUTCFullYear()}`;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z]+)\}/g, (match, key: string) => (key in values ? (values[key] as string) : match));
}

function segments(text: string): TextSegment[] {
  return text
    .split(/(\{\{.*?\}\})/)
    .filter((part) => part.length > 0)
    .map((part) => (part.startsWith('{{') ? { text: part.slice(2, -2), bold: true } : { text: part }));
}

export function composeCertificateText(data: CertificatePrintData): CertificateText {
  const values = { escuela: data.schoolName, facultad: data.facultyName, departamento: data.department, periodo: data.periodName };
  const faculty = `${data.facultyName} - ${deriveAcronym(data.facultyName)}`;
  const name = data.tutorName.toLocaleUpperCase('es-PE');
  return {
    title: data.title,
    intro: `El Director de la Escuela Profesional de ${data.schoolName} de la ${faculty}, de la ${UNIVERSITY_NAME}. Extiende la presente constancia a:`,
    name: data.tutorDegree ? `${data.tutorDegree} ${name}` : name,
    body: segments(fill(data.bodyTemplate, values)),
    dateLine: `${data.city}, ${formatCertificateDate(data.issuedOn)}.`,
    signatory: [data.signatoryName, data.signatoryRole, faculty, UNIVERSITY_NAME],
    numberLine: `N.° REG. ${data.number}`,
  };
}
