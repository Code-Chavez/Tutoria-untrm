import { useState, type FormEvent } from 'react';
import { Button, SelectField } from '@shared/components/ui';
import { CloseIcon } from '@shared/components/icons';
import { useDialog } from '@shared/hooks/useDialog';
import { getApiErrorMessage } from '@shared/services/apiClient';
import { useIssueCertificate } from '../hooks/useCertificates';
import { tutoringSummary } from '../certificateLabels';
import type { CertificateCandidate } from '../services/certificateService';
import styles from './CertificateDialogs.module.css';

interface Props {
  candidate: CertificateCandidate;
  periodId: string;
  periodName: string;
  /** Sedes donde se dicta la escuela: con más de una, quien emite elige cuál (su ciudad va en la fecha). */
  campuses: { id: string; name: string }[];
  onClose: () => void;
  onIssued: (certificateId: string) => void;
}

export function IssueDialog({ candidate, periodId, periodName, campuses, onClose, onIssued }: Props) {
  const dialogRef = useDialog(onClose);
  const issue = useIssueCertificate();
  const [degree, setDegree] = useState(candidate.academicDegree ?? '');
  const [campusId, setCampusId] = useState('');
  const [error, setError] = useState('');
  const chosenCampus = campusId || campuses[0]?.id || '';
  const eligible = candidate.sessionsHeld > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!eligible || issue.isPending) return;
    setError('');
    try {
      const created = await issue.mutateAsync({
        tutorId: candidate.tutorId,
        periodId,
        schoolId: candidate.schoolId,
        tutorDegree: degree.trim(),
        ...(campuses.length > 1 && { campusId: chosenCampus }),
      });
      onIssued((created as { id: string }).id);
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.panel} role="dialog" aria-modal="true" aria-labelledby="cert-issue-title" ref={dialogRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit}>
          <div className={styles.header}>
            <h2 id="cert-issue-title">Certificado de {candidate.tutorName}</h2>
            <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar">
              <CloseIcon size={18} />
            </button>
          </div>
          <p className={styles.muted}>
            {candidate.schoolName}, periodo {periodName}. Tutoría: {tutoringSummary(candidate)}
          </p>
          <label htmlFor="cert-degree">Grado académico del docente (opcional)</label>
          <input id="cert-degree" className={styles.input} value={degree} maxLength={20} placeholder="Ej.: Mg." onChange={(e) => setDegree(e.target.value)} />
          {campuses.length > 1 && (
            <>
              <label htmlFor="cert-campus">Sede donde se emite</label>
              <SelectField id="cert-campus" value={chosenCampus} onChange={(e) => setCampusId(e.target.value)}>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectField>
            </>
          )}
          <p className={styles.muted}>Llevará tu firma, la que cargaste en «Diseño del certificado».</p>
          {!eligible && <p className={styles.notice}>Todavía no se puede emitir: el docente no tiene ninguna sesión de tutoría realizada en el periodo.</p>}
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={issue.isPending} disabled={!eligible}>
              Generar certificado
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
