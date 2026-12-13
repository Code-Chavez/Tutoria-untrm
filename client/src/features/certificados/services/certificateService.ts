import { apiClient } from '@shared/services/apiClient';

export type CertificateStatus = 'EMITIDO' | 'ANULADO';

export interface CertificateFacts {
  acceptance: {
    status: string;
    respondedAt: string | null;
    cycle: number;
  } | null;
  sessionsHeld: number;
  semesterReportSubmitted: boolean;
}

export interface Certificate {
  id: string;
  status: CertificateStatus;
  number: string | null;
  periodId: string;
  periodName: string;
  schoolId: string;
  schoolName: string;
  tutorId: string;
  tutorName: string;
  createdAt: string;
  hasPdf: boolean;
  voidedAt: string | null;
  voidReason: string | null;
  pdfSha256: string | null;
}

export interface CertificateDetail extends Certificate {
  facts: CertificateFacts | null;
}

export interface CertificateCandidate {
  tutorId: string;
  tutorName: string;
  schoolId: string;
  schoolName: string;
  assignmentId: string;
  cycles: number[];
  sessionsHeld: number;
  semesterReportSubmitted: boolean;
  academicDegree: string | null;
}

export interface IssueCertificateInput {
  tutorId: string;
  periodId: string;
  schoolId: string;
  campusId?: string;
  tutorDegree?: string;
}

export interface CertificateOptions {
  periods: { id: string; name: string; isActive: boolean }[];
  currentPeriodId: string | null;
  /** `campuses`: sedes donde se dicta la escuela (la principal primero). */
  schools: { id: string; name: string; campuses?: { id: string; name: string }[] }[];
}

export interface CertificateFilters {
  periodId: string;
  schoolId?: string;
  status?: string;
}

const clean = (filters: Record<string, string | undefined>) => Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined && value !== ''));
const one = async (request: Promise<{ data: { certificate: CertificateDetail } }>): Promise<CertificateDetail> => (await request).data.certificate;

export const certificateService = {
  options: async (): Promise<CertificateOptions> => (await apiClient.get<CertificateOptions>('/certificates/options')).data,
  list: async (filters: CertificateFilters): Promise<Certificate[]> =>
    (
      await apiClient.get<{ certificates: Certificate[] }>('/certificates', {
        params: clean({ ...filters }),
      })
    ).data.certificates,
  candidates: async (periodId: string, schoolId?: string): Promise<CertificateCandidate[]> =>
    (await apiClient.get<{ candidates: CertificateCandidate[] }>('/certificates/candidates', { params: clean({ periodId, schoolId }) })).data.candidates,
  get: (id: string) => one(apiClient.get(`/certificates/${id}`)),
  issue: (input: IssueCertificateInput) => one(apiClient.post('/certificates', input)),
  void: (id: string, reason: string) => one(apiClient.post(`/certificates/${id}/void`, { reason })),
  /** Baja el PDF con la sesión (el enlace directo no llevaría el token) y lo entrega al navegador como archivo. */
  downloadPdf: async (id: string, number: string | null): Promise<void> => {
    const response = await apiClient.get(`/certificates/${id}/pdf`, {
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(response.data as Blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `certificado-${(number ?? id).replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },
};

export type CertificateAssetKind = 'universityLogo' | 'facultyLogo' | 'extraLogo' | 'watermark' | 'design' | 'signature';
export interface CertificateAssetStatus {
  kind: CertificateAssetKind;
  configured: boolean;
  editable: boolean;
}

const visualSettingsPath = (schoolId: string) => `/certificates/visual-settings/${schoolId}`;

export async function getCertificateVisualSettings(schoolId: string) {
  const { data } = await apiClient.get<{ assets: CertificateAssetStatus[] }>(visualSettingsPath(schoolId));
  return data.assets;
}

export async function saveCertificateAsset(schoolId: string, kind: CertificateAssetKind, file: File | null) {
  const path = `${visualSettingsPath(schoolId)}/${kind}`;
  if (!file) {
    await apiClient.delete(path);
    return;
  }
  const form = new FormData();
  form.append('file', file);
  await apiClient.put(path, form, { headers: { 'Content-Type': 'multipart/form-data' } });
}

export interface CertificateTextSettingsView {
  template: { title: string; bodyText: string; editable: boolean };
  school: { department: string | null; signatoryName: string | null; signatoryRole: string | null; editable: boolean };
  defaults: { title: string; bodyText: string; department: string; signatoryName: string; signatoryRole: string };
  variables: string[];
}

const textSettingsPath = (schoolId: string) => `/certificates/text-settings/${schoolId}`;

export async function getCertificateTextSettings(schoolId: string) {
  const { data } = await apiClient.get<CertificateTextSettingsView>(textSettingsPath(schoolId));
  return data;
}

export async function saveCertificateTemplateText(schoolId: string, values: { title: string; bodyText: string }) {
  await apiClient.put(`${textSettingsPath(schoolId)}/template`, values);
}

export async function saveCertificateSchoolText(schoolId: string, values: { department: string; signatoryName: string; signatoryRole: string }) {
  await apiClient.put(`${textSettingsPath(schoolId)}/school`, values);
}
