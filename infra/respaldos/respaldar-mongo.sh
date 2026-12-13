#!/usr/bin/env bash
# Copia de seguridad cifrada de MongoDB (RNF09, HT-09).
#
# Genera una copia completa del servidor con `mongodump --archive --gzip --oplog` (consistente en
# un único instante sobre el conjunto de réplicas) y la cifra con age mientras se escribe: el
# texto claro nunca toca el disco. El resultado queda en
# $RESPALDOS_DIR/mongo-AAAAMMDDTHHMMSSZ.archive.gz.age (hora UTC).
#
# La copia es de TODO el servidor, no de una base: `--oplog` no admite `--db`, así que si la URI
# trae una base de datos en su camino (como la de la API, `.../edwar_motos?replicaSet=rs0`), el
# script la quita para tomar la copia completa. Si el usuario no es de la base `admin`, la URI debe
# llevar `authSource`. El usuario necesita permiso de copia sobre todo el servidor (rol `backup`).
#
# Variables obligatorias:
#   MONGODB_URI             Conexión del servidor que se copia (la misma de la API).
#   RESPALDOS_DIR           Carpeta donde queda la copia. Debe existir y poder escribirse.
#   RESPALDOS_DESTINATARIO  Clave pública de age (age1...) que puede descifrar la copia.
#
# Termina con código 0 si la copia quedó lista y con 1 si algo falló; en ese caso no deja ningún
# archivo (ni definitivo ni temporal). Ver infra/respaldos/README.md.

set -euo pipefail
umask 077

NOMBRE_SCRIPT="respaldar-mongo"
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

# Quita de un texto la contraseña de MONGODB_URI, si la tiene, antes de mostrarlo.
redactar() {
    local texto="$1" clave=""
    if [[ "${MONGODB_URI}" =~ ^mongodb(\+srv)?://[^:/@]+:([^@]+)@ ]]; then
        clave="${BASH_REMATCH[2]}"
    fi
    if [ -n "${clave}" ]; then
        texto="${texto//"${clave}"/***}"
    fi
    printf '%s' "${texto}"
}

# 1. Variables obligatorias: se nombran todas las que falten, antes de abrir ninguna conexión.
faltan=()
for variable in MONGODB_URI RESPALDOS_DIR RESPALDOS_DESTINATARIO; do
    [ -n "${!variable:-}" ] || faltan+=("${variable}")
done
if [ "${#faltan[@]}" -gt 0 ]; then
    fallar "falta la variable ${faltan[*]}"
fi

# 2. Destinatario válido: cifrar una entrada vacía lo comprueba sin conectarse a nada y sin
#    mostrar el valor recibido (age lo repetiría en su mensaje).
if ! age -r "${RESPALDOS_DESTINATARIO}" </dev/null >/dev/null 2>&1; then
    fallar "RESPALDOS_DESTINATARIO no es una clave pública de age válida"
fi

# 3. Carpeta de destino.
if [ ! -d "${RESPALDOS_DIR}" ] || [ ! -w "${RESPALDOS_DIR}" ]; then
    fallar "RESPALDOS_DIR no existe o no se puede escribir en ella"
fi

# 4. URI del servidor completo, sin base de datos en el camino y con tiempos límite.
if [[ "${MONGODB_URI}" =~ ^(mongodb(\+srv)?://[^/?]*)(/[^?]*)?(\?(.*))?$ ]]; then
    # Se descartan los tiempos límite que ya traiga la URI: los fija este script, y repetirlos
    # dejaría al driver con dos valores para el mismo parámetro.
    consulta=""
    IFS='&' read -ra parametros <<< "${BASH_REMATCH[5]}"
    for parametro in "${parametros[@]}"; do
        case "${parametro}" in
            connectTimeoutMS=*|serverSelectionTimeoutMS=*|'') ;;
            *) consulta="${consulta:+${consulta}&}${parametro}" ;;
        esac
    done
    uri_servidor="${BASH_REMATCH[1]}/?${consulta:+${consulta}&}connectTimeoutMS=10000&serverSelectionTimeoutMS=10000"
else
    fallar "MONGODB_URI no es una URI de MongoDB (mongodb:// o mongodb+srv://)"
fi

# 5. Conexión, con tiempo límite.
if ! error_conexion="$(timeout 30 mongosh "${uri_servidor}" --quiet \
    --eval 'db.runCommand({ ping: 1 }).ok' 2>&1 >/dev/null)"; then
    fallar "no se pudo conectar a MongoDB con MONGODB_URI: $(redactar "${error_conexion}")"
fi

# 6. Copia cifrada a un archivo temporal, que solo se renombra si todo salió bien.
fecha="$(date -u +%Y%m%dT%H%M%SZ)"
archivo_final="${RESPALDOS_DIR%/}/mongo-${fecha}.archive.gz.age"
[ ! -e "${archivo_final}" ] || fallar "ya existe ${archivo_final}; no se sobrescribe"

CARPETA_TEMPORAL="$(mktemp -d)"
# Nombre único (dos ejecuciones simultáneas no comparten temporal); mktemp lo crea con modo 600.
ARCHIVO_TEMPORAL="$(mktemp -- "${RESPALDOS_DIR%/}/mongo-XXXXXX.tmp")"

if ! mongodump --uri="${uri_servidor}" --archive --gzip --oplog \
    2>"${CARPETA_TEMPORAL}/errores" |
    age -r "${RESPALDOS_DESTINATARIO}" -o "${ARCHIVO_TEMPORAL}"; then
    fallar "la copia falló: $(redactar "$(tail -n 20 "${CARPETA_TEMPORAL}/errores")")"
fi

# 7. Comprobación: el archivo tiene la cabecera de age y no está vacío. El servidor no tiene la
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
