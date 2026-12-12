# T8.1 — Revisión curricular: lo que hay y el flujo hacia la publicación

> Estado: la pantalla de revisión **existe** (`/admin/revision`) y **no
> publica**. No se ha aplicado ninguna migración, la bandera de la ingesta
> curricular sigue apagada y ninguna decisión pendiente del cliente se da por
> tomada.

## 1. Qué hay hoy (implementado)

**Pantalla `/admin/revision`** (sólo SUPERADMIN: middleware + comprobación en
la página; la ruta de datos usa `exigirSuperadmin`).

- Selector de capítulo y resumen: tema, código, etapa y grado, ciclo CNEB
  (lo da el validador), competencia, capacidades, publicación/versión,
  recuentos, pistas ≠ 3 y estado de validación.
- Tres pestañas:
  - **Metadatos CNEB**: cada campo con su ruta del contrato; lo que falta
    se marca «falta», sin rellenar. Sólo lectura.
  - **Métodos / Procedimientos**: explicación y locución del avatar,
    fórmulas y ejemplos con vista previa KaTeX, pasos, «Ahora tú».
  - **Ejercicios**: enunciado LaTeX y vista previa, respuesta o fórmula y
    variables de plantilla, pistas (con la regla de Virrey: exactamente 3,
    señalada y nunca corregida sola), locución, dificultad y capacidad.
- Insignias por elemento: KaTeX en el navegador (real, local), LaTeX/voz
  (T2), respuesta SymPy (T1), combinaciones de plantilla (T1), contrato
  (T3). Sin validación vigente dicen «sin validar», nunca «correcto».

**Fuentes de datos** (`lib/revision/fuentes.ts`):

| Fuente | Contenido | Editar | Validar |
|---|---|---|---|
| Base de datos | Temas `cneb:` del catálogo base y sólo sus filas MAESTRO sin colegio con marca del importador. Nunca banco privado ni catálogo de colegio. | No | No: se muestra la evidencia guardada al importar |
| Paquete subido | Un archivo JSON (≤ 2 MiB) que el SUPERADMIN elige en su equipo. Vive sólo en la memoria de la página: ni base, ni disco, ni `localStorage`/`sessionStorage`. «Descartar paquete» lo borra. | No | Sí, validador real con el catálogo **del servidor** |
| Demostración | Dos paquetes **sintéticos** (`lib/revision/demostracion.ts`), uno con errores a propósito. Rotulados en pantalla. Activos fuera de producción, o con `REVISION_CURRICULAR_DEMO=1`. Nunca se guardan en la base. | Sí, borrador **local** del navegador | Sí, validador real |

Hoy la base no tiene capítulos importados (el importador no está conectado
a un almacén: `ALMACEN = null`), así que la demostración es lo único que se
puede revisar con contenido.

**Validación** (`POST /api/admin/revision/validar`): el puente existente
(T4) → Python T1–T3, con el catálogo **sintético** fijado en el servidor
(`ingesta/demo-catalogo-sintetico.json`). La petición sólo aporta el id del
capítulo de demostración y el paquete (≤ 2 MiB); no elige catálogo,
intérprete, modo ni archivo. Sin Python, la respuesta es `fallo_ejecucion` y
la pantalla dice «validador no disponible». La validación queda ligada al
contenido exacto: si el borrador cambia, el resultado se marca
«desactualizado».

**Paquete subido** (`POST /api/admin/revision/validar-paquete`, sólo
SUPERADMIN): el cuerpo es el archivo tal cual. Se rechaza vacío, JSON roto,
raíz que no sea objeto, > 2 MiB o tipo distinto de JSON (también en el
navegador, antes de enviarlo). Se valida con `validarPaqueteCurricular`, es
decir, con el catálogo de `INGESTA_CATALOGO_CNEB`; **nunca** con el
sintético. Sin catálogo (o con uno inválido) la pantalla dice «catálogo CNEB
no disponible» y el paquete queda sin validar; sin Python, «validador no
disponible». La respuesta añade la identidad que le daría la importación
(T6.1): la del catálogo si trae `capitulos[]`, o una clave derivada `der.…`
rotulada «derivada, no oficial». No se inventan ids del MINEDU.
`verificado_sympy` del paquete no cuenta como validación. Cambiar de paquete
deja el resultado anterior sin efecto. No se guarda, no se importa, no se
publica y el contenido no se registra.

**Pestaña «Correcciones»** (`lib/revision/correcciones.ts`, pura). Convierte el
informe en una lista accionable:

- Cada hallazgo con su ubicación legible («Ejercicio 2 · pizarra
  (formula_katex)»), una explicación en lenguaje llano, el esperado/encontrado
  que da el validador, la decisión pendiente Dn con su pregunta y un botón
  «Ver» que abre el elemento.
- Tres grupos: **corregir** (errores), **revisar** (avisos sin decisión) y
  **pendiente de decisión** (avisos con `PENDING_CLIENT_DECISION`). Un error
  es siempre «corregir».
- El aviso agregado `voz_ejercicio_ausente` lista los ejercicios afectados,
  con el mismo criterio que el validador.
