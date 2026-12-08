"""T5 — comprobaciones estáticas del borrador de migración (sin base de datos).

Garantizan que la propuesta A sigue siendo lo que dice ESQUEMA_BD_T5.md:
aditiva, no destructiva y NO incorporada todavía al historial ejecutable de
Prisma (que `vercel-build` aplica solo con `prisma migrate deploy`).
"""

from __future__ import annotations

import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
BORRADOR = RAIZ / "ingesta" / "bd_t5" / "A_paquetes_curriculares.sql"
DIFF = RAIZ / "ingesta" / "bd_t5" / "A_schema_prisma.diff"
ESQUEMA = RAIZ / "prisma" / "schema.prisma"
MIGRACIONES = RAIZ / "prisma" / "migrations"


def sentencias(sql: str) -> list[str]:
    sin_comentarios = "\n".join(l.split("--", 1)[0] for l in sql.splitlines())
    return [" ".join(s.split()) for s in sin_comentarios.split(";") if s.strip()]


def tablas_existentes() -> set[str]:
    tablas = set()
    for archivo in MIGRACIONES.glob("*/migration.sql"):
        tablas |= set(re.findall(r'CREATE TABLE "([a-z_]+)"', archivo.read_text(encoding="utf-8")))
    return tablas


def test_el_borrador_no_esta_en_el_historial_ejecutable():
    assert BORRADOR.exists() and DIFF.exists()
    assert MIGRACIONES not in BORRADOR.parents
    for archivo in MIGRACIONES.glob("*/migration.sql"):
        assert "paquetes_curriculares" not in archivo.read_text(encoding="utf-8"), archivo.parent.name
    esquema = ESQUEMA.read_text(encoding="utf-8")
    for nombre in ("PaqueteCurricular", "EstadoPaquete", "paqueteId", "capacidadCneb"):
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
    assert "paquetes_curriculares" not in existentes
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
            assert 'ON "paquetes_curriculares"' in s, s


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
    bloque = anadido.split("model PaqueteCurricular", 1)[1]
    campos = re.findall(r"^\s{2}(\w+)\s+(?!PaqueteCurricular|Usuario|NodoConocimiento|Ejercicio|Procedimiento)[A-Z]\w*",
                        bloque, re.MULTILINE)
    assert len(campos) >= 15
    tabla = sql.split('CREATE TABLE "paquetes_curriculares"', 1)[1].split(");", 1)[0]
    for campo in campos:
        assert f'"{campo}"' in tabla, campo
