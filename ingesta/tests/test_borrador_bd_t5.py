"""T5 — comprobaciones estáticas del borrador de migración (sin base de datos).

Garantizan que la propuesta A sigue siendo lo que dice ESQUEMA_BD_T5.md:
aditiva, no destructiva y NO incorporada todavía al historial ejecutable de
Prisma (que `vercel-build` aplica solo con `prisma migrate deploy`).

Desde T6 el borrador incluye controles de acceso para la tabla NUEVA (RLS sin
políticas y REVOKE a `anon`/`authenticated` en un bloque `DO` que comprueba
que el rol existe). Se admiten EXACTAMENTE esas sentencias y sólo sobre las
tablas NUEVAS (`paquetes_curriculares` y, desde T6.1, la de pertenencia
`paquete_curricular_ejercicios`); GRANT, POLICY, DISABLE y cualquier otra cosa
siguen prohibidos (ver `test_controles_de_acceso_solo_sobre_la_tabla_nueva`).
"""

from __future__ import annotations

import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
BORRADOR = RAIZ / "ingesta" / "bd_t5" / "A_paquetes_curriculares.sql"
DIFF = RAIZ / "ingesta" / "bd_t5" / "A_schema_prisma.diff"
ESQUEMA = RAIZ / "prisma" / "schema.prisma"
MIGRACIONES = RAIZ / "prisma" / "migrations"
TABLAS_NUEVAS = ("paquetes_curriculares", "paquete_curricular_ejercicios")


_BLOQUE_DO = re.compile(r"\bDO \$\$(.*?)\$\$;", re.DOTALL)
_REVOKE_PERMITIDO = re.compile(
    r"""^EXECUTE 'REVOKE ALL ON TABLE "(paquetes_curriculares|paquete_curricular_ejercicios)" FROM (anon|authenticated)'$"""
)


def _sin_comentarios(sql: str) -> str:
    return "\n".join(l.split("--", 1)[0] for l in sql.splitlines())


def bloques_do(sql: str) -> list[str]:
    return _BLOQUE_DO.findall(_sin_comentarios(sql))


def sentencias(sql: str) -> list[str]:
    """Sentencias SQL fuera de los bloques `DO` (que se comprueban aparte)."""
    sin_do = _BLOQUE_DO.sub("", _sin_comentarios(sql))
    return [" ".join(s.split()) for s in sin_do.split(";") if s.strip()]


def tablas_existentes() -> set[str]:
    tablas = set()
    for archivo in MIGRACIONES.glob("*/migration.sql"):
        tablas |= set(re.findall(r'CREATE TABLE "([a-z_]+)"', archivo.read_text(encoding="utf-8")))
    return tablas


def test_el_borrador_no_esta_en_el_historial_ejecutable():
    assert BORRADOR.exists() and DIFF.exists()
    assert MIGRACIONES not in BORRADOR.parents
    for archivo in MIGRACIONES.glob("*/migration.sql"):
        for tabla in TABLAS_NUEVAS:
            assert tabla not in archivo.read_text(encoding="utf-8"), archivo.parent.name
    esquema = ESQUEMA.read_text(encoding="utf-8")
    for nombre in ("PaqueteCurricular", "EstadoPaquete", "paqueteId", "capacidadCneb", "PaqueteEjercicio", "AccionEjercicioPaquete"):
        assert nombre not in esquema, f"{nombre} ya está en schema.prisma sin su migración"


def test_el_borrador_no_tiene_sql_destructivo():
    prohibido = re.compile(
        r"\b(DROP|DELETE|TRUNCATE|UPDATE\s+\"|RENAME|ALTER\s+COLUMN|SET\s+NOT\s+NULL|ADD\s+VALUE|"
        r"CREATE\s+(OR\s+REPLACE\s+)?(TRIGGER|FUNCTION|RULE|POLICY)|GRANT|REVOKE|DISABLE|INSERT|COPY)\b",
        re.IGNORECASE,
    )
    accion_fk = re.compile(r"\bON (DELETE|UPDATE) (RESTRICT|CASCADE|SET NULL|NO ACTION)\b")
    for s in sentencias(BORRADOR.read_text(encoding="utf-8")):
        assert not prohibido.search(accion_fk.sub("", s)), s
        # Borrar un paquete nunca puede arrastrar contenido: RESTRICT, no CASCADE.
        if 'FOREIGN KEY ("paqueteId")' in s:
            assert "ON DELETE RESTRICT" in s, s


