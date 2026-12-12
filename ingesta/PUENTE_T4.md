# T4 — Puente de validación TypeScript ↔ Python

El puente permite que el **servidor** Next.js valide un paquete curricular v2.2
con el validador Python de T1–T3 (`ingesta/`), sin reimplementar nada en
TypeScript. **T4 no guarda nada**: no toca la base de datos, Prisma, Supabase,
ni importa paquetes. Sólo devuelve un informe. La importación es una tarea
posterior.

## 1. Arquitectura

```
código de servidor (ruta API / acción, tarea futura)
        │  validarPaqueteCurricular({ paquete, modo, ajustes })
        ▼
lib/ingesta/servidor.ts   import "server-only"; instancia única
lib/ingesta/puente.ts     validación de la solicitud, límites, cola,
                          proceso hijo, lectura estricta del informe
lib/ingesta/configuracion.ts   variables INGESTA_* (sólo entorno del servidor)
lib/ingesta/tipos.ts      tipos públicos (solicitud, resultado, hallazgos, fallos)
        │  spawn(python, ["-I","-X","utf8", lanzador, "--formato-puente",
        │                 "--catalogo=<ruta de configuración>", ...banderas fijas])
        │  paquete por stdin · informe JSON por stdout · diagnóstico por stderr
        ▼
ingesta/validar_paquete.py   lanzador: añade SÓLO su propia carpeta al final de sys.path
ingesta/contrato/cli.py      modo --formato-puente (T3 + códigos de ejecución)
        └─ T3 (contrato) → T2 (LaTeX) → T1 (SymPy en proceso hijo aislado)
```

Flujo de una validación:

1. Se rechaza si se ejecuta en un navegador (`typeof window`).
2. Se comprueban la configuración y que haya un catálogo configurado.
3. Se validan `modo` y `ajustes` contra listas cerradas; cada ajuste se traduce
   a una bandera fija. Ningún texto de la solicitud llega a la línea de órdenes.
4. Se serializa el paquete (texto, bytes UTF-8 u objeto) y se mide en bytes.
5. Se comprueba que el intérprete y el lanzador existen.
6. Se espera turno en la cola (concurrencia limitada).
7. Se lanza Python y se escribe el paquete por stdin.
8. Se interpreta el código de salida y, si es 0, el informe JSON. Si el informe
   no cumple **exactamente** el formato esperado, el resultado es un fallo.

## 2. Uso desde el servidor

```ts
import { validarPaqueteCurricular } from "@/lib/ingesta/servidor";

const r = await validarPaqueteCurricular({ paquete: textoJson, modo: "predeterminada" });
if (r.estado === "validado") { /* r.ok, r.importable, r.errores, r.advertencias, r.resumen */ }
else if (r.estado === "entrada_invalida") { /* el texto no es JSON válido: r.errores */ }
else { /* r.estado === "fallo_ejecucion": r.fallo.tipo, r.fallo.mensaje, r.fallo.reintentable */ }
```

`servidor.ts` importa `server-only`. Next lo resuelve internamente: si un
componente de cliente lo importa, la compilación falla. No es una dependencia npm.
Nunca debe importarse desde código con `"use client"`.

## 3. Contrato de entrada y salida

### Solicitud (`SolicitudValidacion`)

| Campo | Tipo | Notas |
|---|---|---|
| `paquete` | `string` \| `Uint8Array` \| objeto | texto JSON, bytes UTF-8 o un objeto ya leído |
| `modo` | `"predeterminada"` \| `"estricta"` | por defecto `"predeterminada"` |
| `ajustes` | objeto opcional | `camposDesconocidos` (`advertir`/`rechazar`), `politicaLote` (`revertir`/`omitir_items`), y booleanos `desempenoEstricto`, `exigirVozEjercicios`, `locucionEstricta`, `conteosEstrictos` |

Una clave o valor desconocido en `ajustes` da `solicitud_invalida`. Los campos
extra de la solicitud se ignoran.

Las políticas son las de T3. **Predeterminada** = `--campos-desconocidos advertir
--politica-lote revertir`. **Estricta** = rechazar campos desconocidos, desempeño
estricto, voz obligatoria en ejercicios, locución estricta y conteos estrictos.
Las decisiones pendientes del cliente (D1–D8 en
[`T3_CLIENT_DECISIONS.md`](T3_CLIENT_DECISIONS.md)) **no** se resuelven aquí.

### Resultado (`ResultadoValidacion`): tres variantes

| `estado` | Significado | Contenido |
|---|---|---|
| `validado` | el motor terminó y emitió un informe | `ok`, `importable`, `versionContrato`, `politicaLote`, `sha256`, `identificacion`, `resumen`, `itemsInvalidos`, `errores[]`, `advertencias[]`, `ejecucion` |
| `entrada_invalida` | el texto no es JSON válido o tiene claves duplicadas | `errores[]`, `ejecucion` |
| `fallo_ejecucion` | no se pudo obtener un informe fiable | `fallo: { tipo, mensaje, reintentable }`, `ejecucion` |