- **Estado del paquete**: validado ≠ importable (política de lote vigente,
  sólo informa) ≠ importado ≠ publicado (siempre «no» aquí), más la huella
  SHA-256 del archivo validado (reproducibilidad).
- **Descargar lista de correcciones (.md)**: informe con huella, resultado y
  grupos. No copia el paquete. Se genera en el navegador y no se guarda en
  ningún sitio.
- **Simular reglas estrictas** (sólo paquete subido):
  `POST …/validar-paquete?modo=estricta` usa la política `estricta` ya
  definida en el puente, con las decisiones pendientes como obligatorias. Sólo
  se admiten `predeterminada` (por defecto) y `estricta`; otro valor da 400.
  El catálogo, los ajustes y el intérprete siguen sin poder elegirse. La
  simulación se rotula «no es la política vigente» y no altera el resultado
  vigente.

**Edición**: sólo en demostración, y sólo en el navegador (`localStorage`).
Guardar no llama al servidor ni publica. No hay ninguna ruta nueva que
escriba en la base, y no se usa ninguna ruta `/api/docente/*`.

## 2. Ciclo de vida previsto

```
importar (BORRADOR) → editar (borrador) → validar fila → validar capítulo → publicar
                                ▲                                  │
                                └──── cualquier cambio invalida ◄──┘
```

- Guardar nunca publica.
- Publicar = volver a validar el contenido **actual** y, si pasa, publicar
  el capítulo entero en una transacción (todo o nada). No hay publicación
  parcial.
- Lo publicado no se edita en su sitio (F2, `lib/docente/importado.ts`): una
  corrección entra como borrador (S2, `publicarCorreccionPendiente`).
- Cada publicación es una versión; la anterior se conserva y se puede
  restaurar como un borrador nuevo.
- Cada acción se audita en `LogAuditoria` (quién y cuándo).

## 3. Por qué no se publica todavía

1. **Sin esquema de versiones** (borrador `ingesta/bd_t5`, sin adoptar): no
   hay dónde guardar un borrador de servidor, su versión ni su registro de
   validación. Por eso la edición es local y sólo en demostración.
2. **Sin servicio de Python** en producción: no se puede validar fuera de un
   equipo con el intérprete.
3. **Sin catálogo CNEB real** configurado: la demostración usa uno sintético.
4. **Decisiones del cliente pendientes** (§5).

## 4. Qué se reutiliza

| Pieza | Dónde |
|---|---|
| Validador T1–T3 y puente | `ingesta/validar_paquete.py`, `lib/ingesta/puente.ts` |
| Tipos del informe | `lib/ingesta/tipos.ts` |
| Vista previa KaTeX | `components/math.tsx` |
| Protección de lo publicado (F2) | `lib/docente/importado.ts` |
| Corrección en borrador y publicación atómica (S2) | `lib/ingesta/importador.ts` |
| Autorización de administración | `lib/admin/api.ts` (`exigirSuperadmin`) |
| Auditoría | `LogAuditoria` |
| Borrado de temas sin arrastrar contenido ajeno (R7) | `lib/docente/borrado-tema.ts` |

## 5. Pendiente: migración y decisiones

**Migración (aprobación del esquema y base de staging):** versiones de
capítulo, borrador de servidor, registro de validación ligado a la huella
del contenido.

**Virrey:**

- aprobar guardar → validar → publicar por capítulo;
- capítulo completo o también ejercicios sueltos;
- ¿un segundo aprobador?
- si pistas ≠ 3 deben rechazar la importación o sólo bloquear la
  publicación;
- copia del docente o del colegio (Copy-on-Write);
- dónde corre Python y con qué presupuesto;
- catálogo CNEB oficial;
- cerrar la vía provisional de despublicar-editar-republicar lo importado.

## 6. Siguiente paso mínimo

Con la migración aprobada en staging:

1. guardar el borrador del capítulo en el servidor (ruta SUPERADMIN propia,
   con `revision` para concurrencia y auditoría);
2. que «Validar capítulo» funcione también sobre los capítulos guardados,
   validando la instantánea del borrador;
3. después, «Publicar» con revalidación y transacción.

Las pestañas, la vista previa y la presentación de la validación se
reutilizan tal cual; lo nuevo es la persistencia y las rutas.

Sin migración, el siguiente paso útil sería poder abrir en la pantalla un
paquete real de un capítulo del cliente desde un archivo **local** (sin
subirlo al repositorio ni a la base) y validarlo con el catálogo real, para
revisarlo con Virrey. Hoy no existe: la pantalla sólo trae los paquetes de
demostración incluidos en el código.

## 7. Pruebas

| Comando | Qué cubre |
|---|---|
| `npm run qa:revision-curricular` | Modelo, rutas de validación (roles, límites, sin opciones de la petición), paquete subido (archivo, identidad T6.1, validador real con catálogo sintético temporal, catálogo ausente o inválido, sin Python, registros limpios), validador real sobre la demostración y lectura de la base en PGlite (sin escrituras) |
| `npm run qa:revision-curricular-http` | Página y rutas con un servidor local: roles, pestañas, validación real, paquete subido (con `REVISION_HTTP_CATALOGO=ausente|configurado` exige el estado del catálogo del servidor) |
| `npm run qa:s1-autorizacion` | F2 y R7 |
