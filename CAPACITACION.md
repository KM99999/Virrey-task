# Capacitación: videotutoriales y manual de usuario

La capacitación está **incrustada en la plataforma**, en **/ayuda** (enlace «Ayuda» en la cabecera de todos los roles y «Mira los tutoriales» en el inicio de sesión). Cada usuario ve primero los videos de su rol y, debajo, los de los demás roles. Sin sesión se ven todos.

Todo el recorrido sigue un mismo caso práctico de **Geometría Analítica** (pendiente y ecuación de la recta), con datos ficticios: Colegio Demo Pitágoras, la directora Rosa Méndez, el docente Carlos Rivas y la estudiante Lucía Torres.

## Archivos (`public/tutoriales/`)

| Archivo | Contenido |
|---|---|
| `video-1-administrador.mp4` | Colegio, cuentas de director, docente y alumno, aula con código de acceso y matrícula. |
| `video-2-director.mp4` | Indicadores del colegio y reportes en PDF y Excel. |
| `video-3-docente-1.mp4` | Tema y subtema, clase con IA en la pizarra 3D (editada a mano y verificada) y ficha de método. |
| `video-4-docente-2.mp4` | Ejercicios a mano, del banco maestro y con IA; asignación de la tarea; notas y bloqueos. |
| `video-5-estudiante-1.mp4` | Registro, diagnóstico, unión al aula y pizarra 3D (voz, láser, términos, analogías, respuesta por voz). |
| `video-6-estudiante-2.mp4` | Práctica paso a paso en sus 4 modos, métodos del profesor y tarea con repaso adaptativo. |
| `video-N-*.vtt` / `.jpg` | Subtítulos en español y póster de cada video. |
| `manual-usuario-mentoria-math.pdf` / `.docx` | Manual práctico de usuario (PDF y Word editable), con capturas reales. |

- **Formato:** MP4 Full HD (1920×1080, H.264 + AAC) de entre 2 y 5 minutos.
- **Subtítulos:** disponibles en español con el botón CC del reproductor, apagados al empezar para que no se amontonen con los textos de la propia plataforma que salen en el video.
- **Actualizar:** se reemplaza el archivo con el mismo nombre. Los títulos, descripciones y duraciones de /ayuda están en `lib/ayuda/tutoriales.ts`.

## Prueba

`node qa/pmv3-ayuda.mjs` comprueba lo siguiente:

- La página carga por rol y sin sesión.
- Están los seis videos, con su póster y sus subtítulos.
- Los subtítulos empiezan apagados (se activan con CC).
- Los MP4 se sirven por rangos, para poder saltar dentro del video.
- El manual se descarga.
- Los enlaces «Ayuda» y «Mira los tutoriales» están en su sitio.

## Mejora incluida: ortografía en los borradores de IA

Los borradores de Gemini (clases, fichas de método y ejercicios) a veces salían sin tildes («formula», «calculo», «¿Que…?»). Las indicaciones del docente no lo corregían, porque el prompt las trata, a propósito, como preferencias de contenido.

Ahora el prompt de los tres generadores exige español con ortografía correcta: todas las tildes y los signos ¿ ¡. Archivos: `lib/docente/procedimientos-ia.ts`, `fichas-ia.ts` y `borradores-ia.ts`.
