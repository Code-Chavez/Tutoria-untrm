import { useState } from 'react';
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, PageHeader, SelectField, TableSkeleton } from '@shared/components/ui';
import { FileTextIcon } from '@shared/components/icons';
import { useUrlParams } from '@shared/hooks/useUrlParams';
import { getApiErrorMessage } from '@shared/services/apiClient';
import { useAuth } from '@features/auth/hooks/useAuth';
import { CertificateDialog } from '../components/CertificateDialog';
import { CertificateVisualSettings } from '../components/CertificateVisualSettings';
import { IssueDialog } from '../components/IssueDialog';
import { ReasonDialog } from '../components/ReasonDialog';
import { STATUS_LABEL, STATUS_OPTIONS, STATUS_TONE, tutoringSummary } from '../certificateLabels';
import { useCertificateCandidates, useCertificateOptions, useCertificates, useVoidCertificate } from '../hooks/useCertificates';
import styles from './CertificatesPage.module.css';

/**
 * Certificados de los docentes tutores. El periodo, la escuela, el estado, el certificado abierto y la ventana abierta viven en la URL:
 * recargar o compartir el enlace vuelve a la misma vista, y «atrás» cierra la ventana. El motivo de una anulación se conserva como
 * borrador de la pestaña, nunca en la URL.
 */
