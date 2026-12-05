-- Colegios: ubicación (Ubigeo del INEI), dirección exacta y logo institucional.
-- MIGRACIÓN ADITIVA: columnas opcionales en "instituciones" y una tabla nueva.
-- MARCHA ATRÁS:
--   DROP TABLE "logos_institucion";
--   ALTER TABLE "instituciones" DROP COLUMN "ubigeo", DROP COLUMN "departamento", DROP COLUMN "provincia",
--     DROP COLUMN "distrito", DROP COLUMN "direccion", DROP COLUMN "logoUrl", DROP COLUMN "logoPdfUrl";

-- AlterTable
ALTER TABLE "instituciones" ADD COLUMN     "departamento" TEXT,
ADD COLUMN     "direccion" TEXT,
ADD COLUMN     "distrito" TEXT,
ADD COLUMN     "logoPdfUrl" TEXT,
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "provincia" TEXT,
ADD COLUMN     "ubigeo" TEXT;

-- CreateTable
CREATE TABLE "logos_institucion" (
    "institucionId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "datos" BYTEA NOT NULL,
    "datosPdf" BYTEA,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "logos_institucion_pkey" PRIMARY KEY ("institucionId")
);

-- AddForeignKey
ALTER TABLE "logos_institucion" ADD CONSTRAINT "logos_institucion_institucionId_fkey" FOREIGN KEY ("institucionId") REFERENCES "instituciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