Cada error o advertencia tiene: `codigo`, `categoria`, `ruta` (JSONPath, empieza por
`$`), `mensaje`, `componente` (`T1`/`T2`/`T3`), y opcionalmente `esperado`,
`encontrado` y `decision`. `ejecucion` = `{ duracionMs, bytesEntrada, modo, versionInforme }`.

Un paquete con errores de contenido **no** es un fallo de ejecución. Es
`validado` con `ok: false`.

### Protocolo con Python (`--formato-puente`)

- stdin: el paquete, UTF-8. Python lee como máximo 2 MiB + 1 byte.
- stdout: **exactamente una línea** JSON (informe T3, `version: 1`, `contrato: "2.2"`).
  Durante la validación `sys.stdout` se desvía a stderr, así que un `print`
  accidental nunca lo contamina.
- stderr: un resumen o un diagnóstico breve. No repite el contenido del paquete.
- Código de salida, que sólo refleja la **ejecución**:
  - `0`: informe emitido, también para JSON inválido.
  - `2`: uso.
  - `3`: catálogo ausente o inválido.
  - `4`: error interno, con stdout vacío.

  Cualquier otro código o señal se trata como `salida_inesperada`.
- En este modo el catálogo sólo se lee de `--catalogo`, nunca del entorno.
- El modo normal de la CLI (T3) no cambia: códigos 0/1/2 y `MENTORIA_CATALOGO_CNEB`.

## 4. Fallos de ejecución (`fallo.tipo`)

| Tipo | Causa | ¿Reintentar? |
|---|---|---|
| `entorno_no_servidor` | llamado fuera del servidor | no |
| `configuracion_invalida` | variable `INGESTA_*` fuera de rango o mal formada | no |
| `solicitud_invalida` | solicitud nula, `modo` o `ajustes` desconocidos, paquete no serializable | no |
| `catalogo_no_configurado` | falta `INGESTA_CATALOGO_CNEB` | no |
| `catalogo_invalido` | el catálogo no existe, no se puede leer o no es válido (salida 3) | no |
| `interprete_no_encontrado` | no existe el intérprete o el lanzador (o `ENOENT`) | no |
| `arranque_fallido` | error al lanzar el proceso o error de uso (salida 2) | no |
| `entrada_demasiado_grande` | el paquete supera el límite de bytes | no |
| `ocupado` | concurrencia y cola llenas | **sí** |
| `tiempo_agotado` | superó el límite y se terminó el árbol de procesos | **sí** |
| `salida_excesiva` | stdout superó el límite y se terminó el proceso | no |
| `salida_invalida` | stdout vacío, varias líneas, UTF-8 o JSON inválido, o un informe incoherente | no |
| `salida_inesperada` | salida 4, otro código distinto de 0, o terminado por señal | no |

`fallo.mensaje` es siempre un texto genérico fijo. Nunca incluye trazas,
rutas, variables de entorno, la línea de órdenes ni stderr.

## 5. Variables de entorno (sólo servidor)

Todas son opcionales salvo el catálogo. Las rutas relativas se resuelven
contra el directorio de trabajo del servidor (la raíz del proyecto).
`.env.example` sólo trae marcadores.

| Variable | Por defecto | Rango |
|---|---|---|
| `INGESTA_CATALOGO_CNEB` | — (**obligatoria** para validar) | ruta a un archivo JSON |
| `INGESTA_PYTHON` | `.venv/Scripts/python.exe` (Windows) · `.venv/bin/python` | ruta |
| `INGESTA_LANZADOR` | `ingesta/validar_paquete.py` | debe terminar en `.py` |
| `INGESTA_TIEMPO_MAXIMO_MS` | `120000` | 1 000 – 600 000 |
| `INGESTA_MAX_ENTRADA_BYTES` | `2097152` (2 MiB) | 1 024 – 2 MiB (tope del motor) |
| `INGESTA_MAX_SALIDA_BYTES` | `8388608` (8 MiB) | 64 KiB – 32 MiB |
| `INGESTA_MAX_CONCURRENCIA` | `2` | 1 – 8 |
| `INGESTA_MAX_EN_COLA` | `8` | 0 – 100 |

Un valor fuera de rango no se corrige en silencio: toda validación devuelve
`configuracion_invalida` y el servidor registra qué variable falla (nunca su valor).

El catálogo CNEB y los paquetes del cliente **no** van en el repositorio. Cada
servidor guarda el catálogo como archivo local y apunta a él con
`INGESTA_CATALOGO_CNEB`.

## 6. Límites

| Límite | Valor | Qué ocurre al superarlo |
|---|---|---|
| Tamaño del paquete | ≤ 2 MiB, medido en bytes UTF-8 | `entrada_demasiado_grande`, sin lanzar Python |
| stdout | ≤ `INGESTA_MAX_SALIDA_BYTES` | se termina el proceso y da `salida_excesiva` |
| stderr | se guardan 16 KB | el resto se descarta; sólo sirve para el registro |
| Tiempo | `INGESTA_TIEMPO_MAXIMO_MS` | se termina el árbol de procesos y da `tiempo_agotado` |
| Concurrencia | `INGESTA_MAX_CONCURRENCIA` procesos y `INGESTA_MAX_EN_COLA` en espera | `ocupado` |
| Textos del informe | 1 000 caracteres por campo | se recortan |

