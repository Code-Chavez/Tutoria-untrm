import multer from 'multer';
import { certificateAssetKinds } from '@application/use-cases/certification/CertificateVisualSettings';
import { isCertificateImage, isCertificatePdfDesign } from '@infrastructure/export/certificateImage';
import { detectFileKind } from '../middleware/fileSignature';
import { Router, type IRouter, type Request, type Response } from 'express';
import { z } from 'zod';
import { container } from '../../../infrastructure/container';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { auditAccess, byParam } from '../middleware/auditAccess';
import {
  CertificateForbiddenError,
  CertificateNotFoundError,
  InvalidCertificateFilterError,
} from '@application/use-cases/certification/CertificateQueryUseCases';
import {
  CertificateFileIntegrityError,
  CertificateNotEligibleError,
  CertificateNotReadyError,
  CertificateSchoolNotFoundError,
  CertificateStateError,
  InvalidCertificateInputError,
} from '@application/use-cases/certification/CertificateIssuanceUseCases';
import { CertificateAlreadyExistsError } from '@domain/repositories/CertificateWorkflowRepository';

const router: IRouter = Router();
const requireAuth = authenticate(container.services.tokenService);

const filtersSchema = z.object({
  periodId: z.string().uuid('El periodo debe ser un UUID válido').optional(),
  schoolId: z.string().uuid('La escuela debe ser un UUID válido').optional(),
  status: z.string().min(1).max(40).optional(),
});

const issueSchema = z.object({
  tutorId: z.string().uuid('El docente debe ser un UUID válido'),
  periodId: z.string().uuid('El periodo debe ser un UUID válido'),
  schoolId: z.string().uuid('La escuela debe ser un UUID válido'),
  campusId: z.string().uuid('La sede debe ser un UUID válido').optional(),
  tutorDegree: z.string().max(100).nullish(),
});
const reasonSchema = z.object({ reason: z.string().max(2000).optional() });

