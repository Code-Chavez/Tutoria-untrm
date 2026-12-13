import { useState } from 'react';
import { Badge, Button } from '@shared/components/ui';
import { CloseIcon } from '@shared/components/icons';
import { useDialog } from '@shared/hooks/useDialog';
import { getApiErrorMessage } from '@shared/services/apiClient';
import { useCertificate } from '../hooks/useCertificates';
import { STATUS_LABEL, STATUS_TONE, tutoringSummary } from '../certificateLabels';
import { certificateService, type CertificateDetail } from '../services/certificateService';
import styles from './CertificateDialogs.module.css';

interface Props {
  id: string;
  can: (permission: string) => boolean;
  onClose: () => void;
  onVoid: () => void;
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString('es-PE', { dateStyle: 'medium', timeZone: 'America/Lima' });

export function CertificateDialog({ id, can, onClose, onVoid }: Props) {
  const dialogRef = useDialog(onClose);
  const query = useCertificate(id);
  const certificate = query.data;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={`${styles.panel} ${styles.wide}`} role="dialog" aria-modal="true" aria-labelledby="cert-detail-title" ref={dialogRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h2 id="cert-detail-title">{certificate ? `Certificado de ${certificate.tutorName}` : 'Certificado'}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar">
            <CloseIcon size={18} />
          </button>
        </div>

        {query.isLoading && <p className={styles.muted}>Cargando…</p>}
        {query.isError && (
          <>
            <p role="alert" className={styles.error}>
              No se encontró este certificado. Puede que ya no exista o que esté fuera de tu alcance.
            </p>
            <div className={styles.actions}>
              <Button onClick={onClose}>Cerrar</Button>
            </div>
          </>
        )}

        {certificate && <CertificateBody certificate={certificate} can={can} onClose={onClose} onVoid={onVoid} />}
      </div>
    </div>
  );
}

function CertificateBody({ certificate, can, onClose, onVoid }: { certificate: CertificateDetail } & Omit<Props, 'id'>) {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setError('');
    setDownloading(true);
    try {
      await certificateService.downloadPdf(certificate.id, certificate.number);
      setFeedback('El certificado se descargó.');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <dl className={styles.summary}>
        <div>
          <dt>Escuela</dt>
          <dd>{certificate.schoolName}</dd>
        </div>
        <div>
          <dt>Periodo</dt>
          <dd>{certificate.periodName}</dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd>
            <Badge tone={STATUS_TONE[certificate.status]}>{STATUS_LABEL[certificate.status]}</Badge>
          </dd>
        </div>
        <div>
          <dt>Número de registro</dt>
          <dd>{certificate.number}</dd>
        </div>
        <div>
          <dt>Emitido el</dt>
          <dd>{fmt(certificate.createdAt)}</dd>
        </div>
        {certificate.voidedAt && (
          <div>
            <dt>Anulado el</dt>
            <dd>{fmt(certificate.voidedAt)}</dd>
          </div>
        )}
      </dl>
      {certificate.facts && <p className={styles.muted}>Tutoría del periodo: {tutoringSummary(certificate.facts)}</p>}
      {certificate.voidReason && (
        <p className={styles.notice}>
          <strong>Motivo de la anulación:</strong> {certificate.voidReason}
        </p>
      )}

      {feedback && (
        <p role="status" className={styles.muted}>
          {feedback}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      <div className={styles.actions}>
        {certificate.hasPdf && can('certificados:descargar') && (
          <Button loading={downloading} onClick={() => void download()}>
            Descargar PDF
          </Button>
        )}
        {certificate.status === 'EMITIDO' && can('certificados:administrar') && (
          <Button variant="danger" onClick={onVoid}>
            Anular
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      </div>
    </>
  );
}
