#!/usr/bin/env bash
# Copia de seguridad cifrada de PostgreSQL (RNF09, HT-09).
#
# Genera una copia completa con `pg_dump --format=custom` y la cifra con age mientras se escribe:
# el texto claro nunca toca el disco. El resultado queda en
# $RESPALDOS_DIR/postgres-AAAAMMDDTHHMMSSZ.dump.age (hora UTC).
#
# Variables obligatorias:
#   DATABASE_URL            Conexión de la base que se copia (la misma de la API).
#   RESPALDOS_DIR           Carpeta donde queda la copia. Debe existir y poder escribirse.
#   RESPALDOS_DESTINATARIO  Clave pública de age (age1...) que puede descifrar la copia.
#
# Termina con código 0 si la copia quedó lista y con 1 si algo falló; en ese caso no deja ningún
# archivo (ni definitivo ni temporal). Ver infra/respaldos/README.md.

set -euo pipefail
umask 077

NOMBRE_SCRIPT="respaldar-postgres"
CARPETA_TEMPORAL=""
ARCHIVO_TEMPORAL=""

# Imprime un mensaje de error y termina con código 1.
fallar() {
    echo "${NOMBRE_SCRIPT}: $*" >&2
    exit 1
}

# Borra lo que haya quedado a medias. Se ejecuta siempre al salir, con éxito o con error.
limpiar() {
    [ -z "${ARCHIVO_TEMPORAL}" ] || rm -f -- "${ARCHIVO_TEMPORAL}"
    [ -z "${CARPETA_TEMPORAL}" ] || rm -rf -- "${CARPETA_TEMPORAL}"
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Quita de un texto la contraseña de DATABASE_URL, si la tiene, antes de mostrarlo.
redactar() {
    local texto="$1" clave=""
    if [[ "${DATABASE_URL}" =~ ^[a-zA-Z+]+://[^:/@]+:([^@]+)@ ]]; then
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

# 1. Variables obligatorias: se nombran todas las que falten, antes de abrir ninguna conexión.
faltan=()
for variable in DATABASE_URL RESPALDOS_DIR RESPALDOS_DESTINATARIO; do
    [ -n "${!variable:-}" ] || faltan+=("${variable}")
done
if [ "${#faltan[@]}" -gt 0 ]; then
    fallar "falta la variable ${faltan[*]}"
fi
URL_CONEXION="$(quitar_parametro_schema "${DATABASE_URL}")"

# 2. Destinatario válido: cifrar una entrada vacía lo comprueba sin conectarse a nada y sin
#    mostrar el valor recibido (age lo repetiría en su mensaje).
if ! age -r "${RESPALDOS_DESTINATARIO}" </dev/null >/dev/null 2>&1; then
    fallar "RESPALDOS_DESTINATARIO no es una clave pública de age válida"
fi

# 3. Carpeta de destino.
if [ ! -d "${RESPALDOS_DIR}" ] || [ ! -w "${RESPALDOS_DIR}" ]; then
    fallar "RESPALDOS_DIR no existe o no se puede escribir en ella"
fi

# 4. Conexión, con tiempo límite.
if ! error_conexion="$(PGCONNECT_TIMEOUT=10 psql --no-password --quiet --tuples-only \
    --dbname="${URL_CONEXION}" --command='SELECT 1' 2>&1 >/dev/null)"; then
    fallar "no se pudo conectar a PostgreSQL con DATABASE_URL: $(redactar "${error_conexion}")"
fi

# 5. Copia cifrada a un archivo temporal, que solo se renombra si todo salió bien.
fecha="$(date -u +%Y%m%dT%H%M%SZ)"
archivo_final="${RESPALDOS_DIR%/}/postgres-${fecha}.dump.age"
[ ! -e "${archivo_final}" ] || fallar "ya existe ${archivo_final}; no se sobrescribe"

CARPETA_TEMPORAL="$(mktemp -d)"
# Nombre único (dos ejecuciones simultáneas no comparten temporal); mktemp lo crea con modo 600.
ARCHIVO_TEMPORAL="$(mktemp -- "${RESPALDOS_DIR%/}/postgres-XXXXXX.tmp")"

if ! PGCONNECT_TIMEOUT=10 pg_dump --no-password --format=custom --dbname="${URL_CONEXION}" \
    2>"${CARPETA_TEMPORAL}/errores" |
    age -r "${RESPALDOS_DESTINATARIO}" -o "${ARCHIVO_TEMPORAL}"; then
    fallar "la copia falló: $(redactar "$(cat "${CARPETA_TEMPORAL}/errores")")"
fi

# 6. Comprobación: el archivo tiene la cabecera de age y no está vacío. El servidor no tiene la
#    clave privada, así que no puede abrirlo; la garantía del contenido es la prueba de restauración.
if [ ! -s "${ARCHIVO_TEMPORAL}" ] || [ "$(head -c 21 -- "${ARCHIVO_TEMPORAL}")" != "age-encryption.org/v1" ]; then
    fallar "el archivo cifrado quedó vacío o sin la cabecera de age"
fi

[ ! -e "${archivo_final}" ] || fallar "ya existe ${archivo_final}; no se sobrescribe"
# -n: si otra ejecución creó el archivo final entretanto, no lo sobrescribe y el temporal sigue ahí.
mv -n -- "${ARCHIVO_TEMPORAL}" "${archivo_final}"
[ ! -e "${ARCHIVO_TEMPORAL}" ] || fallar "ya existe ${archivo_final}; no se sobrescribe"
ARCHIVO_TEMPORAL=""

echo "Copia creada: ${archivo_final}"
