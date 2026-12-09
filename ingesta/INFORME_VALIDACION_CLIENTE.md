# MentorIA Math — Informe de validación del paquete de ejemplo

**Para:** Virrey
**Paquete revisado:** `ejemplo_paquete_curriculo_v2_2.json` — *Ecuaciones lineales de primer grado* (Secundaria, 1.º grado, Álgebra)
**Catálogo usado:** `catalogo_cneb_secundaria_minedu_v2.json` (el catálogo CNEB que nos entregaron)
**Entorno:** equipo de desarrollo (local). Nada se ha publicado ni guardado en la base de datos.

---

## A. Resumen

Cargamos el paquete de ejemplo en la nueva pantalla **Revisión curricular** del
panel de administración y lo pasamos por el validador completo: comprobación
matemática, revisión de las fórmulas y de la locución, y control del contrato
v2.2 contra el catálogo CNEB.

- **La validación se completó y el paquete la supera: 0 errores.**
- Quedan **6 observaciones (avisos)** sobre el contenido. No son fallos del
  sistema: señalan puntos que conviene completar o confirmar antes de cargar
  capítulos reales.
- **No se ha importado ni publicado nada.** El paquete sólo se revisó en
  pantalla; no se guardó en la base de datos ni en el navegador, y el archivo
  original no se modificó.

## B. Resultados

| Comprobación | Resultado |
|---|---|
| Errores | **0** |
| Avisos | **6** |
| Verificaciones matemáticas (SymPy) | **8**, todas correctas |
| Combinaciones de la plantilla comprobadas | **43**, todas correctas |
| Competencia y capacidades frente al catálogo CNEB | Coinciden exactamente |
| Ciclo CNEB | Ciclo VI (lo deduce el catálogo a partir del grado) |
| Pistas por ejercicio | 3 en cada ejercicio, como pide Virrey |
| Identidad del capítulo | Provisional (derivada), **no es un código oficial**; ver sección D |

Contenido del paquete: 1 método, 1 procedimiento y 2 ejercicios (uno de ellos
es una plantilla).

> Nota sobre el «verificado_sympy» del paquete: el sistema no se fía de esa
> marca. Cada respuesta y cada combinación se recalculan de verdad, y eso es lo
> que cuentan las cifras de arriba.

## C. Observaciones

Los 6 avisos, tal como los da el validador. Ninguno impide hoy la validación.
Dos de ellos dependen de una decisión suya (sección F).

Contexto importante: este paquete coincide con el **Anexo 2** («estructura
mínima por capítulo»). Es un ejemplo de formato, no un capítulo completo, así
que es normal que salgan avisos de cantidad. Los capítulos reales deberían
traer más contenido.

| # | Qué se detectó | Por qué importa | Qué haría falta | ¿Bloquea el siguiente paso? |
|---|---|---|---|---|
| 1 | El **desempeño** (`desempeno_minedu`) no coincide con ninguno de los 4 desempeños del catálogo para 1.º grado. No es una diferencia de tildes o mayúsculas: el texto es distinto. | Sin coincidencia no se puede comprobar automáticamente que el capítulo trabaja un desempeño oficial. | Decidir si debe copiarse literalmente del catálogo o si se admite redacción propia (Decisión 4). | No, con la configuración actual. Sí, si se decide exigir coincidencia literal. |
| 2 | **Procedimientos:** hay 1; la guía de ingesta pide de 3 a 5. | Menos variedad de caminos de resolución para el alumno. | Añadir procedimientos, o confirmar que el mínimo es sólo una recomendación (Decisión 2). | No, con la configuración actual. Sí, si se decide que es obligatorio. |
| 3 | **Ejercicios:** hay 2; la guía pide «mínimo 9–12». | Muy poca práctica para el alumno. | Añadir ejercicios y aclarar si el mínimo es 9 o si «9–12» es un rango (Decisión 2). | Igual que el n.º 2. |
| 4 | **Plantillas:** hay 1; la guía pide al menos 3. | Las plantillas generan ejercicios nuevos con otros números; con una sola hay poca variedad. | Añadir plantillas o confirmar el criterio (Decisión 2). | Igual que el n.º 2. |
| 5 | **Niveles de dificultad:** hay ejercicios Básico e Intermedio, pero ninguno **Avanzado**. | El alumno no tiene un reto final en este tema. | Añadir al menos un ejercicio Avanzado o confirmar el criterio (Decisión 2). | Igual que el n.º 2. |
| 6 | **Pizarra y locución de los ejercicios:** los **2 ejercicios** no traen `formula_katex` (lo que se escribe en la pizarra) ni `locucion_avatar` (lo que dice el avatar). Es un único aviso que agrupa los dos ejercicios. | Sin estos campos, el avatar no tiene guion propio para explicar cada ejercicio. Los métodos y procedimientos sí los traen. | Decidir si son obligatorios en esta primera entrega (Decisión 3). La guía de ingesta los pide; el contrato v2.2 (Anexo 2) no. | No, con la configuración actual. Sí, si se decide que son obligatorios. |

