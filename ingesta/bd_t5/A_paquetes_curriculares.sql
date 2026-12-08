-- ═══════════════════════════════════════════════════════════════════════════
-- T5 · PROPUESTA A — BORRADOR NO APLICADO
--
-- Paquetes curriculares v2.2: registro de importación + vínculo del contenido
-- importado. Sólo requisitos CONFIRMADOS (ver ingesta/ESQUEMA_BD_T5.md, §4).
--
-- ¡NO ESTÁ EN prisma/migrations A PROPÓSITO! `vercel-build` (Vercel y Render)
-- ejecuta `prisma migrate deploy`: cualquier carpeta en prisma/migrations se
-- aplicaría sola en el siguiente despliegue. Para adoptarla (T6, con
-- aprobación):
--   1. aplicar ingesta/bd_t5/A_schema_prisma.diff a prisma/schema.prisma;
--   2. copiar este archivo a prisma/migrations/<fecha>_t5_paquetes_curriculares/migration.sql;
--   3. probarla en una base local desechable y en staging antes de producción.
--
-- Las secciones 1–6 las generó `prisma migrate diff` (sin conexión) a partir
-- del diff del esquema; la sección 7 es SQL manual (lo que Prisma no expresa),
-- igual que `ejercicios_maestro_unico` en 20261117120000_pmv3_hito1_bancos_docentes.
--
-- Aditiva: no borra, no renombra y no reescribe ninguna fila ni columna. Toda
-- columna nueva en tablas existentes es NULL y sin DEFAULT; las FK nuevas son
-- sobre columnas nuevas (todas NULL), así que los datos actuales las cumplen.
-- ═══════════════════════════════════════════════════════════════════════════

-- CreateEnum
CREATE TYPE "EstadoPaquete" AS ENUM ('IMPORTADO', 'RECHAZADO', 'FALLIDO');

-- AlterTable
ALTER TABLE "nodos_conocimiento" ADD COLUMN     "paqueteId" TEXT;

-- AlterTable
ALTER TABLE "ejercicios" ADD COLUMN     "capacidadCneb" TEXT,
ADD COLUMN     "paqueteId" TEXT;

-- AlterTable
ALTER TABLE "procedimientos" ADD COLUMN     "capacidadCneb" TEXT,
ADD COLUMN     "paqueteId" TEXT;

-- CreateTable
CREATE TABLE "paquetes_curriculares" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "estado" "EstadoPaquete" NOT NULL,
    "codigoPaquete" TEXT,
    "versionContrato" TEXT,
    "marcoCurricular" TEXT,
    "etapa" "EtapaEducativa",
    "grado" INTEGER,
    "ciclo" TEXT,
    "rama" TEXT,
    "competencia" TEXT,
    "competenciaId" TEXT,
    "capacidades" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "desempeno" TEXT,
    "resumen" JSONB NOT NULL DEFAULT '{}',
    "informe" JSONB NOT NULL DEFAULT '{}',
    "importadoPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paquetes_curriculares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "paquetes_curriculares_codigoPaquete_idx" ON "paquetes_curriculares"("codigoPaquete");

-- CreateIndex
CREATE INDEX "paquetes_curriculares_estado_creadoEn_idx" ON "paquetes_curriculares"("estado", "creadoEn");

-- CreateIndex
CREATE INDEX "nodos_conocimiento_paqueteId_idx" ON "nodos_conocimiento"("paqueteId");

-- CreateIndex
CREATE INDEX "ejercicios_paqueteId_idx" ON "ejercicios"("paqueteId");

-- CreateIndex
CREATE INDEX "procedimientos_paqueteId_idx" ON "procedimientos"("paqueteId");

-- AddForeignKey
ALTER TABLE "nodos_conocimiento" ADD CONSTRAINT "nodos_conocimiento_paqueteId_fkey" FOREIGN KEY ("paqueteId") REFERENCES "paquetes_curriculares"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ejercicios" ADD CONSTRAINT "ejercicios_paqueteId_fkey" FOREIGN KEY ("paqueteId") REFERENCES "paquetes_curriculares"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedimientos" ADD CONSTRAINT "procedimientos_paqueteId_fkey" FOREIGN KEY ("paqueteId") REFERENCES "paquetes_curriculares"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paquetes_curriculares" ADD CONSTRAINT "paquetes_curriculares_importadoPorId_fkey" FOREIGN KEY ("importadoPorId") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ── 7. Restricciones que Prisma no expresa (SQL manual) ────────────────────

-- Anexo 3: «calcular el hash SHA-256 del archivo JSON antes de importar para
-- bloquear cargas duplicadas exactas». PARCIAL: un intento RECHAZADO o FALLIDO
-- no debe impedir reintentar el mismo archivo.
CREATE UNIQUE INDEX "paquetes_curriculares_sha256_importado"
  ON "paquetes_curriculares"("sha256")
  WHERE "estado" = 'IMPORTADO';

-- El hash siempre es SHA-256 hexadecimal en minúsculas (64 caracteres).
ALTER TABLE "paquetes_curriculares"
  ADD CONSTRAINT "paquetes_curriculares_sha256_formato"
  CHECK ("sha256" ~ '^[0-9a-f]{64}$');

-- Un paquete IMPORTADO trae siempre su identificación (campos requeridos del
-- contrato v2.2); un RECHAZADO puede no tenerla (p. ej. JSON ilegible).
ALTER TABLE "paquetes_curriculares"
  ADD CONSTRAINT "paquetes_curriculares_importado_completo"
  CHECK (
    "estado" <> 'IMPORTADO' OR (
      "codigoPaquete"   IS NOT NULL AND
      "versionContrato" IS NOT NULL AND
      "marcoCurricular" IS NOT NULL AND
      "etapa"           IS NOT NULL AND
      "grado"           IS NOT NULL AND
      "rama"            IS NOT NULL AND
      "competencia"     IS NOT NULL AND
      "desempeno"       IS NOT NULL AND
      cardinality("capacidades") >= 1
    )
  );

-- Grado dentro de la etapa: 1–10 (como `PerfilEstudiante.curso`).
ALTER TABLE "paquetes_curriculares"
  ADD CONSTRAINT "paquetes_curriculares_grado_rango"
  CHECK ("grado" IS NULL OR "grado" BETWEEN 1 AND 10);
