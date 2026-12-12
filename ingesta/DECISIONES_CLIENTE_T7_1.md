# MentorIA Math — Decisiones pendientes para activar la carga curricular

**Para:** Virrey · **Fecha:** diciembre de 2026 · **Estado:** borrador para revisión

## Dónde estamos

- La plataforma ya sabe **revisar** un archivo de capítulo (paquete curricular
  v2.2) y decir, sin guardar nada, si es correcto: competencia, grado, motor,
  número de ejercicios, errores matemáticos.
- La **carga real** está construida y probada en una base de datos de prueba,
  pero está **apagada a propósito**. Para encenderla con seguridad necesitamos
  seis decisiones suyas.
- Ninguna de estas decisiones está tomada todavía: lo que sigue son
  **propuestas**.
- Mientras no las tengamos, el contenido actual de la plataforma no se toca.

Las decisiones van por orden de importancia. Cada una termina con **una
pregunta**.

---

## 1. Adaptaciones de los colegios sobre el contenido oficial

**El problema.** Ustedes piden que un docente pueda ajustar un ejercicio del
catálogo oficial sin cambiar el original (el original lo usan todos los
colegios). Hoy existen dos piezas que no encajan:

- **Una regla anti-duplicados:** el catálogo no admite dos ejercicios con el
  mismo enunciado. Esa regla trata igual al catálogo oficial y al catálogo
  propio de cada colegio. Por eso hoy un colegio **no puede** tener su versión
  de un ejercicio oficial con el mismo enunciado: el sistema la rechaza.
- **Una copia que ya existe:** un docente ya puede copiar un ejercicio oficial
  a **su banco personal** y editarlo. Esa copia es sólo suya, no de su colegio.

Además encontramos un hueco: la regla anti-duplicados **no protege** los
ejercicios que no tienen motor matemático asociado (por ejemplo, los capítulos
cargados con «sin motor»). Dos ejercicios oficiales idénticos de ese tipo
podrían convivir.

**Por qué importa.** Esta decisión fija cómo se guardan las adaptaciones para
siempre. Cambiarla después obliga a mover datos de los colegios.

**Opciones:**

- **A. Las adaptaciones son un tipo de contenido aparte (recomendada).**
  - El original sigue intacto y la regla anti-duplicados no se toca.
  - Cada adaptación recuerda de qué ejercicio oficial (y de qué versión) salió.
  - Se puede «volver al original» en un clic.
- **B. Cambiar la regla anti-duplicados para que distinga el colegio.** También
  funciona, pero hay que sustituir una protección que hoy cuida el catálogo
  oficial. Es una operación delicada sobre la base de datos real, y la
  adaptación pierde el vínculo con el original.

**Nuestra recomendación:**

- Opción **A**.
- Además, cerrar el hueco de los ejercicios sin motor con una regla adicional,
  sin quitar la actual.
- Antes de añadir esa regla, comprobaremos en una copia de prueba que no hay ya
  duplicados.

**Pregunta:** ¿La adaptación de un ejercicio oficial debe ser **del docente**
(sólo él la ve y la usa) o **del colegio** (la comparten todos sus docentes)?
¿Aprueban la opción A?

**Depende de esto:** la edición por parte de los colegios, el botón «volver al
original» y parte de la pantalla de revisión.

---

## 2. Dónde se ejecuta la verificación matemática

**El problema.** Cada ejercicio se comprueba con un verificador matemático
(Python con SymPy). En nuestros equipos funciona. El servidor donde está
publicada la plataforma **no tiene Python**, así que allí la revisión
respondería «verificación no disponible».

**Por qué importa.** Sin verificador **no se puede cargar nada**: es lo que
garantiza que las respuestas son correctas.

**Opciones:**

- **A. Un pequeño servicio aparte, sólo para verificar (recomendada).**
  - Sólo la plataforma puede llamarlo, con una firma secreta.
  - No guarda contenido.
  - Sitios posibles: Render (ya tienen cuenta), u otro proveedor de
    contenedores.
  - Coste bajo. En el plan gratuito, la primera verificación tras un rato de
    inactividad tarda unos 30–50 segundos más.