**Qué pasaría con las reglas estrictas.** Probamos el mismo paquete con todas
estas reglas como obligatorias. Los 6 avisos pasan a ser **9 errores**, porque
el n.º 6 se cuenta campo a campo (2 campos × 2 ejercicios = 4), y el paquete
dejaría de ser importable. Por eso necesitamos su confirmación antes de cambiar
nada.

## D. Identidad del capítulo

Para guardar un capítulo, el sistema necesita un identificador estable.

El catálogo CNEB que recibimos trae competencias, capacidades y desempeños,
pero **no trae una lista oficial de capítulos**. Por eso el sistema ha generado
una identidad **provisional**, construida con los datos del propio paquete
(etapa, grado, rama y tema):

`der.secundaria-1.algebra.ecuaciones-lineales-de-primer-grado`

El prefijo `der.` indica que es **derivada**. **No es un código oficial del
MINEDU** y en pantalla se muestra como «derivada, no oficial».

Si en el futuro llegan códigos oficiales, habría que relacionarlos con estos
provisionales. Por eso conviene decidirlo antes de cargar capítulos reales.

## E. Estado de la entrega

**Ya funciona (en el entorno de desarrollo):**

- Elegir un paquete JSON desde el navegador. Los archivos vacíos, dañados o de
  más de 2 MiB se rechazan con un mensaje claro.
- Revisar el contenido en tres pestañas: **Metadatos CNEB**, **Métodos /
  Procedimientos** y **Ejercicios**.
- Ver las fórmulas tal como las verá el alumno.
- Ejecutar la validación real con un clic.
- Ver los errores y avisos de todo el capítulo y de cada elemento. Cada
  ejercicio indica si le falta la pizarra o la locución.
- Pestaña **Correcciones**: la lista de lo que hay que corregir o decidir,
  explicada en lenguaje llano y con un botón «Ver» que lleva a cada elemento.
  Se puede descargar como archivo e incluye la huella del archivo validado:
  el mismo archivo da siempre el mismo resultado.
- **Simular reglas estrictas**: muestra qué pasaría si las cantidades
  mínimas, la pizarra/locución y el desempeño literal fueran obligatorios.
  Para este paquete serían 9 errores (D1: 4, D3: 1, D5: 4). Es sólo una
  simulación: no cambia las reglas vigentes.

**Todavía no está activado:**

- Importar el capítulo a la base de datos.
- Guardar borradores de forma permanente y editarlos.
- Publicar capítulos para los alumnos.
- El servicio de validación matemática en el servidor de producción. Hoy
  funciona en el equipo de desarrollo; dónde alojarlo está pendiente de
  decidir.

## F. Decisiones que necesitamos de Virrey

No cambiaremos reglas de validación ni contenido del paquete hasta tener estas
respuestas.

**Decisión 1 — Identidad oficial del capítulo**
¿Pueden facilitarnos identificadores oficiales de capítulo, o un catálogo de
referencia que los incluya? Si no existen, ¿aceptan la identidad provisional
derivada que se describe en la sección D?

**Decisión 2 — Cantidades mínimas de contenido**
Para el primer capítulo real: 3–5 procedimientos, 9–12 ejercicios, al menos 3
plantillas y los tres niveles de dificultad. ¿Son **obligatorios** o son
**recomendaciones**? Y en «9–12 ejercicios», ¿el mínimo es 9, o se pide entre
9 y 12?

**Decisión 3 — Pizarra y locución en los ejercicios**
¿Son obligatorios `formula_katex` y `locucion_avatar` en **todos** los
ejercicios de esta primera entrega?

**Decisión 4 — Redacción del desempeño**
¿Debe `desempeno_minedu` copiar **literalmente** uno de los desempeños del
catálogo CNEB, o se admite una redacción propia? En ese caso, ¿indicando a qué
desempeño oficial corresponde?

**Siguiente paso propuesto:** con sus respuestas, ustedes corrigen lo que
corresponda en el contenido y nos envían **otro capítulo** para repetir esta
misma revisión.

## G. Guía rápida de demostración

1. Inicie sesión como administrador de la plataforma y abra **Revisión
   curricular** (`/admin/revision`).
2. Pulse **«Elegir paquete JSON»** y seleccione el archivo del capítulo. En
   pantalla aparece «PAQUETE SUBIDO · temporal, no está en la base de datos».
3. Revise las tres pestañas: **Metadatos CNEB**, **Métodos / Procedimientos**
   y **Ejercicios**. En Ejercicios, pulse cada ejercicio para ver su detalle.
4. Pulse **«Validar paquete»**. Tarda unos segundos.
5. Revise el resultado:
   - En el resumen: «superada» o «no superada», con el número de errores y
     avisos.
   - En **Metadatos CNEB**: los avisos generales del capítulo (como los 6 de
     este informe) y la identidad del capítulo.
   - En cada ejercicio, método o procedimiento: sus propios avisos.
   - En **Correcciones**: todo junto, agrupado en «debe corregirse»,
     «revisar» y «pendiente de una decisión del cliente», con «Ver» para ir
     a cada elemento, «Descargar lista de correcciones» y «Simular reglas
     estrictas».
6. **«Descartar paquete»** lo quita de la pantalla. No queda guardado en
   ningún sitio.
