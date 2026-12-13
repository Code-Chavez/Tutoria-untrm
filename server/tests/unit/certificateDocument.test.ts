import { PDFDocument as PdfLibDocument } from 'pdf-lib';
import { CERTIFICATE_TEMPLATE, UNIVERSITY_NAME, composeCertificateText, formatCertificateDate } from '../../src/domain/certification/certificateDocument';
import { deriveAcronym, formatCertificateNumber, schoolRegistryAcronym } from '../../src/domain/certification/certificateNumber';
import { PdfCertificateRenderer } from '../../src/infrastructure/export/PdfCertificateRenderer';
import { isCertificatePdfDesign } from '../../src/infrastructure/export/certificateImage';

const data = {
  title: CERTIFICATE_TEMPLATE.title,
  bodyTemplate: CERTIFICATE_TEMPLATE.bodyText,
  number: '001-2026/UNTRM/FISME-EPIS',
  tutorName: 'Docente Ficticio Prueba',
  tutorDegree: 'Mg.',
  schoolName: 'Ingeniería de Sistemas',
  facultyName: 'Facultad de Ingeniería de Sistemas y Mecánica Eléctrica',
  department: 'Ingeniería de Sistemas',
  periodName: '2026-II',
  city: 'Bagua',
  signatoryName: 'Dr. Director Ficticio',
  signatoryRole: 'Director de Escuela de Ingeniería de Sistemas',
  issuedOn: new Date('2026-11-05T15:30:00.000Z'),
};

describe('número de registro', () => {
  it('sigue la forma del modelo de la escuela', () => {
    expect(formatCertificateNumber(1, 2026, deriveAcronym(data.facultyName), schoolRegistryAcronym(data.schoolName))).toBe('001-2026/UNTRM/FISME-EPIS');
  });

  it.each(['A', 'Medicina', data.facultyName, 'x'.repeat(80), 'Uno Dos Tres Cuatro Cinco Seis Siete Ocho Nueve Diez Once Doce Trece Catorce'])('cabe con cualquier nombre: %s', (name) => {
    expect(() => formatCertificateNumber(1, 2026, deriveAcronym(name), schoolRegistryAcronym(name))).not.toThrow();
  });
});

describe('texto del certificado', () => {
  const text = composeCertificateText(data);

  it('sigue el modelo, sin marcas de demostración ni resolución', () => {
    expect(text.intro).toBe(
      `El Director de la Escuela Profesional de Ingeniería de Sistemas de la Facultad de Ingeniería de Sistemas y Mecánica Eléctrica - FISME, de la ${UNIVERSITY_NAME}. Extiende la presente constancia a:`,
    );
    expect(text.name).toBe('Mg. DOCENTE FICTICIO PRUEBA');
    expect(text.numberLine).toBe('N.° REG. 001-2026/UNTRM/FISME-EPIS');
    expect(text.dateLine).toBe('Bagua, 05 noviembre de 2026.');
    expect(text.signatory.slice(0, 2)).toEqual(['Dr. Director Ficticio', 'Director de Escuela de Ingeniería de Sistemas']);
    const body = text.body.map((s) => s.text).join('');
    expect(body).toContain('semestre académico 2026-II');
    expect(body).not.toMatch(/[{}]|Resolución/);
    expect(text.body.filter((s) => s.bold).map((s) => s.text)).toEqual(['Comisión de Tutoría de Estudiantes']);
    expect(JSON.stringify(text)).not.toMatch(/DEMO/i);
  });

  it('sin grado se imprime solo el nombre', () => {
    expect(composeCertificateText({ ...data, tutorDegree: null }).name).toBe('DOCENTE FICTICIO PRUEBA');
  });

  it('la fecha es la del Perú, no la del servidor', () => {
    expect(formatCertificateDate(new Date('2026-02-01T03:00:00.000Z'))).toBe('31 enero de 2026');
  });
});

describe('PDF', () => {
  const pages = async (buffer: Buffer) => (await PdfLibDocument.load(buffer)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);

  it('es una sola página A4 horizontal, también con un nombre muy largo', async () => {
    const buffer = await new PdfCertificateRenderer().render(composeCertificateText({ ...data, tutorName: 'Nombre '.repeat(20) }));
    expect(await pages(buffer)).toEqual([[842, 595]]);
  });

  it('usa un diseño en PDF como fondo y sigue siendo una sola página', async () => {
    const source = await PdfLibDocument.create();
    source.addPage([842, 595]).drawText('DISEÑO');
    const design = Buffer.from(await source.save());
    expect(await isCertificatePdfDesign(design)).toBe(true);
    expect(await isCertificatePdfDesign(Buffer.from('%PDF-1.4 roto'))).toBe(false);
    const buffer = await new PdfCertificateRenderer().render(composeCertificateText(data), { design });
    expect(await pages(buffer)).toEqual([[842, 595]]);
  });
});
