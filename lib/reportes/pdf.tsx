import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";

import {
  COLUMNAS_ALUMNO,
  COLUMNAS_HABILIDADES,
  COLUMNAS_TUTORIA,
  filaAlumno,
  filaHabilidad,
  filaTutoria,
  type AulaDelReporte,
} from "@/lib/docente/exportar";
import type { ResumenInstitucional } from "@/lib/director/resumen";
import type { LogoPdf } from "@/lib/instituciones/logo";
import { textoUbicacion } from "@/lib/ubigeo";

/**
 * Las libretas en PDF del HITO 4 (sección 4: "listos para impresión con
 * membrete, logo, listado consolidado de notas y firma de dirección").
 *
 * MEMBRETE DEL COLEGIO: logo, nombre oficial, dirección y ubicación
 * (Distrito, Provincia, Departamento), tal como se registraron en
 * /admin/colegios. MentorIA Math queda como marca al pie de cada página. Un
 * colegio sin logo (o sin datos) imprime lo que tenga; sin colegio, el
 * membrete vuelve a ser la marca de la plataforma.
 */

/** El colegio tal como se imprime en el membrete (el logo ya en PNG/JPG). */
export interface ColegioDelReporte {
  nombre: string;
  codigoModular: string | null;
  direccion: string | null;
  distrito: string | null;
  provincia: string | null;
  departamento: string | null;
  logo: LogoPdf | null;
}

const estilos = StyleSheet.create({
  pagina: { paddingTop: 36, paddingHorizontal: 36, paddingBottom: 60, fontSize: 10, fontFamily: "Helvetica" },
  membrete: { marginBottom: 16, borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: "#999", paddingBottom: 8 },
  membreteColegio: { flexDirection: "row", alignItems: "center", gap: 12 },
  logo: { width: 56, height: 56, objectFit: "contain" },
  datosColegio: { flexGrow: 1, flexShrink: 1 },
  nombreColegio: { fontSize: 15, fontWeight: 700 },
  lineaColegio: { fontSize: 9, color: "#444", marginTop: 2 },
  marca: { fontSize: 16, fontWeight: 700 },
  subtitulo: { fontSize: 11, color: "#555", marginTop: 2 },
  fecha: { fontSize: 9, color: "#888", marginTop: 4 },
  pie: {
    position: "absolute",
    bottom: 24,
    left: 36,
    right: 36,
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 0.5,
    borderTopStyle: "solid",
    borderTopColor: "#bbb",
    paddingTop: 5,
    fontSize: 8,
    color: "#777",
  },
  seccion: { marginTop: 18, marginBottom: 6, fontSize: 12, fontWeight: 700 },
  tabla: { display: "flex", width: "100%" },
  filaCabecera: { flexDirection: "row", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: "#333", paddingBottom: 4, marginBottom: 2 },
  fila: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomStyle: "solid", borderBottomColor: "#ddd", paddingVertical: 3 },
  celdaCabecera: { fontWeight: 700, fontSize: 9 },
  celda: { fontSize: 9 },
  firma: { marginTop: 48, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: "#333", width: 220, paddingTop: 4 },
  firmas: { marginTop: 56, flexDirection: "row", justifyContent: "space-between" },
  firmaBloque: { width: 220, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: "#333", paddingTop: 4, alignItems: "center" },
  firmaNombre: { fontSize: 10, fontWeight: 700, textAlign: "center" },
  firmaEtiqueta: { fontSize: 9, color: "#555", marginTop: 2, textAlign: "center" },
});

function Fila({ celdas, anchos, cabecera = false }: { celdas: (string | number)[]; anchos: number[]; cabecera?: boolean }) {
  return (
    <View style={cabecera ? estilos.filaCabecera : estilos.fila}>
      {celdas.map((c, i) => (
        <Text key={i} style={[cabecera ? estilos.celdaCabecera : estilos.celda, { width: `${anchos[i]}%` }]}>
          {String(c)}
        </Text>
      ))}
    </View>
  );
}

const fechaDeHoy = () => new Date().toLocaleDateString("es", { dateStyle: "long" });

function Membrete({ subtitulo, colegio }: { subtitulo: string; colegio: ColegioDelReporte | null }) {
  if (!colegio) {
    return (
      <View style={estilos.membrete}>
        <Text style={estilos.marca}>MentorIA Math</Text>
        <Text style={estilos.subtitulo}>{subtitulo}</Text>
        <Text style={estilos.fecha}>Generado el {fechaDeHoy()}</Text>
      </View>
    );
  }
  const ubicacion = textoUbicacion(colegio);
  return (
    <View style={estilos.membrete}>
      <View style={estilos.membreteColegio}>
        {colegio.logo && <Image style={estilos.logo} src={colegio.logo} />}
        <View style={estilos.datosColegio}>
          <Text style={estilos.nombreColegio}>{colegio.nombre}</Text>
          {colegio.direccion && <Text style={estilos.lineaColegio}>{colegio.direccion}</Text>}
          {ubicacion && <Text style={estilos.lineaColegio}>{ubicacion}</Text>}
          {colegio.codigoModular && <Text style={estilos.lineaColegio}>Código modular: {colegio.codigoModular}</Text>}
        </View>
      </View>
      <Text style={[estilos.subtitulo, { marginTop: 10 }]}>{subtitulo}</Text>
      <Text style={estilos.fecha}>Generado el {fechaDeHoy()}</Text>
    </View>
  );
}

