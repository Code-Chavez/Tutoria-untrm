/**
 * Estados de un certificado del docente tutor: se emite en un solo paso y solo puede anularse. La base de datos admite además los
 * estados de los trámites de demostración anteriores (`is_demo`), que la aplicación ya no muestra.
 */
export const CERTIFICATE_STATUSES = ['EMITIDO', 'ANULADO'] as const;

export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export const isCertificateStatus = (value: string): value is CertificateStatus => (CERTIFICATE_STATUSES as readonly string[]).includes(value);
