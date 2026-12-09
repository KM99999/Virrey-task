# T8.0 — Inventario de arquitectura para la interfaz de revisión curricular

> **Etapa de descubrimiento.** No cambia código, esquema, migraciones,
> semilla ni configuración. No implementa `/admin/revision`.
>
> Marcas:
>
> - **[V]** verificado leyendo el código (archivo:línea);
> - **[E]** verificado ejecutando (PGlite);
> - **[I]** inferido del código, sin ejecutar;
> - **[P]** propuesta;
> - **[C]** requiere decisión del cliente;
> - **[B]** bloqueo de infraestructura.
>
> Las rutas son relativas a `docenteia/`. Las líneas corresponden a `f151c1f`.

## 0. Estado inicial

| | |
|---|---|
| Rama | `feat/ingesta-curriculo-b2b` |
| HEAD inicial | `f151c1f` (`docs(ingesta): document architecture decisions and T8 readiness`) |
| Árbol | limpio, sin stash; 14 commits por delante de `origin/feat/pmv3-staging`, sin push |

## 1. Resumen para quien implemente

1. **No existe una capa de servicios curriculares de administración.** Las
   páginas `/admin/ejercicios` y `/admin/temas` montan los gestores del
   docente, que llaman a `/api/docente/*`.
   - Esas rutas admiten DOCENTE.
   - Aceptan `estado` desde el cliente.
   - No auditan las ediciones de ejercicios ni de temas.

   La interfaz de revisión necesita rutas propias (§9).
2. **No hay precedencia «copia sobre maestro» en ninguna consulta.**
   - Todas las ayudas de visibilidad devuelven la **unión** de maestro,
     colegio y propio.
   - `metadatos.copiadoDe` se escribe y nunca se lee.

   El Copy-on-Write afecta a una docena de caminos de lectura (§4.3).
3. **Hay fugas y huecos previos a la ingesta** que deben resolverse o
   aceptarse explícitamente antes de construir encima (§9.2). El más grave:
   `GET /api/docente/temas/[id]` devuelve los ejercicios **privados** de otros
   docentes, con su respuesta.
4. **Corrección a la documentación de T7:** una corrección de una unidad **ya
   publicada** entra publicada, no en BORRADOR. El tema hereda su estado:
   `lib/ingesta/importador.ts:513-515`. Es decisión de T6 («sin hueco»), pero
   se salta la revisión. Está anotado en `T7_IMPORTACION_ADMIN.md` §5.
5. **NULL en `motor`:** el índice maestro no protege los ejercicios sin
   motor; el índice del banco docente tiene el mismo hueco con `nodoId` /
   `autorId` NULL (§5).

## 2. Inventario de la interfaz existente

### 2.1 Autorización

| Área | Archivo / función | Comportamiento actual [V] | ¿Reutilizable? | Falta |
|---|---|---|---|---|
| Zonas de página | `lib/rbac.ts:33-62` (`zonaDe`), `middleware.ts:16-24,46` | `/admin` → SUPERADMIN; `/director`, `/gestor`, `/docente`, `/estudiante`. El matcher pasa por `/api/*`, pero `zonaDe` **no** reconoce `/api/...`: las API no tienen protección de middleware | Sí, para las páginas | Cada ruta API debe autorizar por sí misma |
| Puerta SUPERADMIN | `lib/admin/api.ts:28` `exigirSuperadmin` | 401/403; devuelve `{usuarioId, nombre}` | **Sí** | — |
| Puerta docente | `lib/docente/api.ts:56` `exigirDocente` | Sin opciones: DOCENTE, DIRECTOR y SUPERADMIN. `{escritura:true}` → `puedeEditarCurriculo` (`rbac.ts:81-83`): DOCENTE y SUPERADMIN | No para el maestro | — |
| Escritura por institución | `api.ts:168` `puedeEscribirEnInstitucion` | SUPERADMIN todo; `institucionId` null sólo SUPERADMIN; si no, el mismo colegio | Sí (como pieza) | — |
| Escritura de ejercicio | `lib/docente/bancos.ts:126` `puedeEscribirEjercicio` | DOCENTE: sólo el autor; MAESTRO: `puedeEscribirEnInstitucion`, así que un DOCENTE escribe en el catálogo **de su colegio** | No para la revisión | Separar «maestro de plataforma» de «catálogo del colegio» |
| Ámbito al crear | `bancos.ts:138` `ambitoParaCrear` | SUPERADMIN → MAESTRO; resto → DOCENTE | Sí | — |
| Lectura del cuerpo | `api.ts:224-260` `leerCuerpo` | `req.json()` **sin tope de tamaño** | No para la revisión | Lector con tope (como `lib/ingesta/admin-importacion.ts:180-219`) |
| DIRECTOR / GESTOR | `exigirDirector`, `exigirGestor` | No escriben currículo (403 en `escritura`); DIRECTOR **lee** borradores del maestro y del colegio (`app/api/docente/ejercicios/route.ts:49`) | — | — |

### 2.2 Páginas y editores

