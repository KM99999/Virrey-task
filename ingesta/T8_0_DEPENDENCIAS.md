# T8.0 — Dependencias y secuencia de T8.1–T8.8

> Complementa `T8_0_ARQUITECTURA_INVENTARIO.md` (evidencia) y
> `T8_PLAN_TECNICO.md` (T7.1). Ninguna etapa está aprobada.
>
> Marcas:
>
> - **[C]** bloqueada por una decisión del cliente;
> - **[B]** bloqueada por infraestructura;
> - **[D]** decisión del dueño del proyecto.
>
> Complejidad: B, M o A (baja, media, alta), sin fechas.

## 1. Grafo

```
                      T8.1 Modelo de datos y diseño de migración [C: decisiones 1,3,6]
                        │   (diseño + PGlite; adopción en staging [B])
                        ▼
  S (seguridad previa) ─▶ T8.2 Autorización y servicios de consulta (sólo lectura)
  [D: R1, R2, R8]        │
                        ▼
                      T8.3 Persistencia de borradores y versiones
                        │   + reconstrucción filas→paquete y huella (puro)
            ┌───────────┼───────────────┐
            ▼           ▼               ▼
         T8.4        T8.5            T8.6
       Metadatos   Métodos y      Ejercicios
       [C esquema] procedimientos (KaTeX, 3 pistas)
            └───────────┼───────────────┘
                        ▼
                      T8.7 Validación de unidad y publicación [B: Python] [C: decisiones 3/R3, 6]
                        ▼
                      T8.8 Integración, regresión, seguridad y staging [B]

  Fuera de T8 (por decisión): Copy-on-Write (decisión 1), SVG (decisión 5),
  índice de motor NULL (inventario en staging).
```

**Cambios respecto a la secuencia sugerida, con su motivo:**

1. **La reconstrucción filas → paquete y la huella van en T8.3, no en T8.7.**
   Es la pieza de más riesgo: la ida y vuelta debe ser sin pérdida
   (inventario §8). Es código puro, que se prueba sin el servicio de Python.
2. **Una pista de seguridad previa (S), fuera de la ingesta.** R1 (fuga de
   ejercicios privados), R2 (el docente publica el catálogo del colegio) y
   R8 (lecturas entre colegios) existen hoy. T8.2 no debe construir encima sin
   que el dueño del proyecto decida corregirlas o aceptarlas.
3. **Copy-on-Write y SVG quedan fuera de T8.1–T8.8.** Dependen de las
   decisiones 1 y 5 y de una docena de caminos de lectura (inventario §4.3).
   Mezclarlos con la revisión del maestro bloquearía toda la serie.

## 2. Etapas

### S — Seguridad previa (fuera de la ingesta) · M · [D]

- **Objetivo:**
  - filtrar por ámbito y autor los ejercicios anidados de
    `GET /api/docente/temas/[id]` (R1);
  - decidir si el catálogo de un colegio puede publicarlo un DOCENTE (R2);
  - filtrar por institución en `lib/diagnostico/prueba.ts`,
    `lib/leccion/disponibles.ts` y las páginas `curriculo`, `crear-tema` y
    `asignar-tarea` (R8).
- **Archivos:** los citados en el inventario §9.2.
- **BD:** ninguna.
- **Pruebas:** un DOCENTE de A no ve los privados de B ni sus respuestas; el
  diagnóstico de un alumno de A no incluye el catálogo de B.
- **Go:** aprobación del dueño del proyecto (es un cambio de comportamiento
  fuera del alcance de la ingesta).

### T8.1 — Modelo de datos y diseño de migración · M · [C][B]

- **Objetivo:** un **diseño** de migración aprobado (sin aplicarla en ninguna
  base real), que cubra:
  - la adopción del borrador A (`ingesta/bd_t5`);
  - el registro de validación por unidad (huella + informe);
  - las versiones de procedimiento;
  - las versiones de los metadatos CNEB;
  - (opcional, con decisión 2 de T8.0) el índice `ejercicios_maestro_unico_sin_motor`.
- **Requisitos previos:**
  - decisión 3 (esquema y staging);
  - inventario de duplicados en staging (inventario §5.4);
  - versión de PostgreSQL de Supabase.
- **Archivos:**
  - `ingesta/bd_t5/*` (borrador B: diff + SQL);
  - `qa/ingesta-bd-pglite.mjs`, `qa/ingesta-tipos-prisma.mjs`.
  - **No** `prisma/schema.prisma` ni `prisma/migrations/` hasta la aprobación.
