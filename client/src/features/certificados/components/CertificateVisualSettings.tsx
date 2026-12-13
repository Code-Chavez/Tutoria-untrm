import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, FileDropzone, SelectField } from '@shared/components/ui';
import { getApiErrorMessage } from '@shared/services/apiClient';
import { getCertificateVisualSettings, saveCertificateAsset, type CertificateAssetStatus, type CertificateOptions } from '../services/certificateService';
import { CertificateTextSettings } from './CertificateTextSettings';
import styles from '../pages/CertificatesPage.module.css';

const labels = {
  universityLogo: ['Logo de la universidad', 'Obligatorio. Se usa en todas las facultades.'],
  facultyLogo: ['Logo de la facultad', 'Obligatorio. Se usa en todas las escuelas de esta facultad.'],
  extraLogo: ['Otro logo (opcional)', 'Va arriba, al centro, en los certificados de esta facultad.'],
  watermark: ['Sello de fondo', 'Marca de agua tenue al centro. No se usa si hay un diseño de fondo.'],
  design: ['Diseño de fondo (opcional)', 'Una hoja A4 horizontal que reemplaza las franjas y el sello de fondo.'],
  signature: ['Mi firma', 'Obligatoria. Va en los certificados de esta escuela que generes con tu cuenta.'],
} as const;

const MB = 1024 * 1024;

function AssetForm({ schoolId, asset }: { schoolId: string; asset: CertificateAssetStatus }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState('');
  const mutation = useMutation({
    mutationFn: (image: File | null) => saveCertificateAsset(schoolId, asset.kind, image),
    onSuccess: async (_, image) => {
      setFile(null);
      await queryClient.invalidateQueries({ queryKey: ['certificate-visual-settings', schoolId] });
      setNotice(image ? 'Archivo guardado.' : 'Archivo retirado.');
    },
  });
  const isDesign = asset.kind === 'design';
  const limit = (isDesign ? 3 : 1) * MB;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (file && file.size <= limit && !mutation.isPending) mutation.mutate(file);
  };
  const [label, help] = labels[asset.kind];
  const tooLarge = !!file && file.size > limit;
  return (
    <form className={styles.assetForm} onSubmit={submit}>
      <strong>{label}</strong>
      <small id={`${id}-help`}>{help} {asset.configured ? 'Configurada.' : 'Sin configurar.'}</small>
      {asset.editable && (
        <div className={styles.assetActions}>
          <FileDropzone
            key={mutation.submittedAt && !file ? mutation.submittedAt : 'file'}
            ariaLabel={label}
            accept={isDesign ? 'application/pdf,image/png,image/jpeg' : 'image/png,image/jpeg'}
            hint={file ? `Elegido: ${file.name}` : isDesign ? 'PDF, PNG o JPG · máximo 3 MB' : 'PNG o JPG · máximo 1 MB'}
            busy={mutation.isPending}
            onFile={(picked) => {
              mutation.reset();
              setNotice('');
              setFile(picked);
            }}
          />
          <Button type="submit" size="sm" disabled={!file || tooLarge || mutation.isPending}>Guardar</Button>
          {asset.configured && <Button type="button" variant="secondary" size="sm" disabled={mutation.isPending} onClick={() => { setNotice(''); mutation.mutate(null); }}>Quitar</Button>}
        </div>
      )}
      {tooLarge && <small role="alert">El archivo supera {isDesign ? 3 : 1} MB.</small>}
      {mutation.isError && <small role="alert">{getApiErrorMessage(mutation.error)}</small>}
      <small role="status">{mutation.isPending ? 'Guardando cambio…' : notice}</small>
    </form>
  );
}

export function CertificateVisualSettings({ schools, preferredSchool }: { schools: CertificateOptions['schools']; preferredSchool: string }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const schoolId = selected || preferredSchool || schools[0]?.id || '';
  const settings = useQuery({
    queryKey: ['certificate-visual-settings', schoolId],
    queryFn: () => getCertificateVisualSettings(schoolId),
    enabled: open && !!schoolId,
    staleTime: 0,
  });

  if (!schools.length) return null;
  return (
    <details className={styles.visualSettings} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Diseño del certificado</summary>
      <p>Guarda las imágenes y los textos una vez y cámbialos cuando haga falta. Se aplican a los certificados que generes después; los ya emitidos no cambian.</p>
      <label htmlFor="cert-visual-school">Escuela para configurar el diseño</label>
      <SelectField id="cert-visual-school" value={schoolId} onChange={(event) => setSelected(event.target.value)}>
        {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
      </SelectField>
      {settings.isLoading && <p role="status">Cargando configuración…</p>}
      {settings.isError && <p role="alert">{getApiErrorMessage(settings.error)}</p>}
      <div className={styles.assetGrid}>
        {settings.data?.map((asset) => <AssetForm key={`${schoolId}-${asset.kind}`} schoolId={schoolId} asset={asset} />)}
      </div>
      <CertificateTextSettings schoolId={schoolId} open={open} />
    </details>
  );
}
