-- CreateEnum
CREATE TYPE "TipoContenidoUsado" AS ENUM ('PROCEDIMIENTO', 'FICHA');

-- AlterEnum
ALTER TYPE "OrigenMatricula" ADD VALUE 'GESTOR';

-- AlterEnum
ALTER TYPE "Rol" ADD VALUE 'GESTOR';

-- AlterTable
ALTER TABLE "ejercicio_versiones" ADD COLUMN     "imagenUrl" TEXT;

-- AlterTable
ALTER TABLE "ejercicios" ADD COLUMN     "imagenUrl" TEXT;

-- AlterTable
ALTER TABLE "fichas_metodo" ADD COLUMN     "archivadoEn" TIMESTAMP(3),
ADD COLUMN     "estadoAntesDeArchivar" "EstadoContenido";

-- AlterTable
ALTER TABLE "nodos_conocimiento" ADD COLUMN     "archivadoEn" TIMESTAMP(3),
ADD COLUMN     "estadoAntesDeArchivar" "EstadoContenido";

-- AlterTable
ALTER TABLE "procedimientos" ADD COLUMN     "archivadoEn" TIMESTAMP(3),
ADD COLUMN     "estadoAntesDeArchivar" "EstadoContenido",
ADD COLUMN     "imagenes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "tarea_ejercicios" ADD COLUMN     "imagenUrl" TEXT;

-- CreateTable
CREATE TABLE "actividad_contenido" (
    "id" TEXT NOT NULL,
    "tipo" "TipoContenidoUsado" NOT NULL,
    "contenidoId" TEXT NOT NULL,
    "estudianteId" TEXT NOT NULL,
    "veces" INTEGER NOT NULL DEFAULT 1,
    "primeraVez" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimaVez" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "actividad_contenido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imagenes_contenido" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "datos" BYTEA NOT NULL,
    "autorId" TEXT,
    "institucionId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "imagenes_contenido_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "actividad_contenido_tipo_contenidoId_idx" ON "actividad_contenido"("tipo", "contenidoId");

-- CreateIndex
CREATE UNIQUE INDEX "actividad_contenido_tipo_contenidoId_estudianteId_key" ON "actividad_contenido"("tipo", "contenidoId", "estudianteId");

-- AddForeignKey
ALTER TABLE "actividad_contenido" ADD CONSTRAINT "actividad_contenido_estudianteId_fkey" FOREIGN KEY ("estudianteId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

