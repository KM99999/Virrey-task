# T9 — Matriz de requisitos (estado verificado en código y pruebas)

Documento interno. Fuente de los requisitos: «Ingesta Curricular JSON» (IC),
Anexos 1–3, «Esquema e Ingesta» y el historial del cliente (en `docs/`, sólo
lectura). Las decisiones pendientes Dn están en `T3_CLIENT_DECISIONS.md`; las
preguntas de activación, en `DECISIONES_CLIENTE_T7_1.md`.

Un requisito sólo figura como «implementado» si está en el código **y** lo
cubre una prueba. Que lo describa un documento no basta.

Estado a la fecha del commit que añade este archivo (rama
`feat/ingesta-curriculo-b2b`).

## Clasificación

| # | Requisito (fuente) | Estado | Evidencia / motivo |
|---|---|---|---|
| 1 | Contrato JSON v2.2: estructura, tipos, campos requeridos (A2, IC) | **Implementado** | `ingesta/contrato/` · `tests/test_contrato_t3.py` |
| 2 | Alineación CNEB: competencia y capacidades literales; ciclo deducido del grado (IC, catálogo) | **Implementado** | `contrato/catalogo.py`, `validar.py` · pruebas T3 · paquete real: coinciden |
| 3 | SymPy obligatorio, sin fiarse de claves ni de `verificado_sympy` (IC §A) | **Implementado** | `ingesta/verificador/` (T1) · `test_verificar.py`, `test_plantillas.py`; `qa:revision-curricular` comprueba que `verificado_sympy` se ignora |
| 4 | Plantillas: combinaciones verificadas (IC §B.3) | **Implementado** | T1 · paquete real: 43 combinaciones |
| 5 | Linter/normalizador KaTeX (`\lbrace`, `\rbrace`, `\text`, `\mbox`) (IC §A) | **Implementado** | `verificador/latex.py` (alias `\mbox`→`\text`, `\lbrace`/`\rbrace`) · `test_latex_t2.py` |
| 6 | Pizarra vs. voz: cero LaTeX en la locución (IC §B) | **Implementado** | T2 `latex_en_locucion` · pruebas T2 y `qa:revision-curricular` |
| 7 | SVG < 5 KB sin scripts (A3) | **Implementado** (validación) | `contrato/svg.py` · `test_contrato_t3.py` |
| 8 | «Ahora tú» con respuesta exacta y pista (IC §B.2) | **Implementado** | `validar.py` (`ahora_tu`) · pruebas T3 |
| 9 | 3 pistas por ejercicio (Virrey) | **Valor por defecto conservador** | Regla `pistas` = exactamente 3 (`validar.py`), hoy aviso (D5); estricto = error. Insignia «Pistas: n/3» en la revisión |
| 10 | Revisión Admin: subir JSON, tres pestañas, vista previa KaTeX, validación real | **Implementado** | `/admin/revision` · `qa:revision-curricular`, `qa:revision-curricular-http`, navegador |
| 11 | Identidad del capítulo sin inventar ids del MINEDU (D2) | **Implementado** (derivada `der.…`) | `lib/ingesta/identidad.ts` · pruebas U2/U3 |
| 12 | **Lista de correcciones accionable** (este incremento) | **Implementado** | pestaña «Correcciones» · secciones C/C2/C3 de `qa:revision-curricular` |
| 13 | Separar validado / importable / importado / publicado | **Implementado** (en revisión) | «Estado del paquete» en «Correcciones»; importado/publicado son siempre «no» porque nada se importa desde aquí |
| 14 | Reproducibilidad del resultado | **Implementado** | Huella SHA-256 del archivo en pantalla y en el informe descargable; prueba C3: mismo archivo → misma huella y lista |
| 15 | Cantidades mínimas: 3–5 procedimientos, 9–12 ejercicios, ≥ 3 plantillas, 3 niveles (IC §B) | **Valor por defecto conservador** | Avisos (D5); la política estricta los vuelve errores. Ahora se puede **simular** sin cambiar la vigente |
| 16 | `formula_katex`/`locucion_avatar` en ejercicios (IC sí, A2 no) | **Valor por defecto conservador** | Opcionales + aviso (D1). Ver «Incoherencia conocida» |
| 17 | Desempeño literal del catálogo (D3) | **Valor por defecto conservador** | Aviso; estricto = error |
| 18 | Política de lote: revertir u omitir (A3, D6) | **Valor por defecto conservador** | `revertir` |
| 19 | Campos fuera del contrato (D7) | **Valor por defecto conservador** | Aviso; estricto = rechazo |
| 20 | Ids oficiales de capítulo | **Bloqueado: decisión del cliente** | El catálogo recibido no trae `capitulos[]` (D2, T7.1 P4) |
| 21 | Capítulos con varias competencias y marca de revisión docente | **Bloqueado: decisión del cliente** | D4 |
| 22 | Copy-on-Write con «Restaurar versión original» (IC §C, Hito 3) | **Bloqueado: decisión del cliente + migración** | ¿Adapta el docente o el colegio? (T7.1 P1); requiere columnas nuevas |
| 23 | Cambio de motor de un tema y ejercicios privados (mitad pendiente de R7) | **Bloqueado: decisión del cliente** | `S1_AUTORIZACION.md` |
| 24 | Flujo guardar → validar → publicar por capítulo | **Bloqueado: decisión del cliente** | T7.1 P6; la pantalla no publica |
| 25 | Importar a la base (botón Admin, una transacción) (IC §A) | **Bloqueado: infraestructura** | Importador T6 y ruta T7 hechos y probados en PGlite, pero desactivados: `ALMACEN = null`, bandera apagada, migración T5 sin aprobar (T7.1 P3) |
| 26 | `prisma/seed-libros.ts` (IC §A) | **Bloqueado: infraestructura** | Depende de la migración y del almacén (25) |
| 27 | Validador Python en producción | **Bloqueado: infraestructura** | Dónde alojarlo (T7.1 P2) |
| 28 | Catálogos de Primaria y Superior | **Bloqueado: cliente (material)** | D8: sólo hay Secundaria |
| 29 | Extracción multimodal de PDFs con LLM (IC §A) | **Bloqueado: infraestructura** | Requiere proveedor/credenciales LLM y presupuesto; no hay código en el repositorio |
| 30 | Generador programático de SVG (IC §A) | **Bloqueado: decisión del cliente** | Sólo existe la validación (7); alcance pendiente (T7.1 P5) |
| 31 | Matrícula CSV con `max_alumnos`, licencias (IC §D, Hito 2) | **Implementado** (T11) — salvo aplicar `fecha_expiracion` | Migración aditiva `20261209100000_instituciones_licencia` (`max_alumnos`, `fecha_expiracion`, NULL). Tope aplicado con el colegio bloqueado (`FOR UPDATE`) en las 5 vías de matrícula; CSV todo o nada respecto a la capacidad. Pruebas: `qa/t11-capacidad.mjs` (PGlite y PostgreSQL). T11.1: concurrencia **verificada en PostgreSQL 17 real** (`qa/t11-1-concurrencia-pg.mjs`); el SUPERADMIN edita el tope en `/admin/colegios` (`qa/t11-1-admin-capacidad-nav.mjs`). **Pendiente**: política de expiración; prueba con el pooler de Supabase. Ver `T11_CAPACIDAD_INSTITUCIONAL.md` y `T11_1_CAPACIDAD_ADMINISTRACION.md` |
| 32 | Smart Auto-Branding (IC §D, Hito 3) | **Bloqueado: infraestructura** | Ídem (columnas de colores/logo) |
| 33 | **Login cerrado, sin «Crear cuenta de estudiante»** (IC §D, Hito 1; historial del cliente) | **Implementado** (T10) — salvo login por DNI | Servidor: `/api/registro` → 410 sin tocar la BD; `/registro` → `/login?aviso=registro-cerrado` (middleware + página). UI: sin enlaces ni botones de autorregistro; aviso de contacto. Pruebas: `qa/paso1.mjs` §C y `qa/t10-registro-cerrado.mjs`, más navegador. Pendiente: login por **DNI** (sin columna, requiere migración) y enlace «Mira los tutoriales» (conflicto con la capacitación entregada). Ver `T10_LOGIN_CERRADO.md` |

## Incoherencia conocida (D1) — sin cambiar

En modo predeterminado, el aviso agregado `voz_ejercicio_ausente` cuenta sólo
los ejercicios **sin `locucion_avatar`** (`contrato/validar.py`). Un ejercicio
con locución pero sin `formula_katex` no genera aviso, aunque el mensaje del
aviso nombre ambos campos.

No se ha cambiado porque ninguna especificación lo autoriza:

- `CONTRATO_V2_2.md` (fila `locucion_avatar`) documenta exactamente este
  comportamiento («su ausencia produce una única advertencia»).
- IC define el **contenido** de ambos campos, pero no los hace obligatorios en
  los ejercicios. A2 no los trae.
- La pregunta está abierta como D1.

Mitigación en la revisión: la insignia «Pizarra: falta» se calcula del propio
contenido y aparece igualmente. Si el cliente responde D1, se ajusta el
validador y la prueba correspondiente.

## Siguiente incremento recomendado

~~Cerrar el registro libre (requisito 33)~~ — hecho en T10
(`T10_LOGIN_CERRADO.md`). Las baterías crean ahora sus alumnos por
`POST /api/admin/usuarios` con el SUPERADMIN de la semilla.
