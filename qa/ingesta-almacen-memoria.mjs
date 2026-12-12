/**
 * T6 — Almacén EN MEMORIA para probar el importador SIN base de datos.
 *
 * ⚠ Es una SIMULACIÓN, no PostgreSQL. Imita lo que el importador necesita de la
 * base para poder probar su lógica:
 *
 *   · atomicidad: cada transacción trabaja sobre una copia; si `fn` lanza, no
 *     queda nada; si termina, sus cambios se aplican sobre el estado confirmado
 *     MÁS RECIENTE y se comprueban las restricciones únicas (gana quien confirma
 *     primero, como en PostgreSQL con READ COMMITTED + índices únicos);
 *   · las restricciones del borrador: sha256 único entre IMPORTADO, una vigente
 *     por (capituloId, competenciaId), versión única por unidad, `clave` única
 *     del tema y `ejercicios_maestro_unico (motor, nivel, enunciado) WHERE
 *     ambito = 'MAESTRO'` (con NULL distintos, y SIN mirar el estado: un
 *     ejercicio ARCHIVADO sigue ocupando su clave, como en la base real), y
 *     las del historial (`ejercicio_versiones`) y la pertenencia (T6.1);
 *   · `bloquearUnidad`: un cerrojo por clave que dura hasta el final de la
 *     transacción (como `pg_advisory_xact_lock`); se puede desactivar para
 *     probar que, aun sin él, las restricciones impiden dos vigentes;
 *   · inyección de fallos en cualquier operación.
 *
 * No prueba SQL, ni RLS, ni el comportamiento real de Prisma: eso exige una
 * base de datos real (ver ingesta/T6_IMPORTADOR.md §9).
 */

import { ErrorAlmacen } from "../lib/ingesta/importacion-tipos.ts";

const clonar = (x) => structuredClone(x);
const TABLAS = ["paquetes", "nodos", "procedimientos", "ejercicios", "versiones", "miembros", "auditoria", "materias"];

function restriccionesVioladas(estado) {
  const unico = (filas, clave, nombre) => {
    const vistos = new Set();
    for (const f of filas) {
      const k = clave(f);
      if (k === null) continue;
      if (vistos.has(k)) return nombre;
      vistos.add(k);
    }
    return null;
  };
  const paquetes = [...estado.paquetes.values()];
  return (
    unico(paquetes, (p) => (p.estado === "IMPORTADO" ? p.sha256 : null), "sha256_importado") ??
    unico(paquetes, (p) => (p.vigente ? `${p.capituloId}|${p.competenciaId}` : null), "vigente_unico") ??
    unico(paquetes, (p) => (p.estado === "IMPORTADO" ? `${p.capituloId}|${p.competenciaId}|${p.version}` : null), "version_unica") ??
    // D2: `paquetes_curriculares_importado_completo` + `…_origen_capitulo` del borrador.
    (paquetes.some(
      (p) =>
        p.estado === "IMPORTADO" &&
        (!["CATALOGO", "DERIVADA"].includes(p.origenCapitulo) || (p.origenCapitulo === "DERIVADA") !== p.capituloId.toLowerCase().startsWith("der.")),
    )
      ? "otra"
      : null) ??
    unico([...estado.nodos.values()], (n) => n.clave, "clave_tema") ??
    unico(
      [...estado.ejercicios.values()],
      (e) => (e.ambito === "MAESTRO" && e.motor !== null ? `${e.motor}|${e.nivel}|${e.enunciado}` : null),
      "ejercicio_maestro",
    ) ??
    unico([...estado.versiones.values()], (v) => `${v.ejercicioId}|${v.version}`, "otra") ??
    unico([...estado.miembros.values()], (m) => `${m.paqueteId}|${m.ruta}`, "otra") ??
    unico([...estado.miembros.values()], (m) => (m.ejercicioId === null ? null : `${m.paqueteId}|${m.ejercicioId}`), "otra")
  );
}