def test_solo_columnas_nulas_y_fk_nuevas_en_tablas_existentes():
    existentes = tablas_existentes()
    assert {"ejercicios", "procedimientos", "nodos_conocimiento", "usuarios"} <= existentes
    assert not set(TABLAS_NUEVAS) & existentes
    for s in sentencias(BORRADOR.read_text(encoding="utf-8")):
        m = re.match(r'ALTER TABLE "([a-z_]+)" (.*)', s)
        if not m or m.group(1) not in existentes:
            continue
        cuerpo = m.group(2)
        for parte in re.split(r",\s*(?=ADD )", cuerpo):
            columna = re.match(r'ADD COLUMN "(\w+)" (.*)', parte)
            if columna:
                assert columna.group(1) in {"paqueteId", "capacidadCneb"}, parte
                assert "NOT NULL" not in columna.group(2) and "DEFAULT" not in columna.group(2), parte
                continue
            fk = re.match(r'ADD CONSTRAINT "\w+" FOREIGN KEY \("paqueteId"\) REFERENCES "paquetes_curriculares"', parte)
            assert fk, f"ALTER no aditivo sobre {m.group(1)}: {parte}"


def test_los_indices_unicos_solo_tocan_la_tabla_nueva():
    for s in sentencias(BORRADOR.read_text(encoding="utf-8")):
        if s.upper().startswith("CREATE UNIQUE INDEX"):
            assert any(f'ON "{t}"' in s for t in TABLAS_NUEVAS), s


def test_el_diff_del_esquema_solo_anade():
    lineas = DIFF.read_text(encoding="utf-8").splitlines()
    assert lineas[0] == "--- a/prisma/schema.prisma" and lineas[1] == "+++ b/prisma/schema.prisma"
    quitadas = [l for l in lineas[2:] if l.startswith("-")]
    assert quitadas == [], quitadas
    anadido = "\n".join(l[1:] for l in lineas if l.startswith("+"))
    for nombre in ("model PaqueteCurricular", "enum EstadoPaquete", "paqueteId", "capacidadCneb", "onDelete: Restrict"):
        assert nombre in anadido


def test_sql_y_esquema_describen_las_mismas_columnas():
    sql = BORRADOR.read_text(encoding="utf-8")
    anadido = "\n".join(l[1:] for l in DIFF.read_text(encoding="utf-8").splitlines() if l.startswith("+"))
    bloque = anadido.split("model PaqueteCurricular", 1)[1].split("\n}", 1)[0]
    campos = re.findall(r"^\s{2}(\w+)\s+(?!PaqueteCurricular|PaqueteEjercicio|Usuario|NodoConocimiento|Ejercicio|Procedimiento)[A-Z]\w*",
                        bloque, re.MULTILINE)
    assert len(campos) >= 15
    tabla = sql.split('CREATE TABLE "paquetes_curriculares"', 1)[1].split(");", 1)[0]
    for campo in campos:
        assert f'"{campo}"' in tabla, campo


def test_controles_de_acceso_solo_sobre_la_tabla_nueva():
    sql = BORRADOR.read_text(encoding="utf-8")
    existentes = tablas_existentes()
    rls = [s for s in sentencias(sql) if "ROW LEVEL SECURITY" in s.upper()]
    assert rls == [f'ALTER TABLE "{t}" ENABLE ROW LEVEL SECURITY' for t in TABLAS_NUEVAS], rls
    for t in existentes:
        assert f'ALTER TABLE "{t}" ENABLE ROW LEVEL SECURITY' not in sql
    bloques = bloques_do(sql)
    assert len(bloques) == 1, bloques
    revocados = []
    for linea in (" ".join(l.split()) for l in bloques[0].splitlines()):
        if not linea or linea in {"BEGIN", "END IF;", "END"}:
            continue
        if linea.startswith("IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '") and linea.endswith("') THEN"):
            continue
        m = _REVOKE_PERMITIDO.match(linea.rstrip(";"))
        assert m, f"sentencia no admitida en el bloque DO: {linea}"
        revocados.append((m.group(1), m.group(2)))
    assert sorted(revocados) == sorted((t, r) for t in TABLAS_NUEVAS for r in ("anon", "authenticated"))
    assert not re.search(r"\b(GRANT|POLICY|DISABLE|BYPASSRLS|SECURITY DEFINER)\b", _sin_comentarios(sql), re.IGNORECASE)


