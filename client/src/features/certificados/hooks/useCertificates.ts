import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { certificateService, type CertificateFilters, type IssueCertificateInput } from '../services/certificateService';

const ROOT = ['certificates'] as const;

export function useCertificateOptions() {
  return useQuery({
    queryKey: [...ROOT, 'options'],
    queryFn: () => certificateService.options(),
    staleTime: 60_000,
  });
}

export function useCertificates(filters: CertificateFilters, enabled: boolean) {
  return useQuery({
    queryKey: [...ROOT, 'list', filters],
    queryFn: () => certificateService.list(filters),
    enabled,
  });
}

export function useCertificateCandidates(periodId: string, schoolId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...ROOT, 'candidates', periodId, schoolId],
    queryFn: () => certificateService.candidates(periodId, schoolId),
    enabled,
  });
}

/** Un certificado y la tutoría que lo respalda. Un identificador viejo o ajeno responde 404 y no se reintenta. */
export function useCertificate(id: string) {
  return useQuery({
    queryKey: [...ROOT, 'detail', id],
    queryFn: () => certificateService.get(id),
    enabled: id !== '',
    retry: false,
  });
}

/** Cada acción deja la lista, los candidatos y el detalle al día: el servidor es quien manda. */
function useRefreshing<TInput>(run: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROOT }),
  });
}

export const useIssueCertificate = () => useRefreshing((input: IssueCertificateInput) => certificateService.issue(input));
export const useVoidCertificate = () => useRefreshing((input: { id: string; reason: string }) => certificateService.void(input.id, input.reason));
