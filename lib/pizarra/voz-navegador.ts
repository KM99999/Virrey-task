import { crearLocutorTemporizado, type Locutor } from "./secuenciador.ts";

/**
 * VOZ DEL NAVEGADOR PARA LA PIZARRA (PMV 3 · HITO 3).
 *
 * Adapta `speechSynthesis` a la interfaz `Locutor` del secuenciador. Dos
 * peculiaridades del sintetizador real que este adaptador absorbe, porque si no
 * llegarían hasta el puntero láser:
 *
 *   · Chrome a veces NO dispara `onstart` (sin voces cargadas, o sin gesto
 *     previo del usuario). Sin esto, el puntero no se movería nunca: un
 *     temporizador de cortesía da el audio por empezado.
 *   · A veces tampoco dispara `onend`, y la narración se quedaría colgada en
 *     mitad de un paso: un vigilante lo da por terminado pasado el tiempo que
 *     razonablemente dura la frase.
 *
 * Sin voz (o con la voz desactivada) se usa el locutor temporizado: nada suena,
 * pero el puntero y los pasos avanzan igual.
 */

/** Evento de ventana con cada marca (límite de palabra) de la voz que suena. */
export const EVENTO_MARCA_VOZ = "pz-marca-voz";

export interface AjustesVoz {
  velocidad: number;
  conVoz: boolean;
}

/**
 * UNA SOLA VOZ DESDE LA PRIMERA FRASE HASTA LA ÚLTIMA.
 *
 * Fallo reportado por el cliente en el Preview: «al iniciar un paso se escucha
 * una voz y, a los ~5 s, cambia bruscamente a otra». Dos causas, las dos aquí:
 *
 *   · Chrome carga la lista de voces DESPUÉS de abrir la página. La primera
 *     frase salía sin voz asignada —con la que el navegador tuviera por defecto
 *     para «es-ES», normalmente «Google español»— y la siguiente con la primera
 *     voz española de la lista ya cargada, que suele ser otra (una de Windows).
 *   · Se tomaba «la primera voz española», sin más criterio, en cada frase.
 *
 * Ahora: se espera UNA vez a que haya voces (con tope, para no quedarse mudo),
 * se puntúan igual que en la lección (`public/tts.js`: varón, variante, natural)
 * y la elegida queda FIJADA para toda la página en cuanto suena la primera frase.
 * Todas las frases —narración, términos, pistas, veredictos— usan esa voz.
 */
const VOZ_MASCULINA = /(?:^|[^\p{L}])(pablo|[áa]lvaro|ra[úu]l|jorge|diego|juan|carlos|enrique|miguel|gonzalo|andr[ée]s|crist[íi]an|liberto|arnau|el[íi]as|mateo|tom[áa]s|luciano|male|hombre|masculin)(?![\p{L}])/iu;
const VOZ_FEMENINA = /(?:^|[^\p{L}])(helena|sabina|elvira|dalia|m[óo]nica|paulina|luc[íi]a|laura|marisol|catalina|isabela|salom[ée]|camila|ver[óo]nica|pen[ée]lope|esperanza|tania|sof[íi]a|valentina|renata|larissa|yolanda|paloma|estrella|female|mujer|femenin)(?![\p{L}])/iu;
const VOZ_NATURAL = /(?:^|[^\p{L}])(natural|neural|online|premium|enhanced|wavenet)(?![\p{L}])|^google[\s-]/iu;

type VozBasica = Pick<SpeechSynthesisVoice, "name" | "lang"> & Partial<Pick<SpeechSynthesisVoice, "voiceURI">>;

/** Misma puntuación que el tutor de la lección: varón (16) · es-ES (8) / América (4) · natural (2) · no femenina (1). */
export function puntuarVoz(v: VozBasica): number {
  const nombre = String(v.name ?? "");
  const lang = String(v.lang ?? "");
  const variante = /^es[-_]ES/i.test(lang) ? 8 : /^es[-_](MX|US|419|AR|CO|CL|PE)/i.test(lang) ? 4 : 0;
  return (VOZ_MASCULINA.test(nombre) ? 16 : 0) + variante + (VOZ_NATURAL.test(nombre) ? 2 : 0) + (VOZ_FEMENINA.test(nombre) ? 0 : 1);
}

/** La mejor voz española de la lista (la primera, a igualdad), o `null` si no hay ninguna. */
export function mejorVoz<V extends VozBasica>(voces: readonly V[]): V | null {
  let elegida: V | null = null;
  let mejor = -1;
  for (const v of voces) {
    if (!/^es/i.test(String(v.lang ?? ""))) continue;
    const p = puntuarVoz(v);
    if (p > mejor) {
      mejor = p;
      elegida = v;
    }
  }
  return elegida;
}

/** La voz con la que ya habló la pizarra: no se cambia mientras la página esté abierta. */
let vozFijada: SpeechSynthesisVoice | null = null;

