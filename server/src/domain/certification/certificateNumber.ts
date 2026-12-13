/**
 * Número de registro del certificado del docente tutor, con la forma del modelo de la escuela:
 * `NNN-AAAA/UNTRM/{siglas facultad}-EP{siglas escuela}` (p. ej. `001-2026/UNTRM/FISME-EPIS`). La secuencia es propia de cada
 * facultad y escuela y empieza en 001 cada año.
 */
const ACRONYM = /^[A-Z0-9]{2,14}$/;

export function formatCertificateNumber(sequence: number, year: number, facultyAcronym: string, schoolAcronym: string): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError('La secuencia del certificado debe ser un entero positivo.');
  if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new RangeError('El año del certificado no es válido.');
  const faculty = facultyAcronym.trim().toUpperCase();
  const school = schoolAcronym.trim().toUpperCase();
  if (!ACRONYM.test(faculty) || !ACRONYM.test(school)) throw new RangeError('Las siglas de facultad y escuela deben tener de 2 a 14 letras o dígitos.');
  return `${String(sequence).padStart(3, '0')}-${year}/UNTRM/${faculty}-${school}`;
}

const STOPWORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en', 'para', 'a']);

/**
 * Iniciales de las palabras significativas del nombre («Facultad de Ingeniería de Sistemas y Mecánica Eléctrica» → FISME).
 */
export function deriveAcronym(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0 && !STOPWORDS.has(w.toLowerCase()));
  let acronym = words.map((w) => w[0]!.toUpperCase()).join('');
  if (acronym.length < 2) acronym = (words.join('') + 'XX').slice(0, 3).toUpperCase();
  return acronym.slice(0, 12);
}

/** Siglas de la escuela profesional en el número: «Ingeniería de Sistemas» → EPIS. */
export const schoolRegistryAcronym = (schoolName: string): string => `EP${deriveAcronym(schoolName)}`;