- **B. Ejecutar Python dentro del mismo proveedor de la plataforma.** Sólo si
  ese proveedor lo admite con los límites de tiempo y tamaño necesarios. Hay
  que comprobarlo con su plan actual antes de prometerlo.
- **C. Verificar en el equipo de un administrador y subir el resultado.** Es
  más barata, pero menos segura (habría que confiar en un archivo externo). No
  la recomendamos.

**Nuestra recomendación:** la opción **A**. El proveedor lo elegiremos con
ustedes cuando sepamos dónde corre hoy la plataforma en producción y qué
presupuesto mensual es aceptable.

**Pregunta:** ¿En qué servicio está hoy la plataforma en producción (Vercel,
Render u otro)? ¿Aprueban un servicio aparte de verificación, y con qué
presupuesto mensual máximo?

**Depende de esto:** cualquier carga real de capítulos y la revalidación al
editar.

---

## 3. Aprobar el cambio de la base de datos y tener una base de pruebas

**El problema.** Para guardar los capítulos y su historial hacen falta:

- **dos tablas nuevas:** el registro de cada carga, y qué ejercicios forman
  cada versión;
- **tres columnas nuevas,** vacías, en tablas existentes.

El cambio:

- sólo **añade**: no borra ni modifica nada de lo que ya existe;
- está probado en una base de datos desechable;
- **no** se ha aplicado en ninguna base real.

**Por qué importa:**

- Cada publicación de la plataforma aplica automáticamente los cambios
  pendientes de la base de datos. Por eso este cambio sólo debe entrar cuando
  ustedes lo aprueben.
- Debe probarse primero en una **base de pruebas (staging)** igual a la real.
- Una vez que haya capítulos cargados, deshacerlo exigiría borrar esos
  capítulos.

**Opciones:**

- **A. Aprobarlo y probarlo primero en una base de pruebas** (recomendada).
- **B. Aplicarlo directamente en producción.** No lo recomendamos.

**Nuestra recomendación:** la opción **A**, con la lista de comprobación del
anexo.

**Pregunta:** ¿Aprueban el cambio de base de datos propuesto? ¿Existe (o pueden
crear) una base de pruebas en Supabase, separada de la real, para verificarlo?

**Depende de esto:** guardar capítulos, el historial de versiones y la
pantalla de revisión.

---

## 4. Dónde vive el catálogo CNEB

**El problema.** Cada capítulo se compara con el catálogo CNEB que nos
entregaron (competencias, capacidades, grados). Hoy ese archivo está en la
carpeta de documentos del proyecto, que **no** se publica. El servidor
necesita una copia oficial y protegida.

**Por qué importa:**

- Si alguien cambia el catálogo, cambia lo que se acepta como correcto.
- Hoy el sistema no anota qué versión del catálogo se usó en cada carga, y
  conviene empezar a anotarlo.

**Opciones:**

- **A. El catálogo viaja con el verificador, con un número de versión**
  (recomendada).
  - Sólo se cambia publicando una nueva versión del verificador, con revisión.
  - Cada carga anotará qué versión del catálogo se usó.
- **B. Guardarlo en la base de datos y editarlo desde la administración.** Es
  más flexible, pero el catálogo queda a un clic de un cambio accidental.

**Nuestra recomendación:** la opción **A**.

**Pregunta:**

- ¿Quién de su equipo aprueba los cambios del catálogo CNEB?
- ¿Nos enviarán una versión con los identificadores oficiales de capítulo?
  Hoy usamos un identificador provisional, que funciona.

**Depende de esto:** activar la carga real. La versión con capítulos
oficiales es deseable, no bloqueante.

---

## 5. Gráficos (SVG) dentro de los capítulos

**El problema.**

