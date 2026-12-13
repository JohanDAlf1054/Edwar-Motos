#!/usr/bin/env bash
# Restauración de una copia cifrada de PostgreSQL (RNF09, HT-09).
#
# Uso: restaurar-postgres.sh RUTA_DE_LA_COPIA.dump.age
#
# Descifra la copia con la clave privada de age y la restaura con `pg_restore` sobre una base
# VACÍA, en una sola transacción: si algo falla, el destino queda como estaba. Nunca borra ni
# sobrescribe: si el destino ya tiene tablas, se niega.
#
# Variables obligatorias:
#   RESTAURAR_DATABASE_URL  Conexión de la base de destino, que debe existir y estar vacía. No es
#                           DATABASE_URL a propósito: una restauración no hereda por descuido la
#                           conexión de producción.
#   RESTAURAR_IDENTIDAD     Ruta del archivo con la clave privada de age (AGE-SECRET-KEY-...).
#
# Termina con código 0 si la restauración se completó y con 1 si algo falló. Ver
# infra/respaldos/README.md.

set -euo pipefail

NOMBRE_SCRIPT="restaurar-postgres"
CARPETA_TEMPORAL=""

# Imprime un mensaje de error y termina con código 1.
fallar() {
    echo "${NOMBRE_SCRIPT}: $*" >&2
    exit 1
}

limpiar() {
    [ -z "${CARPETA_TEMPORAL}" ] || rm -rf -- "${CARPETA_TEMPORAL}"
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Quita de un texto la contraseña de RESTAURAR_DATABASE_URL, si la tiene, antes de mostrarlo.
redactar() {
    local texto="$1" clave=""
    if [[ "${RESTAURAR_DATABASE_URL}" =~ ^[a-zA-Z+]+://[^:/@]+:([^@]+)@ ]]; then
        clave="${BASH_REMATCH[1]}"
    fi
    if [ -n "${clave}" ]; then
        texto="${texto//"${clave}"/***}"
    fi
    printf '%s' "${texto}"
}

# Quita el parámetro `schema` de una URL de PostgreSQL. Prisma lo usa y libpq (`psql`, `pg_dump`,
# `pg_restore`) lo rechaza; una URL sin parámetros, o en formato clave=valor, queda igual.
quitar_parametro_schema() {
    local url="$1" base consulta resto="" parametro
    local -a partes
    if [[ "${url}" != *\?* ]]; then
        printf '%s' "${url}"
        return
    fi
    base="${url%%\?*}"
    consulta="${url#*\?}"
    IFS='&' read -ra partes <<< "${consulta}"
    for parametro in "${partes[@]}"; do
        case "${parametro}" in
            schema=*|'') ;;
            *) resto="${resto:+${resto}&}${parametro}" ;;
        esac
    done
    printf '%s' "${base}${resto:+?${resto}}"
}

# 1. Variables y argumento obligatorios, antes de tocar nada.
faltan=()
for variable in RESTAURAR_DATABASE_URL RESTAURAR_IDENTIDAD; do
    [ -n "${!variable:-}" ] || faltan+=("${variable}")
done
if [ "${#faltan[@]}" -gt 0 ]; then
    fallar "falta la variable ${faltan[*]}"
fi
[ "$#" -eq 1 ] && [ -n "$1" ] || fallar "uso: restaurar-postgres.sh RUTA_DE_LA_COPIA.dump.age"
COPIA="$1"
URL_CONEXION="$(quitar_parametro_schema "${RESTAURAR_DATABASE_URL}")"

# 2. La clave privada y la copia existen y se pueden leer. No se muestra el contenido de la clave.
[ -f "${RESTAURAR_IDENTIDAD}" ] && [ -r "${RESTAURAR_IDENTIDAD}" ] ||
    fallar "RESTAURAR_IDENTIDAD no apunta a un archivo legible"
[ -f "${COPIA}" ] && [ -r "${COPIA}" ] || fallar "la copia no existe o no se puede leer: ${COPIA}"

# 3. Conexión al destino, con tiempo límite.
if ! error_conexion="$(PGCONNECT_TIMEOUT=10 psql --no-password --quiet --tuples-only \
    --dbname="${URL_CONEXION}" --command='SELECT 1' 2>&1 >/dev/null)"; then
    fallar "no se pudo conectar a PostgreSQL con RESTAURAR_DATABASE_URL: $(redactar "${error_conexion}")"
fi

# 4. El destino debe estar vacío: ninguna tabla, vista ni tabla externa fuera de los esquemas del sistema.
objetos="$(PGCONNECT_TIMEOUT=10 psql --no-password --quiet --tuples-only --no-align \
    --dbname="${URL_CONEXION}" --command="
        SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_toast'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f')" 2>/dev/null)" ||
    fallar "no se pudo comprobar si la base de destino está vacía"
if [ "${objetos}" != "0" ]; then
    fallar "la base de destino no está vacía (${objetos} tablas o vistas): no se restaura sobre datos existentes"
fi

# 5. Descifrar y restaurar en una sola transacción. age no emite nada si no puede descifrar, así
#    que con una clave equivocada o un archivo que no es de age pg_restore no recibe datos.
CARPETA_TEMPORAL="$(mktemp -d)"
set +e
age --decrypt --identity "${RESTAURAR_IDENTIDAD}" -- "${COPIA}" 2>"${CARPETA_TEMPORAL}/errores-age" |
    PGCONNECT_TIMEOUT=10 pg_restore --no-password --no-owner --exit-on-error --single-transaction \
        --dbname="${URL_CONEXION}" 2>"${CARPETA_TEMPORAL}/errores-restore"
estados=("${PIPESTATUS[@]}")
set -e

if [ "${estados[0]}" -ne 0 ]; then
    fallar "no se pudo descifrar la copia: la clave privada no corresponde o el archivo no está cifrado con age"
fi
if [ "${estados[1]}" -ne 0 ]; then
    fallar "pg_restore falló y no se aplicó nada: $(redactar "$(cat "${CARPETA_TEMPORAL}/errores-restore")")"
fi

echo "Restauración completa en la base de destino."