| Área | Archivo / componente | Comportamiento actual [V] | ¿Reutilizable? | Falta |
|---|---|---|---|---|
| Admin: ejercicios | `app/admin/ejercicios/page.tsx:37,54,108` | Comprueba SUPERADMIN, lee **todos** los ejercicios (take 500, sin filtro) y monta `GestorEjercicios` | Patrón de página: sí | Rutas propias, filtro por unidad importada |
| Admin: temas | `app/admin/temas/page.tsx:42,100` | Todos los temas, con `GestorCurriculo` | Igual | — |
| Admin: borrar ejercicio | `app/api/admin/ejercicios/[id]/route.ts:19-43` | DELETE con `exigirSuperadmin`; rechaza si hay progreso; **sin auditoría ni limpieza de imagen** | No | Auditoría |
| Editor de ejercicios | `components/docente/gestor-ejercicios.tsx` (1224 líneas) | Lista y edición; la vista previa usa `planoALatex` (`:545`, notación plana); hasta 5 pistas (`:763`) | Con cambios | LaTeX crudo, exactamente 3 pistas, sin `estado` libre |
| Editor de procedimientos | `components/docente/gestor-procedimientos.tsx` (694 líneas) | Pasos con vista previa KaTeX (`:432`, `:478`) | Con cambios | Locución y explicación del avatar como campos explícitos |
| Editor de fichas | `components/docente/gestor-fichas.tsx` (905 líneas) | Edición, aprobación y versiones | Patrón | — |
| Editor de temas | `components/docente/formulario-tema.tsx`, `gestor-curriculo.tsx` | Tema, alcance y motor | Con cambios | Metadatos CNEB (necesitan esquema) |
| Campo LaTeX | `components/docente/campo-latex.tsx:26` `CampoLatex` | Una línea, con botones de plantilla | Con cambios | Multilínea |
| Auditoría (vista) | `components/admin/registro-auditoria.tsx`, `app/admin/auditoria/page.tsx`, `GET /api/admin/auditoria` (filtros `entidad`, `entidadId`) | Lista `LogAuditoria` | **Sí** | — |

### 2.3 KaTeX, validación, narración, versiones, publicación

| Área | Archivo / función | Comportamiento actual [V] | ¿Reutilizable? | Falta |
|---|---|---|---|---|
| Render KaTeX | `components/math.tsx:21` `Math`, `:76` `TextoMatematico` | `throwOnError:false`, `strict:false` (`:41-54`): lo inválido se pinta en rojo | Sí, para la vista previa | No sirve de lint |
| Lint KaTeX (servidor) | `lib/docente/verificar-pasos.ts:136-145` `renderiza` | KaTeX con `throwOnError:true`; sólo pasos de procedimientos y fichas | Con cambios (extraer) | Aplicarlo a enunciados, respuestas y pistas |
| Lint LaTeX (Python) | `ingesta/verificador/latex.py:195` `comprobar_estructura`, `:532` `validar_latex`, `:567` `validar_locucion` | Sólo se alcanza vía el puente (paquete completo) | Sí, vía el puente | — |
| Validación al guardar | `lib/docente/validador.ts:117` `validarEjercicio` | Motor TypeScript (`resolverConDetalle`) y fórmula de plantilla; **sin SymPy**; 422 si no vale | Sí | SymPy sólo por paquete (`lib/ingesta/puente.ts:450`) |
| Validación de paquete | `lib/ingesta/puente.ts:450` `crearValidadorCurricular`; `lib/ingesta/servidor.ts` `validarPaqueteCurricular` | T1–T3 + SymPy sobre un paquete v2.2 completo | **Sí: es el único validador** | Reconstruir un paquete desde las filas (§8) |
| Pistas | `lib/docente/curriculo.ts:274` (zod `max(5)`); `ingesta/contrato/validar.py:84` (`ReglaConteo(3,3, ADVERTENCIA)`) | La app admite de 0 a 5; el contrato sólo **advierte** si no son 3 | — | Exigir 3 en la revisión |
| Narración (procedimientos) | `lib/ingesta/mapeo.ts:118-208`; `lib/docente/procedimientos.ts:54` | `explicacion_avatar` / `introduccion_avatar` → `Procedimiento.descripcion`; `locucion_avatar` → `pasos[].explica` (máx. 400) | Sí | Campos explícitos en el editor |
| Narración (ejercicios) | `mapeo.ts:281-282` | `locucionAvatar` y `formulaKatex` en `Ejercicio.metadatos.ingesta` | Lectura sí | Editor; la copia docente **no** copia `metadatos` |
| Versiones de ejercicio | `app/api/docente/ejercicios/[id]/route.ts:177-196` | Guarda el contenido **anterior** en `EjercicioVersion` si cambian enunciado, respuesta, pistas o imagen | Sí | Listar y restaurar |
| Versiones de ficha | `app/api/docente/fichas-metodo/[id]/versiones/route.ts:32,68-110` | GET lista/una; POST restaura **creando una versión nueva**, con bloqueo consultivo | **Patrón a copiar** | — |
| Versiones de procedimiento | — | No existen | — | Tabla o instantánea |
| Versiones de unidad importada | borrador `paquetes_curriculares` + `paquete_curricular_ejercicios.contenido` | Instantánea por versión (no adoptado) | Sí, tras adoptar | — |
| Estados | `EstadoContenido` = BORRADOR, PUBLICADO, ARCHIVADO | PATCH de ejercicio y tema: `estado` libre en el cuerpo. Procedimientos y fichas: publicar exige verificación, aunque lo escrito a mano puede saltarla (`confirmarSinVerificar`, `confirmarPendientes`) | No | Máquina de estados, publicación por unidad |
| Publicación en grupo | — | No existe. Archivar/restaurar tema (`lib/docente/uso-contenido.ts:162,185`) arrastra subtemas, reglas, procedimientos y fichas, **no ejercicios** | — | Publicación atómica por unidad |
| Auditoría | Escrita en: matrículas, usuarios, gestor, archivo, IA, `PROCEDIMIENTO_PUBLICADO`, `FICHA_METODO_PUBLICADA`, `INGESTA_*` | **Sin** auditoría al crear, editar o borrar ejercicios, temas y materias | Patrón | Auditar cada escritura del maestro |

## 3. Datos curriculares y caminos de lectura

### 3.1 Representación [V]