function fail(res: Response, error: unknown) {
  if (error instanceof z.ZodError) res.status(400).json({ error: 'Datos de entrada inválidos', details: error.issues });
  else if (error instanceof InvalidCertificateFilterError || error instanceof InvalidCertificateInputError) res.status(400).json({ error: error.message });
  else if (error instanceof CertificateForbiddenError) res.status(403).json({ error: error.message });
  else if (error instanceof CertificateNotFoundError || error instanceof CertificateSchoolNotFoundError) res.status(404).json({ error: error.message });
  else if (
    error instanceof CertificateStateError ||
    error instanceof CertificateNotEligibleError ||
    error instanceof CertificateAlreadyExistsError ||
    error instanceof CertificateNotReadyError
  )
    res.status(409).json({ error: error.message });
  else if (error instanceof CertificateFileIntegrityError) {
    console.error('Certificado: el archivo no coincide con su huella', error);
    res.status(500).json({ error: error.message });
  }
  else {
    console.error('Error en certificados', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
}

// Certificados del docente tutor.
// El alcance sale de la misma fuente que el de los tutorados; fuera de él un certificado responde «no encontrado».
router.get('/certificates', requireAuth, authorize(['certificados:consultar']), async (req: Request, res: Response) => {
  try {
    const filters = filtersSchema.parse(req.query);
    res.status(200).json({ certificates: await container.useCases.listCertificatesUseCase.execute(req.auth?.sub as string, filters) });
  } catch (error) {
    fail(res, error);
  }
});

// `candidates` y `options` van ANTES de `/certificates/:id`: si no, «candidates» se leería como un identificador.
router.get('/certificates/candidates', requireAuth, authorize(['certificados:emitir']), async (req: Request, res: Response) => {
  try {
    const filters = z.object({ periodId: z.string().uuid('El periodo debe ser un UUID válido'), schoolId: z.string().uuid('La escuela debe ser un UUID válido').optional() }).parse(req.query);
    res.status(200).json({ candidates: await container.useCases.listCertificateCandidatesUseCase.execute(req.auth?.sub as string, filters) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/certificates/options', requireAuth, authorize(['certificados:consultar']), async (req: Request, res: Response) => {
  try {
    res.status(200).json(await container.useCases.getCertificateOptionsUseCase.execute(req.auth?.sub as string));
  } catch (error) {
    fail(res, error);
  }
});

const IMAGE_LIMIT = 1024 * 1024;
const DESIGN_LIMIT = 3 * 1024 * 1024;
const assetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: DESIGN_LIMIT, files: 1, fields: 0 } }).single('file');
const assetAccess = authorize(['certificados:consultar']);
const assetPath = '/certificates/visual-settings/:schoolId';
const assetSchool = z.string().uuid();

router.get(assetPath, requireAuth, assetAccess, async (req, res) => {
  try {
    const assets = await container.useCases.certificateVisualSettings.status(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? []);
    res.set('Cache-Control', 'no-store').json({ assets });
  } catch (error) {
    fail(res, error);
  }
});

router.put(`${assetPath}/:kind`, requireAuth, assetAccess, (req, res) => {
  assetUpload(req, res, async (uploadError?: unknown) => {
    if (uploadError) {
      const tooLarge = uploadError instanceof multer.MulterError && uploadError.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({ error: 'Sube un solo archivo: imagen PNG o JPG de hasta 1 MB, o un diseño de hasta 3 MB' });
      return;
    }
    try {
      const assetKind = z.enum(certificateAssetKinds).parse(req.params.kind);
      const file = req.file?.buffer;
      const type = file && detectFileKind(file);
      const isImage = type === 'png' || type === 'jpeg';
      if (assetKind === 'design') {
        const valid = !!file && (isImage ? isCertificateImage(file, type, 4000) : type === 'pdf' && (await isCertificatePdfDesign(file)));
        if (!valid) {
          res.status(400).json({ error: 'El diseño debe ser un PDF sin contraseña, o un JPG o PNG estándar de hasta 4000 píxeles' });
          return;
        }
      } else {
        if (file && file.length > IMAGE_LIMIT) {
          res.status(413).json({ error: 'La imagen supera 1 MB' });
          return;
        }
        if (!file || !isImage || !isCertificateImage(file, type)) {
          res.status(400).json({ error: 'Usa un JPG o un PNG estándar de 8 bits, sin entrelazar, de hasta 2000 × 2000 píxeles' });
          return;
        }
      }
      await container.useCases.certificateVisualSettings.save(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? [], assetKind, file!, req.ip);
      res.sendStatus(204);
    } catch (error) {
      fail(res, error);
    }
  });
});

router.delete(`${assetPath}/:kind`, requireAuth, assetAccess, async (req, res) => {
  try {
    await container.useCases.certificateVisualSettings.save(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? [], z.enum(certificateAssetKinds).parse(req.params.kind), null, req.ip);
    res.sendStatus(204);
  } catch (error) {
    fail(res, error);
  }
});

const textPath = '/certificates/text-settings/:schoolId';
const templateBody = z.object({ title: z.unknown(), bodyText: z.unknown() });
const schoolBody = z.object({ department: z.unknown(), signatoryName: z.unknown(), signatoryRole: z.unknown() });

router.get(textPath, requireAuth, assetAccess, async (req, res) => {
  try {
    const view = await container.useCases.certificateTextSettings.view(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? []);
    res.set('Cache-Control', 'no-store').json(view);
  } catch (error) {
    fail(res, error);
  }
});

router.put(`${textPath}/template`, requireAuth, assetAccess, async (req, res) => {
  try {
    await container.useCases.certificateTextSettings.saveTemplate(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? [], templateBody.parse(req.body), req.ip);
    res.sendStatus(204);
  } catch (error) {
    fail(res, error);
  }
});

router.put(`${textPath}/school`, requireAuth, assetAccess, async (req, res) => {
  try {
    await container.useCases.certificateTextSettings.saveSchool(req.auth!.sub, assetSchool.parse(req.params.schoolId), req.permissions ?? [], schoolBody.parse(req.body), req.ip);
    res.sendStatus(204);
  } catch (error) {
    fail(res, error);
  }
});

router.get('/certificates/:id', requireAuth, authorize(['certificados:consultar']), async (req: Request, res: Response) => {
  try {
    // Un identificador que no es UUID no puede existir: misma respuesta que un certificado ajeno, sin llegar a la base.
    if (!z.string().uuid().safeParse(req.params.id).success) throw new CertificateNotFoundError();
    res.status(200).json({ certificate: await container.useCases.getCertificateUseCase.execute(req.auth?.sub as string, req.params.id as string) });
  } catch (error) {
    fail(res, error);
  }
});

const idOf = (req: Request): string => {
  const id = req.params.id as string;
  if (!z.string().uuid().safeParse(id).success) throw new CertificateNotFoundError();
  return id;
};
const sub = (req: Request): string => req.auth?.sub as string;
const detail = async (req: Request, id: string) => ({ certificate: await container.useCases.getCertificateUseCase.execute(sub(req), id) });

router.post('/certificates', requireAuth, authorize(['certificados:emitir']), async (req: Request, res: Response) => {
  try {
    const issued = await container.useCases.issueCertificateUseCase.execute(sub(req), issueSchema.parse(req.body), req.ip);
    res.status(201).json(await detail(req, issued.id));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/certificates/:id/void', requireAuth, authorize(['certificados:administrar']), async (req: Request, res: Response) => {
  try {
    const id = idOf(req);
    await container.useCases.voidCertificateUseCase.execute(sub(req), id, reasonSchema.parse(req.body ?? {}), req.ip);
    res.status(200).json(await detail(req, id));
  } catch (error) {
    fail(res, error);
  }
});

// `auditAccess` va antes de `authorize`: también quedan en la bitácora los intentos de descarga rechazados.
router.get('/certificates/:id/pdf', requireAuth, auditAccess('Certificate', 'DOWNLOAD', byParam('id')), authorize(['certificados:descargar']), async (req: Request, res: Response) => {
  try {
    const { buffer, fileName } = await container.useCases.downloadCertificatePdfUseCase.execute(sub(req), idOf(req));
    res
      .status(200)
      .set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      .send(buffer);
  } catch (error) {
    fail(res, error);
  }
});

export default router;
