-- Certificado de tutoría original: se emite en un solo paso (issue #365). No borra certificados ni resoluciones anteriores.

ALTER TABLE "users" ADD COLUMN "academic_degree" TEXT;

ALTER TABLE "certificates" DROP CONSTRAINT "certificates_status_check";
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_status_check" CHECK ("status" IN
  ('EMITIDO','INICIADO','EN_REVISION','OBSERVADO','RECHAZADO','APROBADO','GENERADO_SIN_FIRMA','PENDIENTE_DE_FIRMA','FIRMADO_INCORPORADO','ENTREGADO','ANULADO'));
ALTER TABLE "certificates" ALTER COLUMN "status" SET DEFAULT 'EMITIDO';
ALTER TABLE "certificates" ALTER COLUMN "is_demo" SET DEFAULT false;

-- Los trámites de demostración anteriores se conservan, pero no impiden emitir el certificado original.
DROP INDEX "certificates_one_active_per_tutor_key";
CREATE UNIQUE INDEX "certificates_one_active_per_tutor_key" ON "certificates"("period_id", "school_id", "tutor_id")
  WHERE "status" NOT IN ('ANULADO','RECHAZADO') AND "is_demo" = false;

-- Ya no hay inicio de trámite ni aprobación.
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('certificados:registrar','certificados:aprobar'));
DELETE FROM "permissions" WHERE "code" IN ('certificados:registrar','certificados:aprobar');