| Contenido | Dónde | Ámbito |
|---|---|---|
| Maestro de plataforma | `ambito = MAESTRO`, `institucionId = null` | Todos |
| Catálogo de un colegio | `ambito = MAESTRO`, `institucionId = <colegio>` | Ese colegio |
| Banco privado del docente | `ambito = DOCENTE`, `autorId` | Ese docente (y lo que asigna) |
| Temas | `NodoConocimiento` (`clave` única, `padreId`, `institucionId`, `estado`, `motor?`) | **Sin `ambito`** |
| Capítulo importado | Tema `cneb:<capítulo>:<competencia>` + filas con `metadatos.ingesta` (y `paqueteId` tras adoptar el borrador) | Maestro |
| Reglas | `ReglaMatematica` (`nodoId` **y** `tema`/motor) | Al alumno le llegan **por motor**, no por tema |
| Versiones | `EjercicioVersion`, `FichaMetodoVersion`; las asignaciones congelan su copia en `TareaEjercicio` (`lib/docente/evaluacion-servidor.ts:25` `congelarEjercicios`) | — |

**Ayudas de visibilidad:** todas son `OR` de nulo + colegio + propio. Ninguna
ordena ni deduplica [V].

- `lib/docente/bancos.ts:54` `dondeEjerciciosVisibles`.
- `bancos.ts:75` `dondeEjerciciosAsignables`, con el colegio **del aula**.
- `lib/docente/procedimientos-servidor.ts:56` `dondeProcedimientosVisibles` y
  `:76` `dondeProcedimientosDelAlumno`.
- `lib/docente/fichas-servidor.ts:46` `dondeFichasVisibles` y `:61`
  `dondeFichasDelAlumno`.
- `lib/docente/api.ts:180` `clausulaInstitucional`.

### 3.2 Alumnado [V]

| Lectura | Archivo:función | Filtro |
|---|---|---|
| Ejercicio equivalente (tutor) | `lib/tutoria/servidor.ts:168` `elegirEquivalente` | nodo, nivel, motor; PUBLICADO, validado; `dondeEjerciciosAsignables` |
| Pista / repaso con procedimiento | `servidor.ts:97` `elegirPista`, `:132-149` `elegirRepaso` | `dondeProcedimientosDelAlumno` |
| Contexto del tutor | `servidor.ts:400,408` `cargarContexto` | Ejercicio vivo + enunciado/pistas **congelados** de `TareaEjercicio` |
| Diagnóstico | `lib/diagnostico/prueba.ts:76` `armarPrueba`; `app/api/diagnostico/route.ts:198` | `ambito: MAESTRO`, PUBLICADO, validado, con motor, **sin filtro de institución**: entra el catálogo de cualquier colegio |
| Tareas (lección, corrección, entrega, resultado) | `app/estudiante/leccion/page.tsx:142,147`; `app/api/estudiante/tareas/[id]/...` | Copia congelada |
| Temas de la lección | `lib/leccion/disponibles.ts:41` `temasDisponiblesPara` | PUBLICADO, con motor, **sin institución** |
| Reglas de la lección | `app/estudiante/leccion/page.tsx:215` | PUBLICADO, por motor, sin tema ni institución |
| Pizarra | `app/estudiante/pizarra/page.tsx:19`; `lib/pizarra/servidor.ts:60` `procedimientoParaAlumno` | `dondeProcedimientosDelAlumno` |
| Fichas | `app/api/estudiante/fichas-metodo/route.ts:22,33` | `dondeFichasDelAlumno` + versión publicada |

### 3.3 Docentes [V]

| Lectura | Archivo:función | Filtro |
|---|---|---|
| Banco (API y página) | `app/api/docente/ejercicios/route.ts:89`; `app/docente/ejercicios/page.tsx:53` | `dondeEjerciciosVisibles` |
| Resumen de bancos / panel | `lib/docente/resumen-bancos.ts:47,61,66`; `app/docente/page.tsx:108-114` | Visibles; los recuentos de temas del panel, **sin filtro** |
| Detalle de tema | `app/api/docente/temas/[id]/route.ts:34-50` | Se comprueba el tema; los ejercicios anidados **sin filtro de ámbito ni autor** (fuga, §9.2) |
| Árbol de temas | `app/api/docente/temas/route.ts:82` (`clausulaInstitucional`); `app/docente/curriculo/page.tsx:42`, `crear-tema/page.tsx:45`, `asignar-tarea/page.tsx:35` (**sin filtro de institución**) | — |
| Crear tarea | `app/api/docente/tareas/route.ts:102` (a mano), `:135` (automática, al azar) | `dondeEjerciciosAsignables` + PUBLICADO, validado |
| Procedimientos y fichas | `api/docente/procedimientos/*`, `api/docente/fichas-metodo/*`, `app/docente/metodos/page.tsx:39` | `dondeProcedimientosVisibles` / `dondeFichasVisibles` |
| Ejemplos para IA | `api/docente/ejercicios/borradores-ia/route.ts:91` | MAESTRO PUBLICADO **de cualquier colegio** |

### 3.4 Dirección, gestión y administración [V]

- **DIRECTOR / GESTOR:** no leen contenido curricular en sus zonas
  (`app/director`, `app/gestor`, `lib/director`, `lib/gestor`), salvo
  recuentos de tareas y temas con errores (`lib/director/datos.ts:47`).
  DIRECTOR puede usar las lecturas de `/api/docente/*` (`exigirDocente` sin
  `escritura`).
- **Admin:** `app/admin/ejercicios/page.tsx:40,54`,
  `app/admin/temas/page.tsx:42` y `app/admin/page.tsx:32-33`, todas sin
  filtro.

### 3.5 Relaciones y publicación [V]

- El ejercicio se une al tema por `nodoId` (SetNull) y a la habilidad por
  `habilidadId`.
- Los árboles se arman en memoria desde `padreId`:
  - `lib/docente/curriculo.ts:311` `descendientesDe`;
  - `:362` `aplanarArbol`;
  - `lib/docente/uso-contenido.ts:141` `subarbol`.
- **Ninguna consulta de ejercicios mira `nodo.estado`.** Un ejercicio de un
  tema archivado sigue saliendo como equivalente del tutor y en tareas
  automáticas.

## 4. Copy-on-Write

### 4.1 Hechos que condicionan