export function CertificatesPage() {
  const { user } = useAuth();
  const can = (permission: string) => !!user?.permissions?.includes(permission);
  const url = useUrlParams();
  const options = useCertificateOptions();

  // Un valor de la URL que ya no existe (periodo o escuela ajenos, estado inventado) se ignora: la pantalla no se rompe.
  const periodParam = url.get('periodo');
  const periodId = options.data?.periods.some((p) => p.id === periodParam) ? periodParam : (options.data?.currentPeriodId ?? options.data?.periods[0]?.id ?? '');
  const schoolParam = url.get('escuela');
  const schoolId = options.data?.schools.some((s) => s.id === schoolParam) ? schoolParam : '';
  const statusParam = url.get('estado');
  const status = STATUS_OPTIONS.some((s) => s.value === statusParam) ? statusParam : '';
  const periodName = options.data?.periods.find((p) => p.id === periodId)?.name ?? '';

  const certificates = useCertificates({ periodId, schoolId, status }, periodId !== '');
  const candidates = useCertificateCandidates(periodId, schoolId, periodId !== '' && can('certificados:emitir'));

  const openId = url.get('certificado');
  const issuing = url.get('emitir');
  const candidate = (candidates.data ?? []).find((c) => `${c.tutorId}|${c.schoolId}` === issuing);
  const voiding = url.get('dialogo') === 'anular';
  const setFilter = (patch: Record<string, string>) => url.set(patch, { replace: true });
  const openCertificate = (id: string) => url.set({ certificado: id, emitir: null, dialogo: null });
  const closeAll = () => url.set({ certificado: null, emitir: null, dialogo: null }, { replace: true });
  const closeSub = () => url.set({ dialogo: null }, { replace: true });

  const voidCertificate = useVoidCertificate();
  const [dialogError, setDialogError] = useState('');

  const submitVoid = async (reason: string): Promise<boolean> => {
    setDialogError('');
    try {
      await voidCertificate.mutateAsync({ id: openId, reason });
      closeSub();
      return true;
    } catch (error) {
      setDialogError(getApiErrorMessage(error));
      return false;
    }
  };

  const list = certificates.data ?? [];

  return (
    <div>
      <PageHeader title="Certificados" subtitle="Certificados de los docentes tutores: generar, descargar y anular." icon={<FileTextIcon size={24} />} />

      {(can('certificados:emitir') || can('branding:manage')) && options.data && <CertificateVisualSettings schools={options.data.schools} preferredSchool={schoolId} />}

      {options.isLoading ? (
        <TableSkeleton rows={4} columns={4} />
      ) : options.isError ? (
        <EmptyState icon={<FileTextIcon size={26} />} title="No se pudo cargar la pantalla" description={getApiErrorMessage(options.error)} />
      ) : (
        <>
          <div className={styles.filters}>
            <div>
              <label htmlFor="cert-period">Periodo</label>
              <SelectField id="cert-period" value={periodId} onChange={(e) => setFilter({ periodo: e.target.value })}>
                {(options.data?.periods ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <div>
              <label htmlFor="cert-school">Escuela profesional</label>
              <SelectField id="cert-school" value={schoolId} onChange={(e) => setFilter({ escuela: e.target.value })}>
                <option value="">Todas mis escuelas</option>
                {(options.data?.schools ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <div>
              <label htmlFor="cert-status">Estado</label>
              <SelectField id="cert-status" value={status} onChange={(e) => setFilter({ estado: e.target.value })}>
                <option value="">Todos</option>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          {can('certificados:emitir') && (
            <Card>
              <CardHeader title="Docentes por certificar" description="Docentes con designación aceptada en el periodo que todavía no tienen certificado." />
              <CardBody>
                {candidates.isLoading ? (
                  <TableSkeleton rows={3} columns={4} />
                ) : candidates.isError ? (
                  <EmptyState icon={<FileTextIcon size={26} />} title="No se pudieron cargar los docentes" description={getApiErrorMessage(candidates.error)} />
                ) : (candidates.data ?? []).length === 0 ? (
                  <p className={styles.muted}>No hay docentes pendientes de certificar.</p>
                ) : (
                  <div className={styles.scroll} role="region" aria-label="Docentes por certificar" tabIndex={0}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th scope="col">Docente</th>
                          <th scope="col">Escuela</th>
                          <th scope="col">Tutoría del periodo</th>
                          <th scope="col">
                            <span className={styles.srOnly}>Acciones</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(candidates.data ?? []).map((c) => (
                          <tr key={`${c.tutorId}|${c.schoolId}`}>
                            <td>{c.tutorName}</td>
                            <td>{c.schoolName}</td>
                            <td>{tutoringSummary(c)}</td>
                            <td>
                              <Button size="sm" disabled={c.sessionsHeld === 0} aria-label={`Generar certificado de ${c.tutorName}`} onClick={() => url.set({ emitir: `${c.tutorId}|${c.schoolId}`, certificado: null })}>
                                Generar certificado
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="Certificados emitidos" description={periodName ? `Periodo ${periodName}.` : undefined} />
            <CardBody>
              {certificates.isLoading ? (
                <TableSkeleton rows={4} columns={5} />
              ) : certificates.isError ? (
                <EmptyState icon={<FileTextIcon size={26} />} title="No se pudieron cargar los certificados" description={getApiErrorMessage(certificates.error)} />
              ) : list.length === 0 ? (
                <EmptyState icon={<FileTextIcon size={26} />} title="Sin certificados" description="Todavía no hay certificados con estos filtros." />
              ) : (
                <div className={styles.scroll} role="region" aria-label="Certificados emitidos" tabIndex={0}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Docente</th>
                        <th scope="col">Escuela</th>
                        <th scope="col">Estado</th>
                        <th scope="col">Número</th>
                        <th scope="col">
                          <span className={styles.srOnly}>Acciones</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((c) => (
                        <tr key={c.id}>
                          <td>{c.tutorName}</td>
                          <td>{c.schoolName}</td>
                          <td>
                            <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                          </td>
                          <td>{c.number ?? '—'}</td>
                          <td>
                            <Button size="sm" variant="secondary" aria-label={`Ver certificado de ${c.tutorName}`} onClick={() => openCertificate(c.id)}>
                              Ver certificado
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {openId && <CertificateDialog id={openId} can={can} onClose={closeAll} onVoid={() => url.set({ dialogo: 'anular' })} />}

      {candidate && !openId && (
        <IssueDialog
          candidate={candidate}
          periodId={periodId}
          periodName={periodName}
          campuses={options.data?.schools.find((x) => x.id === candidate.schoolId)?.campuses ?? []}
          onClose={closeAll}
          onIssued={openCertificate}
        />
      )}

      {voiding && openId && (
        <ReasonDialog
          title="Anular el certificado"
          label="Motivo de la anulación"
          help="Un certificado anulado no se reabre y su número no se reutiliza."
          submitLabel="Anular el certificado"
          minLength={10}
          danger
          draftOwnerId={user?.id}
          draftKey={`certificado.anular.${openId}`}
          busy={voidCertificate.isPending}
          error={dialogError}
          onSubmit={submitVoid}
          onClose={() => {
            setDialogError('');
            closeSub();
          }}
        />
      )}
    </div>
  );
}