/** La marca de la plataforma y la paginación, al pie de TODAS las páginas. */
function Pie() {
  return (
    <View style={estilos.pie} fixed>
      <Text>MentorIA Math · Plataforma de aprendizaje de matemáticas</Text>
      <Text render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
    </View>
  );
}

export async function pdfDocente(docenteNombre: string, aulas: readonly AulaDelReporte[], colegio: ColegioDelReporte | null = null): Promise<Buffer> {
  const anchos = [22, 22, 8, 8, 10, 10, 10, 10];
  const anchosTutoria = [12, 12, 10, 11, 13, 6, 6, 6, 7, 9, 8];
  const anchosHabilidades = [26, 26, 10, 10, 10, 9, 9];
  const doc = (
    <Document title={`Libreta de calificaciones — ${docenteNombre}`}>
      <Page size="A4" style={estilos.pagina}>
        <Membrete subtitulo={`Libreta de calificaciones — ${docenteNombre}`} colegio={colegio} />
        {aulas.length === 0 && <Text>Todavía no hay aulas creadas.</Text>}
        {aulas.map((a) => (
          <View key={a.id} wrap={false}>
            <Text style={estilos.seccion}>
              {a.grado}.º {a.seccion} — {a.nombre}
            </Text>
            <View style={estilos.tabla}>
              <Fila cabecera anchos={anchos} celdas={[...COLUMNAS_ALUMNO]} />
              {a.estudiantes.map((e) => (
                <Fila key={e.id} anchos={anchos} celdas={filaAlumno(a, e)} />
              ))}
              {a.estudiantes.length === 0 && <Text style={estilos.celda}>Sin alumnos matriculados todavía.</Text>}
            </View>
            {a.tutoria.length > 0 && (
              <View style={estilos.tabla}>
                <Text style={estilos.seccion}>Tutoría adaptativa</Text>
                <Fila cabecera anchos={anchosTutoria} celdas={[...COLUMNAS_TUTORIA]} />
                {a.tutoria.map((t, i) => (
                  <Fila key={i} anchos={anchosTutoria} celdas={filaTutoria(t)} />
                ))}
              </View>
            )}
            {a.habilidades.length > 0 && (
              <View style={estilos.tabla}>
                <Text style={estilos.seccion}>Habilidades</Text>
                <Fila cabecera anchos={anchosHabilidades} celdas={[...COLUMNAS_HABILIDADES]} />
                {a.habilidades.map((h, i) => (
                  <Fila key={i} anchos={anchosHabilidades} celdas={filaHabilidad(h)} />
                ))}
              </View>
            )}
          </View>
        ))}
        {/* Dos firmas, lado a lado: la del docente (con su nombre bajo la línea) y el visto bueno de dirección. */}
        <View style={estilos.firmas} wrap={false}>
          <View style={estilos.firmaBloque}>
            <Text style={estilos.firmaNombre}>{docenteNombre}</Text>
            <Text style={estilos.firmaEtiqueta}>Firma del Docente</Text>
          </View>
          <View style={estilos.firmaBloque}>
            <Text style={estilos.firmaNombre}>V.° B.° Dirección</Text>
            <Text style={estilos.firmaEtiqueta}>Firma y sello</Text>
          </View>
        </View>
        <Pie />
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}

export async function pdfDirector(nombreInstitucion: string, resumen: ResumenInstitucional, colegio: ColegioDelReporte | null = null): Promise<Buffer> {
  const anchosAulas = [34, 26, 10, 10, 10, 10];
  const anchosErrores = [30, 40, 15, 15];
  const doc = (
    <Document title={`Reporte institucional — ${nombreInstitucion}`}>
      <Page size="A4" style={estilos.pagina}>
        <Membrete subtitulo={colegio ? "Reporte institucional consolidado" : `Reporte institucional — ${nombreInstitucion}`} colegio={colegio} />

        <Text style={estilos.seccion}>Cifras macro</Text>
        <Text style={estilos.celda}>
          {resumen.totalDocentes} docente(s) · {resumen.totalAulas} aula(s) · {resumen.totalAlumnos} alumno(s)
        </Text>

        <Text style={estilos.seccion}>Aulas del colegio</Text>
        <View style={estilos.tabla}>
          <Fila
            cabecera
            anchos={anchosAulas}
            celdas={["Aula", "Docente", "Alumnos", "Tareas", "Entregas", "Rendimiento"]}
          />
          {resumen.aulas.map((a) => (
            <Fila
              key={a.id}
              anchos={anchosAulas}
              celdas={[
                `${a.grado}.º ${a.seccion} — ${a.nombre}`,
                a.docenteNombre,
                a.matriculas,
                a.tareasCreadas,
                a.tasaEntrega == null ? "Sin datos" : `${a.tasaEntrega}%`,
                a.tasaAciertos == null ? "Sin datos" : `${a.tasaAciertos}%`,
              ]}
            />
          ))}
        </View>

        <Text style={estilos.seccion}>Temas con mayor tasa de error</Text>
        <View style={estilos.tabla}>
          <Fila cabecera anchos={anchosErrores} celdas={["Tema", "Tipo de error", "Ocurrencias", "Peso"]} />
          {resumen.temasConMasErrores.map((d, i) => (
            <Fila key={i} anchos={anchosErrores} celdas={[d.tema, d.tipoError, d.ocurrencias, `${d.peso}%`]} />
          ))}
          {resumen.temasConMasErrores.length === 0 && <Text style={estilos.celda}>Aún no hay errores registrados.</Text>}
        </View>

        <View style={estilos.firma} wrap={false}>
          <Text>Firma de dirección</Text>
        </View>
        <Pie />
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
