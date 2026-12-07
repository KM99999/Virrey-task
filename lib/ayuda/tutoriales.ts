import type { Rol } from "@prisma/client";

/**
 * VIDEOTUTORIALES Y MANUAL DE USUARIO (capacitación de MentorIA Math).
 *
 * Los archivos viven en `public/tutoriales/`: cada vídeo con su póster y sus
 * subtítulos WebVTT. Todo el recorrido sigue un mismo caso práctico de
 * Geometría Analítica (pendiente y ecuación de la recta).
 */
export interface Tutorial {
  numero: number;
  clave: string;
  titulo: string;
  descripcion: string;
  /** De qué rol es el video: decide quién lo ve en /ayuda y a quién se le destaca. */
  rol: Rol;
  /** Duración aproximada, para mostrarla en la tarjeta. */
  duracion: string;
  temas: string[];
}

export const TUTORIALES: Tutorial[] = [
  {
    numero: 1,
    clave: "video-1-administrador",
    titulo: "Administrador: colegio, usuarios y aulas",
    descripcion: "Crear la institución con su ubicación (Ubigeo), dirección y logo, las cuentas de director, docentes y estudiantes, y las aulas por nivel educativo con su código de acceso.",
    rol: "SUPERADMIN",
    duracion: "3:33 min",
    temas: ["Crear colegio: Ubigeo, dirección y logo", "Crear director, docente y alumno", "Crear aula y asignar docente", "Código de acceso", "Matricular"],
  },
  {
    numero: 2,
    clave: "video-2-director",
    titulo: "Director: supervisión institucional y reportes",
    descripcion: "Leer los indicadores del panel del colegio y descargar los reportes consolidados en PDF y Excel.",
    rol: "DIRECTOR",
    duracion: "2:15 min",
    temas: ["Indicadores del colegio", "Rendimiento por grado", "Aulas y docentes", "Reporte PDF", "Reporte Excel"],
  },
  {
    numero: 3,
    clave: "video-3-docente-1",
    titulo: "Docente (1): tema, clase en la pizarra 3D y ficha de método",
    descripcion: "Crear el tema de Geometría Analítica, generar con IA una clase para la pizarra con profesor virtual 3D, editarla y publicarla, y crear una ficha de método verificada.",
    rol: "DOCENTE",
    duracion: "4:37 min",
    temas: ["Tema, subtema y botones LaTeX", "Clase con IA en Procedimientos", "Términos tocables y analogías", "Vista previa 3D", "Ficha de método"],
  },
  {
    numero: 4,
    clave: "video-4-docente-2",
    titulo: "Docente (2): ejercicios, tareas y calificaciones",
    descripcion: "Crear ejercicios en el banco privado (a mano, desde el banco maestro y con IA), asignar una tarea al aula y revisar notas y bloqueos.",
    rol: "DOCENTE",
    duracion: "3:49 min",
    temas: ["Ejercicio a mano", "Copiar del banco maestro", "Borradores con IA", "Asignar tarea", "Tutoría: notas y bloqueos"],
  },
  {
    numero: 5,
    clave: "video-5-estudiante-1",
    titulo: "Estudiante (1): registro, diagnóstico, aula y pizarra 3D",
    descripcion: "Crear la cuenta, hacer la evaluación diagnóstica, unirse al aula con el código y estudiar en la pizarra con el profesor virtual 3D.",
    rol: "ESTUDIANTE",
    duracion: "3:53 min",
    temas: ["Registro", "Evaluación diagnóstica", "Unirse al aula", "Pizarra 3D: voz y puntero", "Analogías y respuesta por voz"],
  },
  {
    numero: 6,
    clave: "video-6-estudiante-2",
    titulo: "Estudiante (2): práctica paso a paso, métodos y tareas",
    descripcion: "Resolver paso a paso en los cuatro modos de práctica, practicar con los métodos del profesor y resolver una tarea con repaso adaptativo.",
    rol: "ESTUDIANTE",
    duracion: "4:08 min",
    temas: ["Práctica guiada, libre, evaluación y explicación", "Métodos de tu profesor", "Tareas", "Repaso adaptativo"],
  },
];

export const MANUAL = {
  pdf: "/tutoriales/manual-usuario-mentoria-math.pdf",
  docx: "/tutoriales/manual-usuario-mentoria-math.docx",
};

/**
 * Versión de los archivos multimedia: cambia cada vez que se reemplazan los
 * vídeos o los pósteres, para que ningún navegador ni CDN siga sirviendo la
 * copia anterior (los nombres de archivo no cambian).
 */
export const VERSION_MEDIOS = "2026-12-05";

export const rutaVideo = (t: Tutorial) => `/tutoriales/${t.clave}.mp4?v=${VERSION_MEDIOS}`;
export const rutaSubtitulos = (t: Tutorial) => `/tutoriales/${t.clave}.vtt?v=${VERSION_MEDIOS}`;
export const rutaPoster = (t: Tutorial) => `/tutoriales/${t.clave}.jpg?v=${VERSION_MEDIOS}`;

/**
 * QUÉ VIDEOS VE CADA ROL en /ayuda (regla del colegio, 07/12/2026):
 *  - Administrador: todos.
 *  - Director, docente y gestor académico: los de director, docente y alumnos
 *    (no el del administrador).
 *  - Alumnos: sólo los de alumnos.
 * Sin sesión (el enlace «Mira los tutoriales» del inicio de sesión, que usan
 * sobre todo los alumnos nuevos) se ven también sólo los de alumnos.
 */
const DIRECCION_Y_AULA: readonly Rol[] = ["DIRECTOR", "DOCENTE", "ESTUDIANTE"];
const VIDEOS_QUE_VE: Record<Rol, readonly Rol[]> = {
  SUPERADMIN: ["SUPERADMIN", "DIRECTOR", "DOCENTE", "ESTUDIANTE"],
  DIRECTOR: DIRECCION_Y_AULA,
  DOCENTE: DIRECCION_Y_AULA,
  GESTOR: DIRECCION_Y_AULA,
  ESTUDIANTE: ["ESTUDIANTE"],
};
const SIN_SESION: readonly Rol[] = ["ESTUDIANTE"];

/** Los videos que le corresponden a quien mira, siempre en orden (siguen un mismo caso práctico). */
export function tutorialesPara(rol: Rol | null): Tutorial[] {
  const visibles = rol ? VIDEOS_QUE_VE[rol] : SIN_SESION;
  return TUTORIALES.filter((t) => visibles.includes(t.rol));
}

/**
 * A cada usuario se le destacan los de su rol. El gestor académico no tiene
 * video propio ni ve el del administrador: se le destaca el del director, que
 * es el más cercano a su trabajo de gestión del colegio.
 */
export function recomendadoPara(t: Tutorial, rol: Rol | null): boolean {
  if (rol === "GESTOR") return t.rol === "DIRECTOR";
  return rol !== null && t.rol === rol;
}