- **BD:** todo aditivo; `ejercicios_maestro_unico` intacto.
- **Pruebas:**
  - PGlite: aplicar sobre las migraciones actuales;
  - restricciones (23505/23514);
  - RLS con roles emulados;
  - deriva con `prisma migrate diff`;
  - la semilla real sigue sin tocar lo importado (§S actual);
  - la especificación de regresión del inventario §5.5.
- **Aceptación:**
  - el borrador aplica limpio;
  - cero deriva estructural;
  - todas las pruebas de PGlite en verde;
  - lista de aprobación firmada.
- **Go/no-go:** NO-GO para mover nada a `prisma/migrations/` sin la decisión
  3 y una base de staging identificada.

### T8.2 — Autorización y servicios de consulta (sólo lectura) · M

- **Objetivo:**
  - `lib/revision/servidor.ts` (`server-only`), con lecturas por unidad:
    tema `cneb:`, procedimientos, ejercicios, versiones, informe;
  - `lib/revision/peticion.ts`: lector de cuerpo con tope por flujo,
    reutilizando el patrón de `lib/ingesta/admin-importacion.ts`;
  - `lib/revision/auditoria.ts`: helper de `LogAuditoria` dentro de la
    transacción;
  - rutas GET `/api/admin/revision/*` y la página de lista
    `app/admin/revision/page.tsx`, sólo lectura.
- **Requisitos previos:** S decidida; T8.1 adoptado en staging, o un modo
  sólo lectura sobre lo que hay (temas `cneb:` + `metadatos.ingesta`).
- **Archivos:**
  - `lib/revision/*` (nuevo);
  - `app/api/admin/revision/**` (nuevo);
  - `app/admin/revision/page.tsx` (nuevo).
- **BD:** lectura; sin esquema nuevo si se lee por `metadatos.ingesta`.
- **Pruebas** (patrón de `qa/ingesta-admin.mjs`):
  - sin sesión → 401;
  - 4 roles → 403;
  - comprobación estática de `exigirSuperadmin` en cada `route.ts`;
  - sin `estado` ni ids de propiedad en la entrada;
  - sin datos de otros colegios.
- **Aceptación:** ninguna ruta de revisión reutiliza `/api/docente/*`; la
  bandera de la ingesta sigue apagada.
- **Go:** tras S.

### T8.3 — Persistencia de borradores y versiones · A

- **Objetivo:**
  - guardar sin publicar: PATCH de revisión **sin** `estado`;
  - `EjercicioVersion` en la misma transacción;
  - versión de procedimiento (tabla de T8.1);
  - auditoría `REVISION_GUARDADA`;
  - **reconstrucción filas → paquete v2.2 canónico y su huella**, como
    función pura.
- **Requisitos previos:** T8.1 adoptado (versiones de procedimiento, columnas
  CNEB); T8.2.
- **Archivos:**
  - `lib/revision/guardar.ts`;
  - `lib/revision/reconstruir.ts` (inverso de `lib/ingesta/mapeo.ts`);
  - `app/api/admin/revision/**` (PATCH).
- **BD:** las tablas de T8.1.
- **Pruebas:**
  - ida y vuelta paquete → importar → reconstruir → **misma huella**
    (memoria + PGlite);
  - guardar crea la versión anterior y la auditoría, y no cambia `estado`;
  - un fallo a mitad revierte;
  - DOCENTE → 403.
- **Aceptación:** ida y vuelta sin pérdida sobre los paquetes sintéticos y el
  ejemplo real del cliente (sólo lectura, por variable de entorno, como M2).
- **Go:** T8.1 en staging.

### T8.4 — Editor de metadatos CNEB · M · [C esquema]

- **Objetivo:** pestaña 1 (competencia, capacidades, desempeño, grado, rama,
  tema), validada contra el catálogo **en el servidor**.
- **Requisitos previos:**
  - T8.3;
  - `capacidadCneb` y `paquetes_curriculares` adoptados;
  - catálogo instalado (decisión 4 de T7.1) [B].
- **Archivos:** `components/admin/revision/pestana-metadatos.tsx`, ruta
  PATCH de metadatos.
- **Pruebas:** un valor fuera del catálogo → 422; el cambio crea versión y
  auditoría.
- **Aceptación:** no se puede guardar una competencia que no exista en el
  catálogo instalado.

### T8.5 — Métodos y procedimientos · M