- [V] Índice `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito
  = 'MAESTRO'`, global entre instituciones.
- [E] Una copia de colegio en MAESTRO con el mismo enunciado → 23505.
- [V] La copia existente (`app/api/docente/ejercicios/[id]/copiar/route.ts`):
  - es DOCENTE → DOCENTE privado, en BORRADOR;
  - conserva `institucionId` del origen e `imagenUrl`;
  - **no** copia `habilidadId` ni `metadatos` (escribe `{copiadoDe}`);
  - comprueba duplicados con `(DOCENTE, autorId, nodoId, enunciado)`;
  - SUPERADMIN recibe 403.
- [V] Nadie lee `copiadoDe`.
- [I] Que no esté indexado se infiere: es JSON.

### 4.2 Comparación [C]

| Criterio | A · Copia del colegio | B · Copia del docente |
|---|---|---|
| Permisos | Escribe un DOCENTE del colegio (¿o un rol responsable?); habría que decidir quién publica dentro del colegio | Sólo el autor (ya es así: `puedeEscribirEjercicio`) |
| Propiedad | `institucionId` | `autorId` (+ `institucionId` heredado) |
| Complejidad de consulta | Alta: en cada lectura del colegio, `maestro − sombreados + copias del colegio` | Media: sólo en lecturas «del docente» (banco, tareas que crea); el alumnado recibe la copia por la tarea congelada |
| Colaboración | Compartida en el colegio; conflictos de edición entre docentes (necesita bloqueo o versión) | Ninguna; compartir sería otra función |
| Tareas del alumnado | Las tareas de cualquier docente del colegio usan la copia; el tutor debería preferirla | Sólo las del autor usan la copia; el tutor (`elegirEquivalente`) ya filtra por el docente de la tarea |
| Versiones | `EjercicioVersion` de la copia + vínculo con la versión maestra de origen | Igual |
| Volver al original | Archivar la copia del colegio (afecta a todos sus docentes) | Archivar la copia propia |
| Aislamiento entre colegios | Por `institucionId`; exige arreglar las lecturas sin filtro (§3.2–3.3) **antes** | Por `autorId`; heredado de lo actual |
| Compatibilidad con la copia actual | Nueva | **Alta:** es la extensión natural de `copiar` |
| Índice existente | Intacto si la copia no es MAESTRO (nuevo ámbito, §4.4) | Intacto (DOCENTE tiene su propio índice) |
| Migración | Nuevo valor de enum (migración propia), columnas de origen e índice parcial | Columnas de origen (`origenMaestroId`, `origenMaestroVersion`) + índice parcial |
| Riesgo de duplicados | Bajo con `(institucionId, origenMaestroId) WHERE vivo` | N copias por colegio (por diseño); bajo por docente con `(autorId, origenMaestroId) WHERE vivo` |

**Recomendación [P][C], pendiente de aprobación de Virrey:**

- **Empezar por B.** Ya existe a medias y no exige reescribir la precedencia
  de lectura del alumnado: la tarea congela la copia. Tampoco depende de
  cerrar antes los huecos de aislamiento.
- **Pasar a A sólo si el cliente lo pide explícitamente.**
- En ambos casos, conservar `ejercicios_maestro_unico` y añadir las columnas
  de origen en lugar de usar `metadatos.copiadoDe`.

### 4.3 Caminos que necesitarían precedencia «copia sobre maestro» [V]

| # | Camino | A | B |
|---|---|---|---|
| 1 | `lib/tutoria/servidor.ts:168` `elegirEquivalente` (ocultar maestros sombreados) | Sí | Sí (si el docente de la tarea tiene copia) |
| 2 | `servidor.ts:97,140` pista y repaso con procedimiento | Sí | Sólo si se copian procedimientos |
| 3 | `app/api/docente/tareas/route.ts:102,135` (a mano y automática: no elegir maestro y copia a la vez) | Sí | Sí |
| 4 | `lib/docente/evaluacion-servidor.ts:25` `congelarEjercicios` (punto natural de resolución) | Sí | Sí |
| 5 | `lib/diagnostico/prueba.ts:76`, `app/api/diagnostico/route.ts:198` | Sí, y añadir el filtro de institución | No (sólo maestro) |
| 6 | Bancos: `api/docente/ejercicios/route.ts:89`, `app/docente/ejercicios/page.tsx:53`, `resumen-bancos.ts:61`, `app/docente/page.tsx:112-113`, `api/docente/temas/[id]/route.ts:34` | Sí | Mostrar «tienes copia» |
| 7 | Alumnado: `dondeProcedimientosDelAlumno`, `dondeFichasDelAlumno` y sus listas | Sí | Sí, si se copian |
| 8 | Docente: `dondeProcedimientosVisibles`, `dondeFichasVisibles` | Sí | Sí, si se copian |
| 9 | `lib/leccion/disponibles.ts:41`, `app/estudiante/leccion/page.tsx:215` (sin filtro de colegio hoy) | Arreglar antes | — |
| 10 | `copiar/route.ts` (columnas de origen, `habilidadId`, `metadatos`) | Sí | Sí |
| 11 | `ejercicios_maestro_unico` | Intacto con nuevo ámbito | Intacto |

`lib/tutoria/acceso.ts` y `lib/docente/fichas-tarea.ts` sólo leen la tarea,
la matrícula y la entrega [I]: previsiblemente, sin trabajo de precedencia.

### 4.4 Esquema propuesto [P][C]

- `Ejercicio.origenMaestroId` (FK RESTRICT) y `origenMaestroVersion Int`.
- **B:** índice parcial `(autorId, origenMaestroId) WHERE ambito = 'DOCENTE'
  AND estado <> 'ARCHIVADO' AND origenMaestroId IS NOT NULL`.