function vozParaHablar(sint: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voces = sint.getVoices() ?? [];
  if (vozFijada) {
    // El objeto puede renovarse cuando el navegador recarga la lista: se busca la MISMA voz.
    return voces.find((v) => v.name === vozFijada!.name && v.lang === vozFijada!.lang) ?? vozFijada;
  }
  const v = mejorVoz(voces);
  if (v) vozFijada = v;
  return v;
}

/** `true` cuando ya se puede elegir voz sin esperar (la lista llegó, o ya se esperó una vez). */
let vocesResueltas = false;
let esperaVoces: Promise<void> | null = null;

function esperarVoces(sint: SpeechSynthesis): Promise<void> {
  if (vocesResueltas || (sint.getVoices() ?? []).length > 0) {
    vocesResueltas = true;
    return Promise.resolve();
  }
  esperaVoces ??= new Promise<void>((resolver) => {
    const listo = () => {
      if (vocesResueltas) return;
      vocesResueltas = true;
      clearTimeout(tope);
      if (typeof sint.removeEventListener === "function") sint.removeEventListener("voiceschanged", listo);
      resolver();
    };
    // Con tope: un navegador sin voces no debe dejar la pizarra muda para siempre.
    const tope = setTimeout(listo, 1500);
    if (typeof sint.addEventListener === "function") sint.addEventListener("voiceschanged", listo);
  });
  return esperaVoces;
}

export function crearLocutorNavegador(obtener: () => AjustesVoz): Locutor {
  const temporizado = crearLocutorTemporizado();
  const locutor: Locutor = {
    hablar(texto, eventos) {
      const { velocidad, conVoz } = obtener();
      const sint = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!conVoz || !sint || typeof SpeechSynthesisUtterance === "undefined") {
        return temporizado.hablar(texto, eventos);
      }

      // La primera frase de la página espera (una sola vez) a que haya voces, para
      // no salir con la voz por defecto y cambiar a otra en la frase siguiente.
      if (!vocesResueltas && (sint.getVoices() ?? []).length === 0) {
        let cancelada = false;
        let callar: (() => void) | null = null;
        void esperarVoces(sint).then(() => {
          if (!cancelada) callar = locutor.hablar(texto, eventos);
        });
        return () => {
          cancelada = true;
          callar?.();
        };
      }
      vocesResueltas = true;

      let empezo = false;
      let termino = false;
      const empezar = () => {
        if (empezo || termino) return;
        empezo = true;
        eventos.alEmpezar();
      };
      const limpiar = () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
      const terminar = () => {
        if (termino) return;
        empezar();
        termino = true;
        limpiar();
        eventos.alTerminar();
      };

      const u = new SpeechSynthesisUtterance(texto);
      u.rate = velocidad;
      const voz = vozParaHablar(sint);
      // El idioma, el de la voz elegida: un «es-ES» fijo con una voz «es-US» hace
      // que algunos navegadores ignoren la voz y busquen otra.
      u.lang = voz?.lang || "es-ES";
      if (voz) u.voice = voz;
      u.onstart = empezar;
      u.onend = terminar;
      // PMV 3 · H3B: MARCAS DE VOZ. Cada límite de palabra que da el
      // sintetizador se avisa a la página; el profesor (3D o 2D) mueve la boca
      // con ellas, así que los labios van con la voz que de verdad suena.
      u.onboundary = (e) => {
        if (termino) return;
        window.dispatchEvent(new CustomEvent(EVENTO_MARCA_VOZ, { detail: { indice: e.charIndex ?? 0 } }));
      };
      u.onerror = (e) => {
        // «canceled»/«interrupted» son el efecto de cancelar a propósito: no avanzan.
        if (e.error === "canceled" || e.error === "interrupted") return;
        terminar();
      };

      // Los tiempos de cortesía se pueden alargar desde fuera (`__pzVigilanciaMs`):
      // la batería de QA dispara `onstart`/`onend` a mano y no quiere que el
      // vigilante se le adelante en una máquina lenta.
      const vigilancia = (window as unknown as { __pzVigilanciaMs?: number }).__pzVigilanciaMs;
      const t1 = setTimeout(empezar, vigilancia ?? 1200);
      const t2 = setTimeout(terminar, vigilancia ?? Math.max(4000, (texto.length * 140) / velocidad) + 2500);

      sint.cancel();
      sint.speak(u);
      return () => {
        termino = true;
        limpiar();
        sint.cancel();
      };
    },
  };
  return locutor;
}

/** Dice una frase suelta (el veredicto de una respuesta, una pista). Devuelve cómo callarla. */
export function decirFrase(
  texto: string,
  ajustes: AjustesVoz,
  alEmpezar: () => void,
  alTerminar: () => void,
): () => void {
  return crearLocutorNavegador(() => ajustes).hablar(texto, { alEmpezar, alTerminar });
}
