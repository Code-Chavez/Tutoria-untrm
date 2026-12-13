import { formatCertificateNumber } from '../src/domain/certification/certificateNumber';

describe('número de registro del certificado', () => {
  it('secuencia de tres cifras, año y siglas, como en el modelo de la escuela', () => {
    expect(formatCertificateNumber(1, 2026, 'fisme', 'epis')).toBe('001-2026/UNTRM/FISME-EPIS');
    expect(formatCertificateNumber(123, 2026, 'FISME', 'EPIS')).toBe('123-2026/UNTRM/FISME-EPIS');
    expect(formatCertificateNumber(1000, 2027, 'FAC', 'EPESC')).toBe('1000-2027/UNTRM/FAC-EPESC');
  });

  it.each([
    ['secuencia cero', 0, 2026, 'FAC', 'ESC'],
    ['secuencia negativa', -1, 2026, 'FAC', 'ESC'],
    ['secuencia decimal', 1.5, 2026, 'FAC', 'ESC'],
    ['año fuera de rango', 1, 1999, 'FAC', 'ESC'],
    ['siglas de facultad vacías', 1, 2026, '', 'ESC'],
    ['siglas con símbolos', 1, 2026, 'FAC/X', 'ESC'],
    ['siglas demasiado largas', 1, 2026, 'FAC', 'ABCDEFGHIJKLMNO'],
  ])('rechaza %s', (_name, sequence, year, faculty, school) => {
    expect(() => formatCertificateNumber(sequence, year, faculty, school)).toThrow(RangeError);
  });
});
