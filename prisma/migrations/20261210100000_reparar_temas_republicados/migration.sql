-- RONDA 7 (10/12/2026): temas que la semilla antigua volvió a publicar.
--
-- Hasta la ronda 7, cada despliegue corría la semilla completa, que ponía en
-- PUBLICADO los temas base aunque el administrador los hubiera ARCHIVADO. Sólo
-- tocaba el estado: dejaba la fecha de archivado (`archivadoEn`), que restaurar
-- un tema siempre borra. Un tema PUBLICADO con `archivadoEn` es, por tanto, un
-- tema archivado que la semilla republicó: vuelve a ARCHIVADO, con sus reglas,
-- igual que lo dejó el administrador (restaurarlo luego funciona como siempre).

WITH republicados AS (
  UPDATE "nodos_conocimiento"
  SET "estado" = 'ARCHIVADO'
  WHERE "estado" = 'PUBLICADO' AND "archivadoEn" IS NOT NULL
  RETURNING "id"
)
UPDATE "reglas_matematicas"
SET "estado" = 'ARCHIVADO'
WHERE "nodoId" IN (SELECT "id" FROM republicados);