Los límites de T1–T3 siguen activos dentro de Python: 500 ítems,
combinaciones, y tiempo por ítem en el proceso hijo de SymPy.

## 7. Seguridad

- `spawn` con `shell: false` y argumentos en lista. No se usan `exec` ni
  `eval`, y no hay interpolación en una shell.
- El paquete viaja sólo por stdin. Los argumentos salen de una lista fija más
  la ruta del catálogo, que viene de la configuración del servidor.
- `python -I`: ignora `PYTHONPATH`, `PYTHONHOME`, `PYTHONSTARTUP`, el
  site-packages del usuario, la carpeta actual y la del script. El lanzador
  sólo **añade al final** de `sys.path` su propia carpeta (`ingesta/`). No usa
  la raíz del repositorio ni rutas que dependan del usuario. Los procesos hijo
  de SymPy (`multiprocessing` en modo spawn) heredan ese aislamiento.
- El entorno del proceso hijo es mínimo:
  - Windows: `SYSTEMROOT`, `WINDIR`, `TEMP`, `TMP`.
  - POSIX: `TMPDIR`, `LANG`, `LC_ALL`.

  No se pasan `PATH`, claves de API, URLs de base de datos ni otros secretos del servidor.
- `cwd` = carpeta del lanzador. `windowsHide` en Windows. En POSIX el proceso
  va en su propio grupo, para poder terminar todo el árbol.
- Terminación del árbol de procesos:
  - Windows: `%SystemRoot%\System32\taskkill.exe /T /F` con ruta absoluta.
  - POSIX: `SIGKILL` al grupo.
- El informe se valida campo por campo:
  - versión, tipos y códigos con formato fijo;
  - rutas que empiezan por `$`;
  - coherencia entre `ok`, `importable`, el resumen y los hallazgos.

  Si algo no encaja, el resultado es un fallo y nunca un "válido".
- Registro: sólo eventos `fallo_ejecucion` con tipo, duración, código de salida
  o señal, y un diagnóstico de stderr recortado a 500 caracteres con las rutas
  absolutas reemplazadas por `<ruta>`. El contenido del paquete nunca se registra.
- Sin dependencias nuevas, ni npm ni Python.

## 8. Puesta en marcha local y pruebas

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r ingesta/requirements.txt   # Windows (.venv/bin/python en POSIX)
# .env.local:  INGESTA_CATALOGO_CNEB="/ruta/local/al/catalogo_cneb.json"

npm run qa:ingesta-puente   # puente TS: simulaciones + extremo a extremo real con datos sintéticos
npm run typecheck
cd ingesta && ../.venv/Scripts/python -m pytest -q   # incluye tests/test_puente_t4.py
```

`qa/ingesta-puente.mjs` crea su propio catálogo y paquete sintéticos en una
carpeta temporal. No necesita ningún archivo del cliente. La parte de extremo a
extremo usa el `.venv` del proyecto y tarda unos segundos por validación.

## 9. Requisitos de producción

- **Python 3.12 + SymPy 1.14.0** (`ingesta/requirements.txt`) instalados en el
  mismo host que el servidor Node, y `INGESTA_PYTHON` apuntando a ese intérprete.
- **Vercel (funciones serverless): no sirve tal cual.** El runtime de Node no
  incluye Python ni SymPy. Habría que ejecutar la validación en un servicio
  aparte, y esa decisión está fuera de T4.
- **Render (servicio Node):** el entorno Node no garantiza Python 3.12. Hay que
  instalar el venv en el *build* (o usar una imagen Docker con Python y Node) y
  comprobarlo en un despliegue de prueba. **Bloqueo de despliegue por resolver
  antes de exponer la validación.**
- El catálogo CNEB debe estar en el servidor como archivo local, fuera del
  repositorio, con `INGESTA_CATALOGO_CNEB` apuntando a él.
- Cada validación usa CPU durante segundos, porque SymPy corre en un proceso
  hijo por lote. Ajusta `INGESTA_MAX_CONCURRENCIA` a los núcleos disponibles.

## 10. Limitaciones

- **Sin persistencia ni importación**: ni base de datos, ni Prisma, ni Supabase.
  El resultado sólo vive en la respuesta.
- **Sin ruta API ni interfaz de administración**: T4 sólo expone la función de
  servidor. Quién puede validar (autenticación y roles) se decidirá al conectarla.
- La cola y la concurrencia son **por proceso Node**. Con varias instancias, el
  límite total es por instancia.
- Si se termina un proceso por tiempo en Windows, `taskkill` es asíncrono. El
  resultado se devuelve al cerrarse el proceso principal.
- Las decisiones pendientes del cliente (D1–D8) siguen sin resolver. La política
  predeterminada las trata como advertencias, igual que T3.