class Cerrojo {
  constructor() {
    this.colas = new Map();
  }
  async tomar(clave) {
    const previa = this.colas.get(clave) ?? Promise.resolve();
    let liberar;
    const mia = new Promise((r) => (liberar = r));
    this.colas.set(clave, previa.then(() => mia));
    await previa;
    return liberar;
  }
}

/**
 * @param {{ bloqueo?: boolean, fallos?: Record<string, number|((datos:any)=>Error|null)> }} opciones
 *   `fallos.crearEjercicio = 2` lanza un error genérico en la 2.ª llamada.
 */
export function crearAlmacenMemoria({ bloqueo = true, fallos = {} } = {}) {
  let estado = Object.fromEntries(TABLAS.map((t) => [t, new Map()]));
  estado.materias.set("materia-mat", { id: "materia-mat", codigo: "MAT" });
  let secuencia = 0;
  const nuevoId = (prefijo) => `${prefijo}${String(++secuencia).padStart(6, "0")}`;
  const llamadas = {};
  const cerrojo = new Cerrojo();
  const pausa = () => new Promise((r) => setImmediate(r));

  function quizaFallar(op, datos) {
    llamadas[op] = (llamadas[op] ?? 0) + 1;
    const f = fallos[op];
    if (typeof f === "number" && llamadas[op] === f) throw new Error(`fallo inyectado en ${op}`);
    if (typeof f === "function") {
      const e = f(datos, llamadas[op]);
      if (e) throw e;
    }
  }

  function comprobar(est) {
    const r = restriccionesVioladas(est);
    if (r) throw new ErrorAlmacen("unicidad", r);
  }

  const almacen = {
    /** Estado confirmado (copia), para las aserciones. */
    instantanea: () => Object.fromEntries(TABLAS.map((t) => [t, [...clonar(estado[t]).values()]])),
    /** Siembra filas confirmadas (p. ej. contenido de un colegio o de la semilla). */
    sembrar(tabla, fila) {
      const id = fila.id ?? nuevoId(tabla.slice(0, 3));
      estado[tabla].set(id, { ...fila, id });
      return id;
    },
    llamadas,

    async buscarImportadoPorSha(sha256) {
      await pausa();
      const p = [...estado.paquetes.values()].find((x) => x.sha256 === sha256 && x.estado === "IMPORTADO");
      return p ? { id: p.id } : null;
    },

    async registrarIntento(datos) {
      await pausa();
      quizaFallar("registrarIntento", datos);
      const id = nuevoId("paq");
      const siguiente = { ...estado, paquetes: new Map(estado.paquetes) };
      siguiente.paquetes.set(id, { ...clonar(datos), id, vigente: false, version: null, creadoEn: new Date() });
      comprobar(siguiente);
      estado = siguiente;
      return id;
    },

    async transaccion(fn) {
      const base = Object.fromEntries(TABLAS.map((t) => [t, clonar(estado[t])]));
      const trabajo = Object.fromEntries(TABLAS.map((t) => [t, clonar(estado[t])]));
      const tocadas = Object.fromEntries(TABLAS.map((t) => [t, new Set()]));
      const liberar = [];
      const escribir = (tabla, fila) => {
        trabajo[tabla].set(fila.id, fila);
        tocadas[tabla].add(fila.id);
        comprobar(trabajo); // como PostgreSQL: el INSERT falla en el momento
      };

      const tx = {
        async bloquearUnidad(clave) {
          quizaFallar("bloquearUnidad", clave);
          if (bloqueo) {
            liberar.push(await cerrojo.tomar(clave));
            // Tras esperar, se ve lo que confirmó la otra transacción (READ COMMITTED).
            for (const t of TABLAS) {
              for (const [id, fila] of estado[t]) if (!tocadas[t].has(id)) trabajo[t].set(id, clonar(fila));
              for (const [id, fila] of estado[t]) if (!tocadas[t].has(id)) base[t].set(id, clonar(fila));
            }
          }
        },
        async paqueteVigente(capituloId, competenciaId) {
          await pausa();
          const p = [...trabajo.paquetes.values()].find((x) => x.capituloId === capituloId && x.competenciaId === competenciaId && x.vigente);
          return p ? { id: p.id, version: p.version } : null;
        },
        async ultimaVersion(capituloId, competenciaId) {
          await pausa();
          return Math.max(
            0,
            ...[...trabajo.paquetes.values()]
              .filter((x) => x.capituloId === capituloId && x.competenciaId === competenciaId && x.estado === "IMPORTADO")
              .map((x) => x.version),
          );
        },
        async buscarNodoPorClave(clave) {
          await pausa();
          const n = [...trabajo.nodos.values()].find((x) => x.clave === clave);
          return n ? { id: n.id, institucionId: n.institucionId, paqueteId: n.paqueteId, estado: n.estado } : null;
        },
        async materiaPorCodigo(codigo) {
          return [...trabajo.materias.values()].find((m) => m.codigo === codigo)?.id ?? null;
        },
        async crearPaquete(d) {
          await pausa();
          quizaFallar("crearPaquete", d);
          const id = nuevoId("paq");
          escribir("paquetes", { ...clonar(d), id, estado: "IMPORTADO", vigente: false, reemplazadoEn: null, creadoEn: new Date() });
          return id;
        },
        async crearNodo(d) {
          await pausa();
          quizaFallar("crearNodo", d);
          const id = nuevoId("nod");
          escribir("nodos", { ...clonar(d), id, institucionId: null });
          return id;
        },
        async actualizarTituloNodo(nodoId, titulo) {
          const n = trabajo.nodos.get(nodoId);
          if (n && n.institucionId === null && n.paqueteId !== null) escribir("nodos", { ...n, titulo });
        },
        async crearProcedimiento(d) {
          await pausa();
          quizaFallar("crearProcedimiento", d);
          const { ruta: _r, ...resto } = clonar(d);
          const id = nuevoId("pro");
          escribir("procedimientos", { ...resto, id, institucionId: null, ambito: "MAESTRO", origen: "DETERMINISTA", verificado: true });
          return id;
        },
        async crearEjercicio(d) {
          await pausa();
          quizaFallar("crearEjercicio", d);
          const { ruta: _r, ...resto } = clonar(d);
          const id = nuevoId("eje");
          escribir("ejercicios", { ...resto, id, institucionId: null, ambito: "MAESTRO", origen: "DETERMINISTA", validado: true, version: 1, imagenUrl: null });
          return id;
        },
        async ejerciciosDeUnidad(nodoId, capituloId, competenciaId) {
          await pausa();
          return [...trabajo.ejercicios.values()]
            .filter((e) => {
              const p = e.paqueteId ? trabajo.paquetes.get(e.paqueteId) : null;
              return e.nodoId === nodoId && e.institucionId === null && e.ambito === "MAESTRO" && p && p.capituloId === capituloId && p.competenciaId === competenciaId;
            })
            .map((e) => clonar(e));
        },
        async actualizarEjercicio(ejercicioId, cambio) {
          await pausa();
          quizaFallar("actualizarEjercicio", cambio);
          const actual = trabajo.ejercicios.get(ejercicioId);
          if (!actual || actual.institucionId !== null || actual.ambito !== "MAESTRO" || actual.paqueteId === null) throw new ErrorAlmacen("otro", null);
          if (cambio.anterior) {
            const a = cambio.anterior;
            escribir("versiones", { id: nuevoId("ver"), ejercicioId, version: a.version, enunciado: a.enunciado, respuestaCorrecta: a.respuestaCorrecta, pasos: clonar(a.pasos), pistas: [...a.pistas], imagenUrl: a.imagenUrl, creadoPorId: cambio.autorId });
          }
          const { ruta: _r, ...datos } = clonar(cambio.datos);
          const version = cambio.anterior ? cambio.anterior.version + 1 : cambio.versionActual;
          escribir("ejercicios", { ...actual, ...datos, version, validado: true });
          return version;
        },
        async archivarEjercicios(filas, cuando) {
          quizaFallar("archivarEjercicios", filas);
          for (const f of filas) {
            const e = trabajo.ejercicios.get(f.id);
            escribir("ejercicios", { ...e, estado: "ARCHIVADO", metadatos: { ...e.metadatos, ingestaArchivo: { estadoAntesDeArchivar: f.estado, archivadoEn: cuando.toISOString() } } });
          }
          return filas.length;
        },
        async registrarMiembro(d) {
          quizaFallar("registrarMiembro", d);
          escribir("miembros", { ...clonar(d), id: nuevoId("mie") });
        },
        async archivarProcedimientosDePaquete(paqueteId, cuando) {
          quizaFallar("archivarProcedimientosDePaquete", paqueteId);
          let procedimientos = 0;
          const delPaquete = (f) => f.paqueteId === paqueteId && f.institucionId === null && f.ambito === "MAESTRO" && f.estado !== "ARCHIVADO";
          for (const f of [...trabajo.procedimientos.values()].filter(delPaquete)) {
            escribir("procedimientos", { ...f, estado: "ARCHIVADO", estadoAntesDeArchivar: f.estado, archivadoEn: cuando });
            procedimientos++;
          }
          return procedimientos;
        },
        async retirarVigencia(paqueteId, cuando) {
          await pausa();
          escribir("paquetes", { ...trabajo.paquetes.get(paqueteId), vigente: false, reemplazadoEn: cuando });
        },
        async marcarVigente(paqueteId) {
          await pausa();
          quizaFallar("marcarVigente", paqueteId);
          escribir("paquetes", { ...trabajo.paquetes.get(paqueteId), vigente: true });
        },
        async auditar(d) {
          quizaFallar("auditar", d);
          const id = nuevoId("aud");
          escribir("auditoria", { ...clonar(d), id });
        },
        // S2 · correcciones pendientes de una unidad publicada.
        async correccionPendiente(capituloId, competenciaId) {
          await pausa();
          const p = [...trabajo.paquetes.values()].find(
            (x) => x.capituloId === capituloId && x.competenciaId === competenciaId && x.estado === "IMPORTADO" && !x.vigente && !x.reemplazadoEn,
          );
          return p ? { id: p.id, version: p.version, sha256: p.sha256, tema: p.tema ?? "" } : null;
        },
        async miembrosDePaquete(paqueteId) {
          await pausa();
          return [...trabajo.miembros.values()]
            .filter((m) => m.paqueteId === paqueteId)
            .sort((a, b) => (a.ruta < b.ruta ? -1 : a.ruta > b.ruta ? 1 : 0))
            .map(({ ejercicioId, ruta, accion, versionEjercicio, contenido }) => clonar({ ejercicioId, ruta, accion, versionEjercicio, contenido }));
        },
        async publicarProcedimientosDePaquete(paqueteId, estado) {
          quizaFallar("publicarProcedimientosDePaquete", paqueteId);
          let n = 0;
          for (const f of [...trabajo.procedimientos.values()]) {
            if (f.paqueteId === paqueteId && f.institucionId === null && f.ambito === "MAESTRO" && f.estado === "BORRADOR") {
              escribir("procedimientos", { ...f, estado });
              n++;
            }
          }
          return n;
        },
        async descartarPaquete(paqueteId) {
          quizaFallar("descartarPaquete", paqueteId);
          const p = trabajo.paquetes.get(paqueteId);
          if (!p || p.estado !== "IMPORTADO" || p.vigente || p.reemplazadoEn) throw new ErrorAlmacen("otro", null);
          escribir("paquetes", { ...p, estado: "RECHAZADO" });
        },
      };

      try {
        const resultado = await fn(tx);
        // Confirmar: aplicar SÓLO lo tocado sobre el estado confirmado más reciente.
        const siguiente = Object.fromEntries(TABLAS.map((t) => [t, new Map(estado[t])]));
        for (const t of TABLAS) for (const id of tocadas[t]) siguiente[t].set(id, trabajo[t].get(id));
        comprobar(siguiente); // gana quien confirma primero
        estado = siguiente;
        return resultado;
      } finally {
        for (const l of liberar) l();
      }
    },
  };
  return almacen;
}
