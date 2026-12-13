#!/usr/bin/env bash
# Restauración de una copia cifrada de MongoDB (RNF09, HT-09).
#
# Uso: restaurar-mongo.sh RUTA_DE_LA_COPIA.archive.gz.age
#
# Descifra la copia con la clave privada de age y la restaura con
# `mongorestore --archive --gzip --oplogReplay` sobre un servidor SIN datos de usuario. Nunca borra
# ni sobrescribe (no usa `--drop`): si el servidor de destino ya tiene bases de datos propias, se
# niega. Antes de escribir, lee la copia entera para comprobar que se descifra y que no está
# dañada, de modo que una clave equivocada, un archivo truncado o uno que no es una copia no dejan
# datos a medias.
#
# La restauración es del servidor COMPLETO: `--oplogReplay` no admite `--db`, `--nsInclude` ni
# `--nsFrom`/`--nsTo`, así que no se puede redirigir a otra base de un servidor que ya tenga datos.
# Para recuperar una sola colección hay que restaurar en un servidor aparte y exportar de ahí.
#
# Variables obligatorias:
#   RESTAURAR_MONGODB_URI  Conexión del servidor de destino, que debe existir y no tener datos de
#                          usuario. No es MONGODB_URI a propósito: una restauración no hereda por
#                          descuido la conexión de producción. Si la URI trae una base de datos en
#                          su camino, se ignora.
#   RESTAURAR_IDENTIDAD    Ruta del archivo con la clave privada de age (AGE-SECRET-KEY-...).
#
# Termina con código 0 si la restauración se completó y con 1 si algo falló. Ver
# infra/respaldos/README.md.

set -euo pipefail

NOMBRE_SCRIPT="restaurar-mongo"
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

# Quita de un texto la contraseña de RESTAURAR_MONGODB_URI, si la tiene, antes de mostrarlo.
redactar() {
    local texto="$1" clave=""
    if [[ "${RESTAURAR_MONGODB_URI}" =~ ^mongodb(\+srv)?://[^:/@]+:([^@]+)@ ]]; then
        clave="${BASH_REMATCH[2]}"
    fi
    if [ -n "${clave}" ]; then
        texto="${texto//"${clave}"/***}"
    fi
    printf '%s' "${texto}"
}

# 1. Variables y argumento obligatorios, antes de tocar nada.
faltan=()
for variable in RESTAURAR_MONGODB_URI RESTAURAR_IDENTIDAD; do
    [ -n "${!variable:-}" ] || faltan+=("${variable}")
done
if [ "${#faltan[@]}" -gt 0 ]; then
    fallar "falta la variable ${faltan[*]}"
fi
[ "$#" -eq 1 ] && [ -n "$1" ] || fallar "uso: restaurar-mongo.sh RUTA_DE_LA_COPIA.archive.gz.age"
COPIA="$1"

# 2. La clave privada y la copia existen y se pueden leer. No se muestra el contenido de la clave.
[ -f "${RESTAURAR_IDENTIDAD}" ] && [ -r "${RESTAURAR_IDENTIDAD}" ] ||
    fallar "RESTAURAR_IDENTIDAD no apunta a un archivo legible"
[ -f "${COPIA}" ] && [ -r "${COPIA}" ] || fallar "la copia no existe o no se puede leer: ${COPIA}"

# 3. URI del servidor sin base de datos en el camino y con tiempos límite.
if [[ "${RESTAURAR_MONGODB_URI}" =~ ^(mongodb(\+srv)?://[^/?]*)(/[^?]*)?(\?(.*))?$ ]]; then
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
    fallar "RESTAURAR_MONGODB_URI no es una URI de MongoDB (mongodb:// o mongodb+srv://)"
fi

# 4. Conexión al destino, con tiempo límite.
if ! error_conexion="$(timeout 30 mongosh "${uri_servidor}" --quiet \
    --eval 'db.runCommand({ ping: 1 }).ok' 2>&1 >/dev/null)"; then
    fallar "no se pudo conectar a MongoDB con RESTAURAR_MONGODB_URI: $(redactar "${error_conexion}")"
fi

# 5. El destino no debe tener bases de datos de usuario (todas menos admin, local y config).
bases="$(timeout 30 mongosh "${uri_servidor}" --quiet --eval "
    db.adminCommand({ listDatabases: 1, nameOnly: true }).databases
        .filter((base) => !['admin', 'local', 'config'].includes(base.name)).length" 2>/dev/null)" ||
    fallar "no se pudo comprobar si el servidor de destino está vacío"
if [ "${bases}" != "0" ]; then
    fallar "el servidor de destino ya tiene ${bases} base(s) de datos: no se restaura sobre datos existentes"
fi

# 6. Primera lectura, sin escribir nada en el destino: la copia se descifra completa y su
#    contenido gzip está íntegro. Así, una clave equivocada, un archivo que no es de age, uno
#    truncado o uno que no es una copia fallan aquí y el destino queda intacto.
CARPETA_TEMPORAL="$(mktemp -d)"
set +e
age --decrypt --identity "${RESTAURAR_IDENTIDAD}" -- "${COPIA}" 2>"${CARPETA_TEMPORAL}/errores-age" |
    gzip --test 2>/dev/null
estados=("${PIPESTATUS[@]}")
set -e
if [ "${estados[0]}" -ne 0 ]; then
    fallar "no se pudo descifrar la copia: la clave privada no corresponde, el archivo no está cifrado con age o está truncado"
fi
if [ "${estados[1]}" -ne 0 ]; then
    fallar "la copia está dañada o no es una copia de MongoDB"
fi

# 7. Segunda lectura: descifrar y restaurar.
set +e
age --decrypt --identity "${RESTAURAR_IDENTIDAD}" -- "${COPIA}" 2>"${CARPETA_TEMPORAL}/errores-age" |
    mongorestore --uri="${uri_servidor}" --archive --gzip --oplogReplay \
        2>"${CARPETA_TEMPORAL}/errores-restore"
estados=("${PIPESTATUS[@]}")
set -e
if [ "${estados[0]}" -ne 0 ]; then
    fallar "no se pudo descifrar la copia durante la restauración"
fi
if [ "${estados[1]}" -ne 0 ]; then
    fallar "mongorestore falló; el destino puede tener datos parciales y debe vaciarse antes de reintentar: $(redactar "$(tail -n 20 "${CARPETA_TEMPORAL}/errores-restore")")"
fi

echo "Restauración completa en el servidor de destino."