- **A:** valor nuevo de `AmbitoContenido` (p. ej. `COLEGIO`), en una
  migración propia, porque `ALTER TYPE … ADD VALUE` no puede usarse en la
  misma transacción. Índice `(institucionId, origenMaestroId) WHERE ambito =
  'COLEGIO' AND estado <> 'ARCHIVADO'`.
- En ninguno de los dos se toca `ejercicios_maestro_unico`.

## 5. NULL en `motor` y unicidad

### 5.1 Hechos

- [V] Historia del índice:
  - `20260901090000_ejercicios_unicos`: `(tema, nivel, enunciado)`;
  - `20260901120000_hito1_autoria_docente:108`: `(motor, nivel, enunciado)`;
  - `20261117120000_pmv3_hito1_bancos_docentes/migration.sql:36-38`:
    `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE ambito =
    'MAESTRO'`, creado antes de retirar el global (`:44`).
- [V] El mismo archivo, `:40-42`: `ejercicios_banco_docente_unico (autorId,
  nodoId, enunciado) WHERE ambito = 'DOCENTE'`. `nodoId` y `autorId` admiten
  NULL, así que tiene el mismo hueco.
- [V] `Ejercicio.motor` es `Tema?` y `NodoConocimiento.motor` es `Tema?`.
  - En la app, el ejercicio **hereda el motor de su tema**
    (`app/api/docente/ejercicios/route.ts:110-132`).
  - Un SUPERADMIN que crea en un tema sin motor produce MAESTRO con
    `motor = NULL`.
  - La ingesta, con `tiene_motor:false`, guarda `motor = NULL`
    (`lib/ingesta/mapeo.ts`, parámetro `motor`).
- [E] PGlite (PostgreSQL 19): dos MAESTRO con `motor = NULL` y el mismo
  `(nivel, enunciado)` → **ambos se insertan**; con motor → 23505.
- [V] Ninguna otra restricción de BD protege esos casos.

**Otros mecanismos de duplicados [V]:**

| Mecanismo | Dónde | Alcance |
|---|---|---|
| `enunciado_repetido` | `lib/ingesta/mapeo.ts:333-343` | Dentro de **un** paquete, por `(nivel, enunciado)` |
| B6 | `lib/ingesta/reconciliacion.ts` | Reutiliza la misma fila por `(nivel, enunciado)` dentro de **la unidad**: no duplica entre versiones |
| `sha256_importado` (borrador) | `ingesta/bd_t5/A_paquetes_curriculares.sql:144` | El archivo exacto |
| `yaTiene` de la copia | `copiar/route.ts:47` | Banco del docente |
| Deduplicación de borradores IA | `lib/docente/guardar-borradores.ts:32` | Banco destino |
| Semilla | `prisma/seed.ts` (`findFirst` por motor, nivel, enunciado) | Banco de la semilla |
| P2002 → `colision_ejercicio_maestro` | `lib/ingesta/almacen-prisma.ts:182` | Reconoce cualquier índice cuyo nombre contenga `maestro_unico` |

**Colisiones posibles sin protección:**

1. **Entre capítulos o competencias:** dos unidades sin motor con el mismo
   ejercicio → dos filas.
2. **Entre colegios:** el catálogo de un colegio y el maestro, sin motor.
3. **Desde el editor:** un SUPERADMIN creando dos veces el mismo ejercicio en
   un tema sin motor.

**Entre versiones de la misma unidad no hay riesgo:** B6 reutiliza la fila.

### 5.2 Identidad propuesta para el contenido sin motor [P]

- Reproducir exactamente la semántica actual con `motor` tratado como un
  valor más:
  - con motor, la identidad maestra es `(motor, nivel, enunciado)`;
  - sin motor, `(nivel, enunciado)`.
- Así el índice nuevo es el complemento del actual, sin cambiar lo que ya
  se exige a las filas con motor.

**Alternativas descartadas por ahora:**

- `NULLS NOT DISTINCT`: requiere PostgreSQL ≥ 15 (⚪ versión de Supabase) y
  **sustituir** el índice actual o duplicarlo.
- Añadir `nodoId` a la clave: relaja la unicidad, y `nodoId` también es
  nullable.

### 5.3 Propuesta (no aplicada) [P][C]

- Índice **adicional**, sin tocar el actual:

      CREATE UNIQUE INDEX "ejercicios_maestro_unico_sin_motor"
        ON "ejercicios" ("nivel", "enunciado")
        WHERE "ambito" = 'MAESTRO' AND "motor" IS NULL;

- El nombre contiene `maestro_unico`, así que el importador ya lo traduce a
  `colision_ejercicio_maestro` sin cambios.
- Igual que el actual, cuenta las filas ARCHIVADAS y las de colegios. Si la
  decisión 1 (Copy-on-Write) crea un ámbito aparte, las copias quedan fuera.
- Para el banco docente, si se decide: `(autorId, enunciado) WHERE ambito =
  'DOCENTE' AND nodoId IS NULL`.
- Requiere ventana de despliegue: `CREATE UNIQUE INDEX` bloquea escrituras en
  `ejercicios` mientras se crea. La alternativa `CONCURRENTLY` no puede ir
  dentro de la transacción de una migración de Prisma; decidir en T8.1.

