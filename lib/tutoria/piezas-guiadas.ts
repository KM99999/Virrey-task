import { CONCEPTO_DEL_PASO, type PasoModelo, type VeredictoPaso } from "../matematicas/pasos-alumno.ts";
import type { Decision, Pieza } from "./orquestador.ts";

/**
 * Del veredicto y de la decisión a las PIEZAS que se le pueden dar al alumno
 * (texto, audio e instrucciones del LSG), cada una etiquetada con lo que revela.
 * Es la parte pura de `practica-guiada.ts`: se prueba sin base de datos.
 *
 * Aquí sólo se elige qué piezas corresponden a la decisión; la política de
 * revelación (`aplicarPoliticaRevelacion`) las vuelve a filtrar después, de modo
 * que un fallo de este módulo no puede filtrar una solución.
 */

export interface ContextoPiezas {
  /** El veredicto del paso que acaba de escribir el alumno, si lo hubo. */
  veredicto?: VeredictoPaso | null;
  /** El paso modelo que toca ahora (el siguiente correcto desde donde está). */
  siguiente?: PasoModelo | null;
  /** Todo lo que falta hasta la solución, en orden. */
  restantes: PasoModelo[];
}

const habla = (texto: string) => ({ tipo: "hablar" as const, texto });

export function armarPiezas(d: Decision, c: ContextoPiezas): Pieza[] {
  switch (d.accion) {
    case "PREGUNTAR":
      return [
        {
          revela: "nada",
          texto: "¿Cuál sería el siguiente paso? Escríbelo.",
          audio: "¿Cuál sería el siguiente paso? Escríbelo.",
          lsg: [{ tipo: "preguntar", texto: "¿Cuál sería el siguiente paso?" }],
        },
      ];
    case "EXPLICAR": {
      // Modo explicación: POR QUÉ se hace cada paso de la solución ya mostrada.
      if (d.razon === "MODO_EXPLICACION_POR_QUE_CADA_PASO") {
        if (c.restantes.length === 0) return [];
        const lineas = c.restantes.map((p, i) => `${i + 1}. ${p.texto}: ${p.explicacion}`);
        return [
          {
            revela: "solucion",
            texto: `Por qué se hace cada paso:\n${lineas.join("\n")}`,
            audio: c.restantes.map((p) => p.explicacion).join(" "),
            lsg: c.restantes.map((p) => habla(p.explicacion)),
          },
        ];
      }
      // Tras un paso equivocado: el error concreto.
      const error = c.veredicto?.explicacion;
      if (error) return [{ revela: "pista", texto: error, audio: error, lsg: [habla(error)] }];
      // «Explícamelo»: el CONCEPTO del paso (la regla, por qué funciona y un ejemplo
      // con otros números). No es una pregunta ni una pista: no dice qué escribir.
      const t = c.siguiente ? CONCEPTO_DEL_PASO[c.siguiente.tipo] : "Una ecuación es una balanza: lo que se hace en un lado se hace también en el otro, y así la igualdad se mantiene.";
      return [{ revela: "pista", texto: t, audio: t, lsg: [habla(t)] }];
    }
    case "PISTA": {
      // Pistas REALES, de menos a más concreta (nunca una pregunta): 1) qué hacer en
      // general; 2) qué hacer con los números de ESTE paso, sin escribir el resultado.
      if (!c.siguiente) return [];
      const t = d.nivelAyuda === 2 ? c.siguiente.concreta : c.siguiente.pistas[1];
      return [{ revela: "pista", texto: t, audio: t, lsg: [habla(t)] }];
    }
    case "MOSTRAR_PASO": {
      if (!c.siguiente) return [];
      const t = `El paso siguiente es: ${c.siguiente.texto}. ${c.siguiente.explicacion}`;
      return [
        {
          revela: "paso",
          texto: t,
          audio: t,
          lsg: [habla(c.siguiente.explicacion), { tipo: "caja", texto: c.siguiente.texto }],
        },
      ];
    }
    case "MOSTRAR_SOLUCION": {
      if (c.restantes.length === 0) return [];
      const ultimo = c.restantes[c.restantes.length - 1];
      const t = `Así se resuelve, paso a paso (en el recuadro). La solución es ${ultimo.texto}.`;
      return [
        {
          revela: "solucion",
          texto: t,
          audio: c.restantes.map((p) => p.explicacion).join(" "),
          // Cada paso UNA vez: los intermedios como «caja» y el último como
          // «resultado» (antes el último salía dos veces: caja + resultado).
          lsg: [...c.restantes.slice(0, -1).map((p) => ({ tipo: "caja" as const, texto: p.texto })), { tipo: "resultado" as const, texto: ultimo.texto }],
        },
      ];
    }
    case "NEGAR": {
      const t =
        d.razon === "SOLUCION_YA_EN_PANTALLA"
          ? "La solución completa ya está en el recuadro. Pulsa «Explícamelo» para ver por qué se hace cada paso."
          : "En una evaluación no hay pistas ni soluciones. Escribe tu mejor intento.";
      return [{ revela: "nada", texto: t, audio: t }];
    }
    case "REGISTRAR":
      return [{ revela: "nada", texto: "Respuesta registrada." }];
    case "CONTINUAR":
      return [{ revela: "nada", texto: "Correcto. Sigue con el siguiente paso.", audio: "Correcto. Sigue con el siguiente paso." }];
    default:
      return [];
  }
}
