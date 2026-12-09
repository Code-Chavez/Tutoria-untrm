import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { QueryClientTestWrapper } from '@shared/test-utils/QueryClientTestWrapper';
import { AuthContext, type AuthContextValue } from '@features/auth/context/AuthContext';
import { CertificatesPage } from './CertificatesPage';
import { certificateService, type Certificate, type CertificateCandidate, type CertificateDetail } from '../services/certificateService';

vi.mock('../services/certificateService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/certificateService')>()),
  certificateService: { options: vi.fn(), list: vi.fn(), candidates: vi.fn(), get: vi.fn(), issue: vi.fn(), void: vi.fn(), downloadPdf: vi.fn() },
}));

const api = vi.mocked(certificateService);
const ALL = ['certificados:consultar', 'certificados:emitir', 'certificados:descargar', 'certificados:administrar'];

const base = (over: Partial<Certificate> = {}): Certificate => ({
  id: 'c1',
  status: 'EMITIDO',
  number: '001-2026/UNTRM/FISME-EPIS',
  periodId: 'p1',
  periodName: '2026-II',
  schoolId: 's1',
  schoolName: 'Ingeniería de Sistemas',
  tutorId: 't1',
  tutorName: 'Docente Ficticio',
  createdAt: '2026-11-01T12:00:00.000Z',
  hasPdf: true,
  voidedAt: null,
  voidReason: null,
  pdfSha256: 'abc',
  ...over,
});

const detail = (over: Partial<CertificateDetail> = {}): CertificateDetail => ({
  ...base(),
  facts: { acceptance: { status: 'ACEPTADA', respondedAt: '2026-10-20T12:00:00.000Z', cycle: 3 }, sessionsHeld: 4, semesterReportSubmitted: false },
  ...over,
});

const candidate = (over: Partial<CertificateCandidate> = {}): CertificateCandidate => ({
  tutorId: 't9',
  tutorName: 'Docente Candidato',
  schoolId: 's1',
  schoolName: 'Ingeniería de Sistemas',
  assignmentId: 'a9',
  cycles: [2, 4],
  sessionsHeld: 2,
  semesterReportSubmitted: false,
  academicDegree: 'Mg.',
  ...over,
});

const httpError = (status: number, message: string) => new AxiosError('x', 'ERR_BAD_REQUEST', undefined, undefined, { status, statusText: '', data: { error: message }, headers: {}, config: {} as never });

const auth = (permissions: string[], id = 'u1'): AuthContextValue => ({
  user: { id, email: 'dbu@untrm.edu.pe', firstName: 'Ana', lastName: 'Directora', role: 'Rol a medida', permissions },
  isAuthenticated: true,
  isSessionFresh: true,
  login: vi.fn(),
  logout: vi.fn(),
  markPasswordChanged: vi.fn(),
});

function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="search">{location.search}</output>
      <button onClick={() => navigate(-1)}>atrás</button>
    </>
  );
}

const renderPage = (permissions = ALL, url = '/certificados', id = 'u1') =>
  render(
    <AuthContext.Provider value={auth(permissions, id)}>
      <MemoryRouter initialEntries={[url]}>
        <QueryClientTestWrapper>
          <CertificatesPage />
          <Probe />
        </QueryClientTestWrapper>
      </MemoryRouter>
    </AuthContext.Provider>,
  );

const search = () => screen.getByTestId('search').textContent;

describe('CertificatesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    api.options.mockResolvedValue({ periods: [{ id: 'p1', name: '2026-II', isActive: true }], currentPeriodId: 'p1', schools: [{ id: 's1', name: 'Ingeniería de Sistemas' }] });
    api.list.mockResolvedValue([base()]);
    api.candidates.mockResolvedValue([candidate(), candidate({ tutorId: 't8', tutorName: 'Docente Sin Sesiones', sessionsHeld: 0 })]);
    api.get.mockImplementation(async (id: string) => detail({ id }));
  });

  it('muestra los certificados y los docentes por certificar, sin avisos de demostración ni resolución', async () => {
    renderPage();
    expect(await screen.findByText('001-2026/UNTRM/FISME-EPIS')).toBeInTheDocument();
    expect(await screen.findByText('Docente Candidato')).toBeInTheDocument();
    expect(screen.queryByText(/demostración/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/resolución/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generar certificado de Docente Sin Sesiones' })).toBeDisabled();
  });

  it('genera el certificado en un paso, con el grado del docente, y lo abre', async () => {
    const user = userEvent.setup();
    api.issue.mockResolvedValue(detail({ id: 'nuevo' }));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Generar certificado de Docente Candidato' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Grado académico/)).toHaveValue('Mg.');
    await user.click(within(dialog).getByRole('button', { name: 'Generar certificado' }));
    await waitFor(() => expect(api.issue).toHaveBeenCalledWith({ tutorId: 't9', periodId: 'p1', schoolId: 's1', tutorDegree: 'Mg.' }));
    await waitFor(() => expect(search()).toContain('certificado=nuevo'));
  });

  it('si falta un logo o la firma, muestra lo que dice el servidor y no cierra la ventana', async () => {
    const user = userEvent.setup();
    api.issue.mockRejectedValue(httpError(409, 'Antes de emitir, carga en «Diseño del certificado»: tu firma'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Generar certificado de Docente Candidato' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Generar certificado' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('tu firma');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('descarga y anula un certificado emitido; el motivo es obligatorio', async () => {
    const user = userEvent.setup();
    api.void.mockResolvedValue(detail({ status: 'ANULADO' }));
    renderPage(ALL, '/certificados?certificado=c1');
    await user.click(await screen.findByRole('button', { name: 'Descargar PDF' }));
    expect(api.downloadPdf).toHaveBeenCalledWith('c1', '001-2026/UNTRM/FISME-EPIS');
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    const confirm = await screen.findByRole('button', { name: 'Anular el certificado' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Motivo de la anulación'), 'Error en el nombre del docente');
    await user.click(confirm);
    await waitFor(() => expect(api.void).toHaveBeenCalledWith('c1', 'Error en el nombre del docente'));
  });

  it('una cuenta de solo consulta no ve acciones de emitir, descargar ni anular', async () => {
    renderPage(['certificados:consultar'], '/certificados?certificado=c1');
    expect(await screen.findByRole('heading', { name: 'Certificado de Docente Ficticio' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular' })).not.toBeInTheDocument();
    expect(screen.queryByText('Docentes por certificar')).not.toBeInTheDocument();
    expect(api.candidates).not.toHaveBeenCalled();
  });

  it('un certificado ajeno o inexistente lo dice sin romper la pantalla', async () => {
    api.get.mockRejectedValue(httpError(404, 'Certificado no encontrado'));
    renderPage(ALL, '/certificados?certificado=zzz');
    expect(await screen.findByRole('alert')).toHaveTextContent('No se encontró este certificado');
  });
});
