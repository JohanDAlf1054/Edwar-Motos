# Copias de seguridad y restauración (RNF09, HT-09)

Scripts para copiar y restaurar las dos bases de datos del sistema. **Las copias quedan siempre cifradas** con [age](https://github.com/FiloSottile/age) y una clave pública: el servidor que toma la copia solo conoce la clave pública y no puede leer sus propias copias.

Estos scripts son lo único de HT-09 que se desarrolla en el repositorio. La imagen del contenedor `respaldos`, su programación diaria (que ejecute las dos copias una tras otra), la subida al bucket, la retención y el monitoreo de `GET /api/health` se resuelven al desplegar.

| Script | Qué hace |
|---|---|
| `respaldar-postgres.sh` | `pg_dump --format=custom` cifrado → `postgres-AAAAMMDDTHHMMSSZ.dump.age` |
| `restaurar-postgres.sh` | Descifra y restaura con `pg_restore` sobre una base vacía, en una transacción |
| `respaldar-mongo.sh` | `mongodump --archive --gzip --oplog` cifrado → `mongo-AAAAMMDDTHHMMSSZ.archive.gz.age` |
| `restaurar-mongo.sh` | Descifra y restaura con `mongorestore --oplogReplay` sobre un servidor sin datos de usuario |

La hora del nombre es UTC. Los archivos se crean con permiso `600`.

## Variables

Ninguna tiene valor por defecto. Si falta una, el script termina con código 1 antes de conectarse y dice cuál. Los scripts nunca imprimen una contraseña ni el contenido de una clave privada.

| Variable | La usa | Qué es |
|---|---|---|
| `DATABASE_URL` | `respaldar-postgres.sh` | Conexión de la base que se copia (la de la API sirve: el script quita el parámetro `schema` de Prisma, que `psql` y `pg_dump` rechazan) |
| `MONGODB_URI` | `respaldar-mongo.sh` | Conexión del servidor que se copia (parecida a la de la API: el script le quita la base del camino y fija sus tiempos límite; puede necesitar `authSource`, ver abajo) |
| `RESPALDOS_DIR` | los dos de copia | Carpeta donde queda la copia. Debe existir y poder escribirse |
| `RESPALDOS_DESTINATARIO` | los dos de copia | **Clave pública** de age (`age1…`) que podrá descifrar la copia |
| `RESTAURAR_DATABASE_URL` | `restaurar-postgres.sh` | Conexión de la base de destino, que debe existir y estar vacía |
| `RESTAURAR_MONGODB_URI` | `restaurar-mongo.sh` | Conexión del servidor de destino, sin bases de datos de usuario |
| `RESTAURAR_IDENTIDAD` | los dos de restauración | **Ruta** del archivo con la clave privada (`AGE-SECRET-KEY-…`) |

Las variables de restauración tienen otro nombre a propósito: una restauración nunca hereda `DATABASE_URL` ni `MONGODB_URI`, así que no apunta por descuido a producción. La clave privada se pasa como ruta de archivo, no como valor, para que no aparezca en `env`.

Las restauraciones reciben la copia como único argumento: `restaurar-postgres.sh RUTA_DE_LA_COPIA`.

## Herramientas necesarias

Los scripts son de `bash` (usan `pipefail`) y cada uno necesita solo las de su motor, más `age`:

| Script | Herramientas |
|---|---|
| PostgreSQL | `age`, `pg_dump`, `pg_restore`, `psql` (cliente de PostgreSQL 16) |
| MongoDB | `age`, `mongodump`, `mongorestore`, `mongosh`, `timeout`, `gzip` |

Las imágenes oficiales `postgres:16` y `mongo:7` traen todo lo de cada motor **menos age**. La imagen `respaldos` del despliegue deberá llevar las de los dos motores y age.

## Claves

```bash
age-keygen -o clave-respaldos.txt
# Public key: age1pq1…   <- esta es RESPALDOS_DESTINATARIO
```

- **Desde age 1.4, `age-keygen` genera por defecto una clave híbrida poscuántica** (ML-KEM-768 + X25519): su clave pública mide unos 2 000 caracteres. Con `age-keygen -pq=false` sale una clásica X25519 de 62. Los scripts aceptan las dos.
- La **clave privada** (`clave-respaldos.txt`) se guarda **fuera del servidor** que toma las copias, y con una copia aparte (por ejemplo, un gestor de contraseñas). **Si se pierde, todas las copias son irrecuperables**: no hay otra forma de abrirlas.
- Quien comprometa el servidor de copias obtiene la clave pública, que no sirve para leer las copias que ya existen.
- Para cifrar a más de un destinatario o rotar la clave sin perder las copias viejas, hay que conservar las claves privadas anteriores; los scripts de hoy cifran a un solo destinatario.

## Uso

```bash
# Copia
export DATABASE_URL='postgresql://usuario:clave@servidor:5432/edwar_motos'
export RESPALDOS_DIR=/respaldos
export RESPALDOS_DESTINATARIO='age1…'
bash respaldar-postgres.sh
# Copia creada: /respaldos/postgres-20261205T153000Z.dump.age

# Restauración, en una base vacía (por ejemplo, creada con `createdb`)
export RESTAURAR_DATABASE_URL='postgresql://usuario:clave@servidor:5432/edwar_restaurada'
export RESTAURAR_IDENTIDAD=/ruta/segura/clave-respaldos.txt
bash restaurar-postgres.sh /respaldos/postgres-20261205T153000Z.dump.age
```

Con MongoDB es igual, con `MONGODB_URI` / `RESTAURAR_MONGODB_URI` y los scripts `*-mongo.sh`.

Cada script termina con código 0 si todo salió bien y con 1 si no. Una copia que falla no deja archivos (ni el definitivo ni uno temporal) y no toca las copias anteriores; la copia se escribe primero a un `*.tmp` de nombre único y solo se renombra al terminar. Si el proceso muere sin poder limpiar (`SIGKILL`, falta de memoria), el `.tmp` queda en la carpeta: la tarea programada del despliegue debe ignorar y borrar los `*.tmp` antiguos. Una restauración se niega a escribir sobre un destino con datos y nunca borra.

### Las dos copias no son del mismo instante

`respaldar-postgres.sh` y `respaldar-mongo.sh` son independientes: entre una y otra pasan segundos o minutos. Al restaurar las dos, PostgreSQL y MongoDB pueden quedar con ese desfase. La cola `evento_pendiente` viaja dentro de la copia de PostgreSQL y reaplica de forma idempotente lo que falte en MongoDB (ver los riesgos del diseño de HT-09).

### Lo que hay que saber de MongoDB

- **La copia es del servidor completo y se restaura completa.** `mongodump --oplog` no admite `--db`, y `mongorestore --oplogReplay` no admite `--db`, `--nsInclude` ni `--nsFrom`/`--nsTo`. Por eso `respaldar-mongo.sh` quita la base de datos del camino de la URI (la de la API trae `/edwar_motos`) y `restaurar-mongo.sh` solo restaura sobre un servidor sin bases de datos propias. Para recuperar una sola colección hay que restaurar en un servidor aparte y exportar de ahí.
- La copia necesita un **conjunto de réplicas** (en producción, el de un nodo de `rs0`) y un usuario con permiso de copia sobre todo el servidor (rol `backup`). Si ese usuario no es de la base `admin`, la URI debe llevar `authSource`.
- Antes de escribir, la restauración lee la copia entera para comprobar que se descifra y que no está dañada: una clave equivocada, un archivo truncado o alterado, o uno que no es una copia, no dejan datos a medias.

### Seguridad

- Las contraseñas de las conexiones viajan como argumento de `pg_dump`, `psql`, `mongodump` y `mongosh`, y se ven con `ps` dentro del contenedor. El contenedor `respaldos` es de un solo propósito.
- El servidor no puede abrir su propia copia (no tiene la clave privada). Al copiar solo se comprueba que el archivo tiene la cabecera de age y no está vacío; que el contenido sirve se comprueba restaurando. La prueba periódica de restauración en producción queda para el despliegue.
- La copia de PostgreSQL restaura extensiones (`pg_trgm` y otras): el usuario de la restauración debe poder crearlas.

## Límites conocidos

Los encontró el probador adversarial de HT-09 y se aceptaron a propósito; ninguno pierde ni corrompe datos.

- **Un fallo temprano de `pg_restore` puede aparecer como fallo de descifrado.** Si `pg_restore` termina antes de leer toda la copia (por ejemplo, el destino ya tiene un tipo con el nombre de una tabla de la copia), `age` recibe `SIGPIPE`, sale con 141 y `restaurar-postgres.sh` dice «no se pudo descifrar la copia». Pasa con copias de más de unos 64 KB. El destino queda vacío (la restauración es una sola transacción). Para ver el error real: `age --decrypt --identity CLAVE -- COPIA | pg_restore --no-owner --exit-on-error --dbname=URL > /dev/null`. `restaurar-mongo.sh` tiene la misma estructura y podría decir lo mismo.
- **Una señal enviada solo al script espera a que termine el programa en curso.** Con `kill -TERM PID` sobre el `bash` del script, `trap` se ejecuta cuando `pg_dump` o `mongodump` terminan; si el servidor los tiene bloqueados, tarda. Para cortar de inmediato se envía la señal al grupo de procesos (`kill -TERM -- -PGID`), que limpia el temporal. `docker stop` solo señala al proceso principal y, pasados 10 s, llega `SIGKILL`: puede quedar un `*.tmp` (la tarea programada del despliegue debe borrarlos).
- **Dos copias en el mismo segundo** (el nombre lleva la hora hasta el segundo): la segunda falla con «ya existe» y no pisa nada. Con una copia diaria no ocurre.
- **La restauración de PostgreSQL solo exige que no haya tablas, vistas ni vistas materializadas.** Si el destino tiene secuencias, esquemas o funciones, la restauración se mezcla con ellos; un objeto con el mismo nombre que otro de la copia hace fallar la restauración (y se deshace). Lo normal es restaurar en una base recién creada.
- **La restauración de MongoDB solo mira las bases fuera de `admin`, `local` y `config`.** Una colección de usuario dentro de `admin` o `config` no la detiene y se mezcla.
- **Una contraseña de un solo carácter o muy corta desfigura los mensajes de error**, porque al ocultarla se reemplazan todas sus apariciones (por ejemplo `a` en «failed»). No filtra nada; solo se pierde legibilidad.
- **Con una clave clásica (`-pq=false`), age imprime en stderr un aviso** de que el archivo podría descifrarlo un ordenador cuántico futuro. Es ruido en el registro, no un fallo.

## Probar contra el Compose de desarrollo

Con `pnpm db:up` y el binario de age para Linux (`age` y `age-keygen`, de [las publicaciones](https://github.com/FiloSottile/age/releases)) en una carpeta `./age-bin`:

```bash
# En Git Bash de Windows, para que no cambie las rutas de /tmp
export MSYS_NO_PATHCONV=1

# 1. Scripts y age dentro del contenedor de PostgreSQL
docker exec edwar-motos-postgres mkdir -p /tmp/respaldos/salida
docker cp infra/respaldos/. edwar-motos-postgres:/tmp/respaldos/
docker cp ./age-bin/age edwar-motos-postgres:/usr/local/bin/age
docker cp ./age-bin/age-keygen edwar-motos-postgres:/usr/local/bin/age-keygen

# 2. Un par de claves, dentro del contenedor, y su clave pública
docker exec edwar-motos-postgres age-keygen -o /tmp/respaldos/clave.txt
RECIPIENT="$(docker exec edwar-motos-postgres age-keygen -y /tmp/respaldos/clave.txt)"

# 3. Copia de la base de desarrollo
docker exec -e DATABASE_URL='postgresql://edwar:edwar_dev@localhost:5432/edwar_motos' \
  -e RESPALDOS_DIR=/tmp/respaldos/salida -e RESPALDOS_DESTINATARIO="$RECIPIENT" \
  edwar-motos-postgres bash /tmp/respaldos/respaldar-postgres.sh

# 4. Restauración en una base vacía y comprobación
docker exec edwar-motos-postgres createdb -U edwar prueba_restaurada
docker exec -e RESTAURAR_DATABASE_URL='postgresql://edwar:edwar_dev@localhost:5432/prueba_restaurada' \
  -e RESTAURAR_IDENTIDAD=/tmp/respaldos/clave.txt \
  edwar-motos-postgres bash -c 'bash /tmp/respaldos/restaurar-postgres.sh /tmp/respaldos/salida/postgres-*.dump.age'
docker exec edwar-motos-postgres psql -U edwar -d prueba_restaurada -c '\dt'

# 5. Limpieza
docker exec edwar-motos-postgres dropdb -U edwar prueba_restaurada
docker exec edwar-motos-postgres rm -rf /tmp/respaldos /usr/local/bin/age /usr/local/bin/age-keygen
```

Para MongoDB, el contenedor es `edwar-motos-mongo` y la URI vista desde dentro es `mongodb://localhost:27017/?replicaSet=rs0`. **No restaures sobre el MongoDB de desarrollo**: ya tiene datos y el script se negaría. Levanta uno vacío y desechable:

```bash
docker run -d --name edwar-prueba-mongo-manual -p 127.0.0.1::27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec edwar-prueba-mongo-manual mongosh --quiet --eval \
  "rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]}).ok"
# ... copia el script y age como arriba, y restaura con RESTAURAR_MONGODB_URI='mongodb://localhost:27017/?replicaSet=rs0'
docker rm -f -v edwar-prueba-mongo-manual
```

## Pruebas

`edward-motos-backend/src/respaldos/` ejecuta los scripts tal como están en esta carpeta, dentro de los contenedores del Compose (`docker exec`, `docker cp`), con `pnpm test:api` (necesita `pnpm db:up`). La primera vez descargan el binario de age (versión y SHA-256 fijos en `src/test-utils/age.ts`) a `edward-motos-backend/node_modules/.cache/age/`. Las pruebas de MongoDB levantan servidores `mongo:7` desechables, con nombre `edwar-prueba-mongo-…`, y los borran al terminar. Si una ejecución se interrumpe y deja uno vivo:

```bash
docker rm -f -v $(docker ps -aq --filter name=edwar-prueba-)
```