- **Objetivo:** pestaña 2: explicación y locución del avatar como campos
  explícitos (hoy en `Procedimiento.descripcion` y `pasos[].explica`), con
  vista previa KaTeX y lint (`renderiza`, extraído de
  `lib/docente/verificar-pasos.ts:136`).
- **Requisitos previos:** T8.3.
- **Archivos:** `components/admin/revision/pestana-metodos.tsx`, extraer
  piezas de `components/docente/gestor-procedimientos.tsx`.
- **Pruebas:** KaTeX inválido → 422; la locución respeta el límite (400); la
  versión y la auditoría se crean.

### T8.6 — Ejercicios: KaTeX y exactamente 3 pistas · M

- **Objetivo:** pestaña 3:
  - enunciado LaTeX multilínea con vista previa (`components/math.tsx`, no
    `planoALatex`);
  - respuesta;
  - **exactamente 3** pistas (zod en la ruta de revisión; la app docente
    sigue con 0–5);
  - `validarEjercicio` al guardar;
  - historial con restauración (patrón de
    `app/api/docente/fichas-metodo/[id]/versiones`).
- **Requisitos previos:** T8.3.
- **Pruebas:**
  - 2 o 4 pistas → 422;
  - LaTeX que KaTeX no compila → 422;
  - restaurar crea una versión nueva y ninguna se borra;
  - la imagen de una versión antigua no se borra (`enUso` ya cuenta
    `EjercicioVersion`).
- **Aceptación:** la app docente no cambia (regresión de
  `qa/pmv3-hito1*.mjs`).

### T8.7 — Validación de unidad y publicación · A · [B][C]

- **Objetivo:**
  - **validar:** reconstruir (T8.3) → `validarPaqueteCurricular` → guardar el
    informe con la huella;
  - **publicar:** una transacción con `pg_advisory_xact_lock` de la unidad,
    que exige huella actual = huella validada y `ok`; todas las filas de la
    unidad pasan a PUBLICADO o ninguna; versión publicada; auditoría.
- **Requisitos previos:**
  - servicio de Python accesible (decisión 2 de T7.1) [B];
  - decisión 6 (flujo);
  - decisión sobre R3 (¿una corrección importada entra en BORRADOR?) [C].
- **Archivos:** `lib/revision/validar.ts`, `lib/revision/publicar.ts`, rutas
  POST.
- **BD:** registro de validación (T8.1).
- **Pruebas:**
  - editar después de validar → publicar 409;
  - un fallo inyectado a mitad → nada publicado (PGlite);
  - dos publicaciones simultáneas → una;
  - las copias de docente o colegio **no** cambian;
  - la semilla no toca lo publicado.
- **Go:** sólo con el servicio de validación en staging.

### T8.8 — Integración, regresión y seguridad · M · [B]

- **Objetivo:** el plan de staging de `T8_PLAN_TECNICO.md` §D (9 pasos)
  sobre el flujo completo; la suite entera; una revisión de seguridad de las
  rutas nuevas.
- **Pruebas:**
  - typecheck;
  - pytest;
  - todas las `qa:ingesta-*`;
  - `hito1`, `matematicas`, `pmv3-tutor-motor`, `pmv3-pizarra-sincronia`,
    `rigor`;
  - PGlite;
  - el script de staging con confirmación explícita.
- **Go/no-go para producción:**
  - todo verde en staging;
  - copia de seguridad verificada;
  - aprobación explícita del cliente;
  - la bandera se activa por entorno, a mano.

## 3. Tabla de bloqueos

| Etapa | Cliente | Infraestructura | Dueño |
|---|---|---|---|
| S | — | — | Sí |
| T8.1 | 3 (esquema), 2-T8.0 (índice) | Staging, versión de PG | — |
| T8.2 | — | — | Tras S |
| T8.3 | — | T8.1 en staging | — |
| T8.4 | Catálogo (4) | Catálogo instalado | — |
| T8.5 | — | — | — |
| T8.6 | — | — | — |
| T8.7 | 6 (flujo), R3 | Servicio de Python | — |
| T8.8 | Aprobación final | Staging | — |
| Copy-on-Write | 1 | — | — |
| SVG | 5 | Almacén no público | — |

**Hoy:**

- **GO** para T8.1 en modo diseño (sin `prisma/migrations/`);
- **GO** para S, si el dueño la aprueba;
- **NO-GO** para T8.3 y siguientes hasta tener el esquema adoptado en
  staging.