### 5.4 Consultas de inventario en staging (sólo lectura, antes de aprobar)

    -- 0. Versión (para NULLS NOT DISTINCT)
    SHOW server_version;

    -- 1. Volumen de maestro sin motor
    SELECT ("institucionId" IS NULL) AS plataforma, estado, count(*)
    FROM ejercicios WHERE ambito = 'MAESTRO' AND motor IS NULL
    GROUP BY 1, 2;

    -- 2. Duplicados exactos que harían fallar el índice propuesto
    SELECT nivel, md5(enunciado) AS huella, count(*), array_agg(id ORDER BY "creadoEn")
    FROM ejercicios WHERE ambito = 'MAESTRO' AND motor IS NULL
    GROUP BY nivel, enunciado HAVING count(*) > 1;

    -- 3. Casi-duplicados (espacios/mayúsculas), sólo informativo
    SELECT nivel, lower(regexp_replace(btrim(enunciado), '\s+', ' ', 'g')) AS norm, count(*)
    FROM ejercicios WHERE ambito = 'MAESTRO' AND motor IS NULL
    GROUP BY 1, 2 HAVING count(*) > 1;

    -- 4. Hueco del banco docente
    SELECT "autorId", md5(enunciado), count(*) FROM ejercicios
    WHERE ambito = 'DOCENTE' AND "nodoId" IS NULL
    GROUP BY 1, 2 HAVING count(*) > 1;

    -- 5. Catálogos de colegio que chocarían con un ámbito nuevo o un cambio de índice
    SELECT count(*) FROM ejercicios WHERE ambito = 'MAESTRO' AND "institucionId" IS NOT NULL;

Las consultas devuelven huellas (`md5`) e ids, no enunciados: el resultado se
puede compartir sin copiar contenido.

### 5.5 Especificación de regresión (no implementada)

En `qa/ingesta-bd-pglite.mjs`, tras aplicar el índice en una base desechable:

1. Dos MAESTRO sin motor iguales → el segundo, 23505. Distinto nivel → se
   admite. DOCENTE → no le afecta.
2. Una fila ARCHIVADA cuenta, igual que en el índice actual.
3. Importar una unidad sin motor cuyo ejercicio ya existe en otra unidad →
   `colision_ejercicio_maestro` y reversión completa.
4. Reimportar la misma unidad (corrección) → REUTILIZADO, sin colisión
   consigo misma.
5. `ejercicios_maestro_unico` sigue existiendo, con la misma definición
   (`pg_indexes`).
6. Deriva de `prisma migrate diff`: el índice nuevo aparece en la lista de
   índices manuales, no como deriva de tablas o columnas.

## 6. Ciclo de vida de imágenes y SVG

### 6.1 Hechos [V]

**Almacén** (`lib/imagenes/almacen.ts`):

- Supabase Storage, en un bucket **público** («imagenes»; se crea público si
  falta, `:46-51`), o la tabla `imagenes_contenido`, sin FK.
- `guardarImagen` (`:70-82`).
- `imagenPropia` / `esImagenPropia` (`lib/imagenes/validar.ts:52-56`) sólo
  comprueban el **formato** de la URL: ni que exista, ni de quién es.

**Validación** (`lib/imagenes/validar.ts`): PNG, JPEG o WebP por bytes
mágicos, 2 MB.

**Servir** (`app/api/imagenes/[id]/route.ts:14-27`): sin autenticación (id
aleatorio), caché inmutable, `nosniff`, CSP `default-src 'none'; sandbox`.

**Subida** (`app/api/docente/imagenes/route.ts`):

- `exigirDocente({escritura:true})`, 60 cada 10 minutos.
- Tope por `Content-Length` (`:25-26`): sin esa cabecera, `formData()`
  bufferiza antes de comprobar [I].
- Las subidas que nunca se guardan no se limpian.

**Referencias:**

- `Ejercicio.imagenUrl`, `EjercicioVersion.imagenUrl`,
  `TareaEjercicio.imagenUrl` (congelada) y `Procedimiento.imagenes[]`;
- los logos son un subsistema aparte (`lib/instituciones/logo.ts`);
- fichas, temas, `metadatos` y `pasos`: **sin** imágenes.

**Limpieza:**

- `borrarSiHuerfanas` (`almacen.ts:100`) tras `enUso` (`:85-93`: ejercicio,
  versión, tarea y procedimiento).
- Llamadas: PATCH y DELETE de ejercicios (`[id]/route.ts:234,285`) y de
  procedimientos (`[id]/route.ts:170,195`).
- Se ejecuta **fuera** de la transacción, sin bloqueo: cuenta y luego borra.

**Restauraciones:**

- la de fichas no toca imágenes;
- `restaurarTema` sólo cambia estados;
- no hay restauración de `EjercicioVersion`.

**SVG** (`lib/ingesta/svg.ts`):

- Lista blanca de elementos y atributos, `< 5120` bytes (`>=` rechaza),
  límites de profundidad y número.
- `mapeo.ts:99-108` → `svg_inseguro` / `svg_no_soportado`.
- El equivalente de Python (`ingesta/contrato/svg.py`) **no es equivalente**:
  - admite exactamente 5120;
  - admite `clipPath`;
  - sin lista blanca de atributos (`style` pasa);
  - admite comentarios.

  TS es más estricto, así que un SVG puede pasar el contrato y fallar en el
  importador.

### 6.2 Riesgos [V/I]

1. **Carrera de limpieza [I]:** una tarea que congela, una copia o un PATCH
   que vuelve a poner la URL entre el recuento y el borrado → referencia
   colgante.
2. **URLs ajenas o borradas aceptadas [V]:** `imagenPropia` sólo mira el
   formato (`ejercicios/route.ts:157`, `[id]/route.ts:53`,
   `procedimientos/route.ts:85`, `procedimientos/[id]/route.ts:69`).
3. **Instantáneas de paquete [V]:** `paquete_curricular_ejercicios.contenido`
   (borrador) no está en `enUso`. Hoy es inocuo (el SVG se rechaza), pero
   bloquea cualquier diseño de gráficos que use este almacén.
4. **Fugas de archivos [V]** (no referencias colgantes):
   - DELETE de admin (`app/api/admin/ejercicios/[id]/route.ts:38`);
   - borrado de tema (`app/api/docente/temas/[id]/route.ts:322-327`);
   - borrado de tareas;
   - subidas abandonadas.
5. **Imágenes de bancos privados accesibles sin sesión [V]** (por id
   aleatorio).

### 6.3 Ciclo de vida propuesto [P]

