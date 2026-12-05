# Capacitación: videotutoriales y manual de usuario

La capacitación está **incrustada en la plataforma**, en **/ayuda** (enlace «Ayuda» en la cabecera de todos los roles y «Mira los tutoriales» en el inicio de sesión). Los seis videos van siempre en orden, del 1 al 6 (siguen un mismo caso práctico), y a cada usuario se le destacan los de su rol con un borde azul y la etiqueta «Recomendado para tu rol».

Todo el recorrido sigue un mismo caso práctico de **Geometría Analítica** (pendiente y ecuación de la recta), con datos ficticios: Colegio Demo Pitágoras, la directora Rosa Méndez, el docente Carlos Rivas y la estudiante Lucía Torres.

## Archivos (`public/tutoriales/`)

| Archivo | Contenido |
|---|---|
| `video-1-administrador.mp4` | Colegio (ubicación Ubigeo, dirección y logo), cuentas de director, docente y alumno, aula con código de acceso y matrícula. |
| `video-2-director.mp4` | Indicadores del colegio y reportes en PDF y Excel. |
| `video-3-docente-1.mp4` | Tema y subtema (fórmulas con los botones rápidos de LaTeX), clase con IA en la pizarra 3D (editada a mano y verificada) y ficha de método. |
| `video-4-docente-2.mp4` | Ejercicios a mano, del banco maestro y con IA; asignación de la tarea; notas y bloqueos. |
| `video-5-estudiante-1.mp4` | Registro, diagnóstico, unión al aula y pizarra 3D (voz, láser, términos, analogías, respuesta por voz). |
| `video-6-estudiante-2.mp4` | Práctica paso a paso en sus 4 modos, métodos del profesor y tarea con repaso adaptativo. |
| `video-N-*.vtt` / `.jpg` | Subtítulos en español y póster de cada video. |
| `manual-usuario-mentoria-math.pdf` / `.docx` | Manual práctico de usuario (PDF y Word editable), con capturas reales. |

- **Formato:** MP4 Full HD (1920×1080, H.264 + AAC) de entre 2 y 5 minutos.
- **Formato visual:** una cabecera fija arriba (≈14 % de la altura) con el título de la tarea y su ruta de pasos, con el paso activo iluminado; la plataforma se ve encuadrada debajo, sin nada encima. No hay cursor: lo que se pulsa o se menciona (botones, filas, columnas, tarjetas) se marca con un recuadro de enfoque suave.
- **Subtítulos:** disponibles en español con el botón CC del reproductor, apagados al empezar para que no se amontonen con los textos de la propia plataforma que salen en el video.
- **Pósteres:** los seis abren con la misma portada azul (título del video, sin cursor), que es también su primer fotograma.
- **Actualizar:** se reemplaza el archivo con el mismo nombre y se cambia `VERSION_MEDIOS` en `lib/ayuda/tutoriales.ts` (va en la URL de cada archivo, para que ningún navegador siga mostrando la copia anterior). Ahí están también los títulos, descripciones y duraciones de /ayuda.

## Prueba

`node qa/pmv3-ayuda.mjs` comprueba lo siguiente:

- La página carga por rol y sin sesión.
- Están los seis videos, con su póster y sus subtítulos, en orden del 1 al 6 y en una sola cuadrícula.
- Cada tarjeta carga el video, el póster y los subtítulos de su propio número.
- A cada rol se le destacan los suyos («Recomendado para tu rol»): administrador 1, director 2, docente 3 y 4, estudiante 5 y 6.
- Los subtítulos empiezan apagados (se activan con CC).
- Los MP4 se sirven por rangos, para poder saltar dentro del video.
- El manual se descarga.
- Los enlaces «Ayuda» y «Mira los tutoriales» están en su sitio.

## Mejora incluida: ortografía en los borradores de IA

Los borradores de Gemini (clases, fichas de método y ejercicios) a veces salían sin tildes («formula», «calculo», «¿Que…?»). Las indicaciones del docente no lo corregían, porque el prompt las trata, a propósito, como preferencias de contenido.

Ahora el prompt de los tres generadores exige español con ortografía correcta: todas las tildes y los signos ¿ ¡. Archivos: `lib/docente/procedimientos-ia.ts`, `fichas-ia.ts` y `borradores-ia.ts`.
