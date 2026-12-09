-- T11 — Licencia del colegio (IC §D «Control de Licencias»).
-- Aditiva: dos columnas NULL, sin valor por defecto. Los colegios existentes
-- quedan con max_alumnos NULL (= sin límite): la migración no bloquea a nadie.
-- fecha_expiracion se guarda pero aún no se aplica (decisión pendiente).

-- AlterTable
ALTER TABLE "instituciones" ADD COLUMN     "fecha_expiracion" DATE,
ADD COLUMN     "max_alumnos" INTEGER;

-- Un tope negativo no significa nada: se rechaza en la base.
ALTER TABLE "instituciones" ADD CONSTRAINT "instituciones_max_alumnos_no_negativo" CHECK ("max_alumnos" IS NULL OR "max_alumnos" >= 0);