1. **Subida:**
   - ruta de servidor SUPERADMIN, con tope leído por flujo (no por cabecera);
   - id = sha256 del contenido, lo que hace la subida idempotente;
   - en el almacén **no público** (tabla, o bucket privado + URL firmada [C]).
2. **Validación:**
   - PNG, JPEG o WebP: `validarImagen`;
   - SVG: `comprobarSvg` (TS);
   - alinear antes `contrato/svg.py` con TS.
3. **Asociación:**
   - la fila de contenido referencia el id;
   - la versión (`EjercicioVersion`, la instantánea del paquete, la futura
     versión de procedimiento) guarda la **misma** referencia;
   - una tabla `referencias_imagen(imagenId, entidad, entidadId, version)` o
     una consulta equivalente sustituye a `enUso`.
4. **Visualización:** siempre `<img src="/api/imagenes/{id}">`. Nunca SVG en
   línea en el DOM. La CSP actual se mantiene.
5. **Versión nueva:** no copia bytes; añade referencias.
6. **Historial:** una imagen referenciada por **cualquier** versión,
   instantánea, tarea o copia (de colegio o de docente) **no** se borra.
7. **Restaurar:** la referencia existe porque nunca se borró; se valida al
   restaurar que el id sigue presente.
8. **Limpieza:**
   - trabajo **diferido** (no en la petición), con bloqueo de aviso y
     periodo de gracia (p. ej. 7 días sin referencias);
   - registra lo borrado;
   - nunca borra imágenes de contenido maestro importado.

Las copias de colegio o de docente comparten el id del original: el
recuento de referencias las protege.

## 7. Flujo de edición, validación y publicación

| Requisito | Hoy | Falta |
|---|---|---|
| **A. Edición** | | |
| Sólo SUPERADMIN edita el maestro de plataforma | [V] `puedeEscribirEnInstitucion` (null → sólo SA) | Rutas de revisión con `exigirSuperadmin` |
| Guardar no publica | ✗ `estado` libre en el PATCH | Rutas que no aceptan `estado` |
| Se conserva la versión anterior | Ejercicios [V] (`EjercicioVersion`); procedimientos ✗; temas ✗ | Versiones de procedimiento y metadatos |
| Auditoría en cada guardado | ✗ ejercicios y temas | Auditoría en la ruta, en la misma transacción |
| Vista previa KaTeX | [V] `components/math.tsx` | LaTeX crudo (no `planoALatex`) |
| Respuesta y pistas coherentes con el contrato | Parcial (`validarEjercicio`) | Exactamente 3 pistas; contrato completo (validación de unidad) |
| **B. Validación** | | |
| Puente Python existente, sin segundo validador | [V] `validarPaqueteCurricular` (paquete completo) | Reconstruir el paquete v2.2 desde las filas: inverso de `mapeo.ts`, que hay que escribir y probar ida y vuelta |
| Validación ligada al contenido exacto | ✗ | Huella del contenido de la unidad (sha256 de la serialización canónica) guardada con el informe |
| Editar invalida la validación | ✗ | Comparar huellas al publicar |
| KaTeX + SymPy | Python vía el puente [V]; lint TS parcial | [B] servicio de Python en producción |
| **C. Publicación** | | |
| Sólo SUPERADMIN | Parcial (procedimientos y fichas: DOCENTE en su colegio) | Ruta de revisión |
| Atómica por capítulo | ✗ (por fila) | Transacción + bloqueo de la unidad (patrón `pg_advisory_xact_lock` del almacén) |
| Nada inválido se publica | Parcial | Huella validada = huella actual |
| Historial disponible | Ejercicios (sin restaurar); unidades importadas (borrador) | Lista y restauración |
| No altera copias de colegio o docente | [I] hoy no hay vínculo; las copias son filas aparte | Con el vínculo de origen: avisar, nunca sobrescribir |
| Corrección importada no se publica sola | ✗ (`importador.ts:515`) | [C] decidir si una corrección de una unidad publicada entra en BORRADOR (cambio de T6) |

## 8. Validación de una unidad editada (diseño)

1. Leer las filas de la unidad: tema `cneb:`, procedimientos, ejercicios y
   plantillas, con `metadatos.ingesta`.
2. Serializar el paquete v2.2 de forma **canónica** (orden y campos fijos):
   ésa es la huella.
3. `validarPaqueteCurricular({paquete: bytes})`: el mismo puente, sin segundo
   validador.
4. Guardar el informe + la huella + quién y cuándo.
   - El destino propuesto es una fila de validación por unidad, que requiere
     esquema [C].
   - Alternativa sin esquema nuevo: un `PaqueteCurricular` estado
     `VALIDADO_EDICION`, lo que requiere cambiar el enum del borrador.
5. Publicar exige la huella actual = la validada.

Riesgo: la ida y vuelta filas → paquete debe ser **sin pérdida**. Hoy algunos
campos sólo viven en `metadatos.ingesta` o en `pasos[].explica`. Hay que
probarlo con propiedades (paquete → importar → reconstruir → mismo sha256 de
la forma canónica).

## 9. Inventario de seguridad

### 9.1 Rutas de contenido curricular [V]