- Algunos capítulos pueden traer gráficos dibujados en formato SVG.
- Ya los **revisamos** por seguridad: un SVG puede esconder código, así que
  rechazamos cualquiera sospechoso.
- Pero la plataforma todavía **no tiene dónde guardarlos**. Hoy, un capítulo
  con gráficos se rechaza con un mensaje claro.

**Opciones:**

- **A. Guardarlos en la base de datos y mostrarlos siempre como imagen**
  (recomendada). Se muestran con las protecciones que ya usamos para las
  imágenes. Los gráficos de versiones antiguas se conservan.
- **B. Convertirlos a imagen PNG al cargarlos.** Es lo más seguro, pero se
  pierde nitidez y se necesita una herramienta adicional.
- **C. Guardarlos en el almacenamiento público de imágenes.** No la
  recomendamos: un SVG público es más arriesgado que una foto.

**Nuestra recomendación:** la opción **A**.

**Pregunta:**

- ¿Los capítulos que preparan incluirán gráficos SVG en el corto plazo?
- Si es así, ¿aprueban la opción A?

**Depende de esto:** sólo los capítulos que traen gráficos. Los demás pueden
cargarse sin esperar esta respuesta.

---

## 6. Flujo de revisión: guardar → validar → publicar

**El problema.** La pantalla de revisión que pidieron (tres pestañas:
metadatos CNEB, métodos y procedimientos, ejercicios) necesita reglas claras
sobre cuándo un cambio llega a los alumnos.

**Nuestra propuesta:**

1. **Guardar** un cambio lo deja como **borrador**: los alumnos no lo ven.
2. **Validar** vuelve a comprobar el capítulo entero:
   - las fórmulas se ven bien;
   - las respuestas son correctas (con el verificador);
   - hay exactamente tres pistas por ejercicio.
3. **Publicar** pone en manos de los alumnos **todo el capítulo a la vez**, y
   sólo si la validación pasó.
   - Sólo el administrador de la plataforma publica contenido oficial.
   - Cada publicación crea una nueva versión.
   - La versión anterior queda en el historial y se puede consultar.

**Pregunta:**

- ¿Aprueban este flujo?
- ¿Se publica siempre el **capítulo completo**, o necesitan publicar
  ejercicios sueltos?
- ¿Debe aprobar alguien además del administrador de la plataforma?

**Depende de esto:** el diseño final de la pantalla de revisión.

---

## Resumen de preguntas

| # | Pregunta | Bloquea |
|---|---|---|
| 1 | Adaptaciones: ¿del docente o del colegio? ¿Opción A? | Edición por colegios |
| 2 | ¿Dónde está producción? ¿Servicio de verificación aparte y presupuesto? | Toda carga real |
| 3 | ¿Aprueban el cambio de base de datos? ¿Hay base de pruebas? | Guardar capítulos |
| 4 | ¿Quién aprueba el catálogo? ¿Habrá identificadores oficiales de capítulo? | Activación (parcial) |
| 5 | ¿Habrá gráficos SVG pronto? ¿Opción A? | Capítulos con gráficos |
| 6 | ¿Aprueban guardar → validar → publicar por capítulo? | Pantalla de revisión |

## Anexo — Lista de comprobación del cambio de base de datos

Antes de aplicarlo en producción:

- [ ] Ustedes aprueban el cambio (decisión 3).
- [ ] Existe una base de pruebas separada, con una copia **sin datos
      personales** o con datos de prueba.
- [ ] Copia de seguridad de la base real, verificada, antes del cambio.
- [ ] El cambio se aplica primero en la base de pruebas, y allí se comprueban:
  - [ ] los permisos de acceso;
  - [ ] la protección de las tablas nuevas;
  - [ ] dos cargas simultáneas del mismo capítulo;
  - [ ] que la publicación automática no reescriba lo cargado.
- [ ] Se carga un capítulo de prueba, se corrige (versión 2) y se comprueba el
      historial.
- [ ] Ustedes aprueban el paso a producción.
- [ ] La carga se activa en producción sólo después, con una orden explícita.
