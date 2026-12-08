# T3 — Decisiones pendientes del cliente (contrato JSON v2.2)

Preguntas que **sólo el cliente** puede responder. Mientras no lleguen, el
validador aplica el comportamiento indicado en «Hoy», siempre configurable y
marcado en el informe como `PENDING_CLIENT_DECISION:Dn`. Las recomendaciones
son propuestas técnicas, no respuestas en nombre del cliente.

Evidencia: **A2** = Anexo 2 «Contrato JSON v2.2 de Referencia (Estructura
Mínima por Capítulo)», idéntico al paquete de ejemplo; **IC** = «Ingesta
Curricular JSON»; **A3** = Anexo 3; **CAT** = catálogo CNEB.

## D1 — ¿Son obligatorios `formula_katex` y `locucion_avatar` en los ejercicios?

- **Evidencia**: IC (separación pizarra/voz) y la propuesta de esquema los
  ponen en `ejercicios`; A2 y el ejemplo **no** los traen.
- **Impacto**: si son obligatorios, todos los paquetes actuales (incluido el
  ejemplo) son inválidos; si no, el avatar no tendrá guion para los ejercicios.
- **Hoy**: opcionales; si llegan, se validan (KaTeX / locución). Su ausencia da
  una advertencia `voz_ejercicio_ausente`. `--exigir-voz-ejercicios` los exige.
- **Recomendación**: opcionales en v2.2 y obligatorios en una v2.3 explícita.

## D2 — ¿Cuál es el identificador autoritativo del capítulo?

- **Evidencia**: el contrato no tiene número de capítulo; sólo se puede
  deducir de `codigo_paquete` (`…-CAP01-…`), con un único ejemplo de formato.
  El cliente confirmó «1 tema = 1 capítulo» y el esquema propuesto usa
  `temas.orden` como n.º de capítulo.
- **Impacto**: orden del capítulo en la navegación, unicidad del tema y
  reimportaciones (el índice único actual de ejercicios colisiona entre
  capítulos, ver auditoría de la etapa 1).
- **Hoy**: el capítulo se deduce del código si sigue el patrón del ejemplo; si
  no, advertencias `codigo_paquete_formato_no_confirmado` y
  `capitulo_no_identificado`.
- **Recomendación**: confirmar el formato de `codigo_paquete`
  (`ETA-G-RAM-CAPnn-Vx_y`, con la lista de abreviaturas de etapa y rama) **o**
  añadir `unidad.capitulo` (entero ≥ 1).

## D3 — ¿Debe `desempeno_minedu` coincidir literalmente con el catálogo?

- **Evidencia**: el desempeño del ejemplo no figura literalmente entre los
  desempeños de 1.º grado del catálogo; las instrucciones del catálogo dicen
  «redacta/asigna el desempeño del grado».
- **Impacto**: con coincidencia exacta, el ejemplo actual se rechaza; sin ella,
  el desempeño no se puede verificar.
- **Hoy**: advertencia `desempeno_no_coincide_catalogo` (indica si difiere sólo
  en redacción). `--desempeno-estricto` lo convierte en error. Competencias y
  capacidades sí se exigen literales.
- **Recomendación**: aceptar redacción propia pero exigir además una
  referencia al desempeño del catálogo (p. ej. su índice) para trazabilidad.

## D4 — ¿Cómo se representa un capítulo con varias competencias y cómo se marca para revisión docente?

- **Evidencia**: las instrucciones del catálogo piden «separar los paquetes
  JSON v2.2 y marcar un campo de revisión»; el contrato no define ese campo.
- **Impacto**: sin campo, no hay forma de marcar un paquete para revisión ni de
  enlazar los paquetes hermanos.
- **Hoy**: un paquete con capacidades de otra competencia es **error**
  (`capacidad_de_otra_competencia`, el capítulo debe separarse). Un campo de
  revisión enviado hoy es `campo_desconocido` (advertencia).
- **Recomendación**: un paquete por competencia, más
  `metadata_catalogo.requiere_revision_docente` (booleano) y
  `metadata_catalogo.capitulo_origen` (código común de los paquetes hermanos).

## D5 — ¿Los conteos mínimos son requisitos estrictos o advertencias de calidad?

- **Evidencia**: IC: métodos con 2–3 oraciones, 3–5 procedimientos, «mínimo
  9–12» ejercicios en tres niveles con 3 pistas, ≥ 3 plantillas. El ejemplo
  oficial tiene 1 procedimiento y 2 ejercicios.
- **Impacto**: si son estrictos, el ejemplo se rechaza; «9–12» es ambiguo
  (¿mínimo 9? ¿máximo 12?).
- **Hoy**: ≥ 1 método, procedimiento, ejercicio, paso y capacidad = error; el
  resto, advertencias configurables (`--conteos-estrictos` las vuelve errores).
- **Recomendación**: estrictos para publicar en producción, advertencias en la
  carga piloto; aclarar «9–12».

## D6 — Un lote con ítems inválidos, ¿se omiten los ítems o se revierte todo?

- **Evidencia**: A3: «rechazar ese ítem o revertir la transacción completa
  según la política del lote»; la propuesta de esquema dice «cualquier error →
  rollback total».
- **Impacto**: con omisión, un capítulo puede publicarse incompleto; con
  reversión, un solo error bloquea el capítulo entero.
- **Hoy**: T3 sólo informa (`importable`, `items_invalidos`); política por
  defecto `revertir`, `omitir_items` disponible. Importar es T6.
- **Recomendación**: `revertir` por defecto (falla cerrada); `omitir_items`
  sólo como opción explícita del administrador, con reporte.

## D7 — ¿Qué campos adicionales forman parte oficial de v2.2?

- **Evidencia**: `titulo`, `dificultad`, `capacidad_asociada`,
  `introduccion_avatar` y `codigo_paquete` **están en A2** (se tratan como
  requeridos). `audio_cdn_url` sólo aparece en A3 («o equivalente»), sin
  ubicación en el JSON. Las variables de plantilla definidas por fórmula las
  admite T1 pero el contrato sólo muestra listas de enteros.
- **Impacto**: un campo fuera del contrato puede perderse al importar o
  importarse sin validación.
- **Hoy**: campos desconocidos → advertencia (`--campos-desconocidos rechazar`
  los convierte en error); `audio_cdn_url` → `campo_pendiente_decision`;
  variable por fórmula → `extension_no_contractual`.
- **Recomendación**: publicar la lista cerrada de v2.2 y activar el rechazo
  estricto; `audio_cdn_url` como dato generado al sintetizar el audio (no en el
  paquete de entrada).

## D8 — ¿Cuándo llegan los catálogos de Primaria y Superior?

- **Evidencia**: IC incluye Primaria (5.º–6.º) y Superior; el catálogo CNEB
  recibido sólo cubre Secundaria.
- **Impacto**: sin catálogo no se puede validar la alineación curricular.
- **Hoy**: `etapa_no_cubierta_por_catalogo` (error).
- **Recomendación**: un catálogo con la misma estructura por etapa.