| Ruta / método | Puerta → roles | Comprobación de institución | Escribe el maestro | `estado` desde el cliente | Auditoría | Tope de tamaño |
|---|---|---|---|---|---|---|
| `docente/ejercicios` POST | escritura → DOC/SA | Tema legible | SA | **Sí, incluido PUBLICADO** (`:206`) | No | No |
| `docente/ejercicios/[id]` PATCH/DELETE | escritura + `puedeEscribirEjercicio` | Colegio | SA; DOC en el catálogo de su colegio | **Sí** (`:218`); la IA exige validado | No | No |
| `…/copiar` POST | sólo DOCENTE | Origen legible y PUBLICADO | No | BORRADOR fijo | No | — |
| `docente/temas` POST, `[id]` PATCH/DELETE | escritura + institución | Colegio | SA | **Sí** (`temas/route.ts:142`, `[id]:122,138`) | No | No |
| `docente/procedimientos/[id]` PATCH | escritura + `puedeEscribirEjercicio` | Colegio | SA; DOC en su colegio | PUBLICADO con verificación o `confirmarSinVerificar` | Sólo al publicar | No |
| `docente/fichas-metodo/[id]` PATCH | igual | Colegio | igual | `aprobar` + verificación o `confirmarPendientes` | Sólo al publicar | No |
| `docente/archivo` POST | escritura | Colegio | SA; DOC en su colegio | Archiva o restaura el estado previo **sin reverificar** | Sí | No |
| `docente/imagenes` POST | escritura + límite de frecuencia | — | — | — | No | Sólo `Content-Length` |
| `admin/ejercicios/[id]` DELETE | SA | — | Sí | — | **No** | — |
| `admin/ingesta/*` POST | SA + bandera + confirmación | — | Sí (desactivado) | BORRADOR por defecto | Sí | Sí (flujo, 2 MiB) |
| `api/imagenes/[id]` GET | **ninguna** | — | — | — | — | — |

Además:

- [V] Acciones de servidor: sólo `components/cabecera.tsx:62` (cerrar sesión).
- [V] Ningún componente de cliente importa Prisma en ejecución (sólo
  **tipos**).

### 9.2 Riesgos

| # | Severidad | Riesgo | Evidencia |
|---|---|---|---|
| R1 | **Alta** | Fuga de ejercicios **privados**, con su respuesta, a cualquier DOCENTE o DIRECTOR que pueda leer el tema (el maestro lo leen todos) | `app/api/docente/temas/[id]/route.ts:34-50`: `ejercicios` anidados sin filtro de ámbito ni autor; los privados en un tema maestro heredan `institucionId = null` (`app/api/docente/ejercicios/route.ts:185`) [V] |
| R2 | **Alta** (para el modelo de revisión) | Un DOCENTE publica, edita, archiva o borra el **catálogo de su colegio** (MAESTRO + `institucionId`) sin revisión | `bancos.ts:129` → `api.ts:168-171`; PATCH con `estado` libre [V] |
| R3 | Media | Una corrección importada de una unidad publicada **se publica sola** | `lib/ingesta/importador.ts:513-515` [V] |
| R4 | Media | Autopublicación sin validación de ejercicios escritos a mano | `ejercicios/route.ts:206`, `[id]/route.ts:159-161` [V] |
| R5 | Media | Sin auditoría al crear, editar o borrar ejercicios, temas y materias, ni en el DELETE de admin | §2.3 [V] |
| R6 | Media | JSON sin tope de tamaño (`leerCuerpo` → `req.json()`) | `lib/docente/api.ts:230` [V]; ausencia de límite por defecto [I] |
| R7 | Media | Cambiar el motor de un tema revalida y **reescribe** ejercicios privados ajenos; borrar un tema borra ejercicios en bloque sin limpiar imágenes | `temas/[id]/route.ts:225-256,322-327` [V] |
| R8 | Media | Contenido de un colegio visible en otro: diagnóstico (MAESTRO de cualquier colegio), ejemplos IA, temas de la lección y páginas de currículo, creación de temas y asignación sin filtro | `prueba.ts:76`, `borradores-ia/route.ts:91`, `disponibles.ts:41`, `curriculo/page.tsx:42`, `crear-tema/page.tsx:45`, `asignar-tarea/page.tsx:35` [V] |
| R9 | Media | Carrera en la limpieza de imágenes y URLs ajenas o borradas aceptadas | §6.2 [V/I] |
| R10 | Baja | Ejercicios de temas archivados siguen en uso | §3.5 [V] |
| R11 | Baja | Restaurar del archivo no reverifica | `archivo/route.ts:60` [V] |
| R12 | Baja | Imágenes de bancos privados accesibles sin sesión (id aleatorio) | `api/imagenes/[id]/route.ts` [V] |
| R13 | Info | El middleware no cubre `/api/*` | `rbac.ts:58-62` [V] |

**Lo que la interfaz de revisión NO debe reutilizar:**

- las escrituras de `/api/docente/*` (admiten DOCENTE, aceptan `estado` y no
  auditan);
- `GET /api/docente/temas/[id]` (R1);
- `DELETE /api/admin/ejercicios/[id]` (sin auditoría).

## 10. Existe / falta

**Verificado que existe:**

- puerta SUPERADMIN;
- ingesta protegida con auditoría;
- vista previa KaTeX;
- validación TS al guardar;
- puente Python;
- `EjercicioVersion`;
- versiones y restauración de fichas;
- archivo y restauración de temas;
- visor de auditoría;
- bloqueo consultivo (almacén de ingesta y fichas);
- protección de la semilla.

**Falta:**

- rutas de revisión;
- máquina de estados y publicación por unidad;
- huella de validación;
- reconstrucción filas → paquete;
- exigir 3 pistas;
- lint KaTeX de enunciados;
- versiones de procedimientos y metadatos;
- restauración de ejercicios;
- auditoría de ediciones;
- columnas CNEB (borrador);
- vínculo de copia;
- precedencia copia/maestro;
- almacén seguro de SVG y referencias de imagen.

## 11. Decisiones abiertas

| # | Decisión | Tipo |
|---|---|---|
| 1 | Copia del docente o del colegio (§4) | [C] |
| 2 | Índice `motor` NULL tras el inventario en staging (§5) | [C] + staging |
| 3 | ¿Una corrección importada de una unidad publicada entra en BORRADOR? (R3) | [C] |
| 4 | Tratamiento de R1, R2 y R8 antes de T8 (correcciones de seguridad fuera del alcance de la ingesta) | [C] dueño del proyecto |
| 5 | Almacén de imágenes no público para el contenido curricular (§6.3) | [C] |
| 6 | Servicio de Python, catálogo y esquema (T7.1) | [C] + [B] |