def test_versiones_e_identidad_t6():
    sentencias_sql = sentencias(BORRADOR.read_text(encoding="utf-8"))
    unicos = {s.split('"')[1]: s for s in sentencias_sql if s.upper().startswith("CREATE UNIQUE INDEX")}
    assert unicos["paquetes_curriculares_vigente_unico"].endswith('("capituloId", "competenciaId") WHERE "vigente"')
    assert "WHERE \"estado\" = 'IMPORTADO'" in unicos["paquetes_curriculares_version_unica"]
    completo = next(s for s in sentencias_sql if "importado_completo" in s)
    for campo in ("capituloId", "competenciaId", "version", "tema"):
        assert f'"{campo}" IS NOT NULL' in completo, campo


def test_pertenencia_de_ejercicios_t6_1():
    """B6: la pertenencia es una tabla NUEVA; `ejercicios_maestro_unico` no se toca."""
    sql = BORRADOR.read_text(encoding="utf-8")
    sentencias_sql = sentencias(sql)
    assert "ejercicios_maestro_unico" not in _sin_comentarios(sql)
    tabla = sql.split('CREATE TABLE "paquete_curricular_ejercicios"', 1)[1].split(");", 1)[0]
    for campo in ("paqueteId", "ejercicioId", "ruta", "accion", "versionEjercicio", "contenido"):
        assert f'"{campo}"' in tabla, campo
    fks = [s for s in sentencias_sql if s.startswith('ALTER TABLE "paquete_curricular_ejercicios" ADD CONSTRAINT') and "FOREIGN KEY" in s]
    assert any('FOREIGN KEY ("paqueteId")' in s and "ON DELETE RESTRICT" in s for s in fks), fks
    # Borrar un ejercicio no borra la historia: la copia de `contenido` queda.
    assert any('FOREIGN KEY ("ejercicioId") REFERENCES "ejercicios"("id") ON DELETE SET NULL' in s for s in fks), fks
    unicos = [s for s in sentencias_sql if s.upper().startswith("CREATE UNIQUE INDEX") and "paquete_curricular_ejercicios" in s]
    assert any(s.endswith('("paqueteId", "ruta")') for s in unicos), unicos
    assert any(s.endswith('("paqueteId", "ejercicioId")') for s in unicos), unicos


def test_origen_del_capitulo_d2():
    """D2 (Virrey): id oficial o clave derivada `der.…`, y la base lo distingue."""
    sql = BORRADOR.read_text(encoding="utf-8")
    sentencias_sql = sentencias(sql)
    assert "CREATE TYPE \"OrigenCapitulo\" AS ENUM ('CATALOGO', 'DERIVADA')" in sentencias_sql
    tabla = sql.split('CREATE TABLE "paquetes_curriculares"', 1)[1].split(");", 1)[0]
    assert '"origenCapitulo" "OrigenCapitulo",' in tabla
    completo = next(s for s in sentencias_sql if "importado_completo" in s)
    assert '"origenCapitulo" IS NOT NULL' in completo
    origen = next(s for s in sentencias_sql if "paquetes_curriculares_origen_capitulo" in s)
    assert "left(lower(\"capituloId\"), 4) = 'der.'" in origen
    assert "(\"origenCapitulo\" = 'DERIVADA')" in origen
    diff = DIFF.read_text(encoding="utf-8")
    assert "+enum OrigenCapitulo {" in diff and "+  origenCapitulo  OrigenCapitulo?" in diff
