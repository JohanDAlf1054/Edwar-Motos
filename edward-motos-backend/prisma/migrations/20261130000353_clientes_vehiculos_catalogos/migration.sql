-- Copiado del Apéndice A de Modelo_Datos_Edwar_Motos.docx.
-- Escrito a mano porque Prisma no lo genera: IDENTITY, CHECK, las columnas
-- generadas textoBusqueda, los índices sobre expresiones y las restricciones UNIQUE.

-- Clientes, catálogos y vehículos -----------------------------------
CREATE TABLE cliente (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre                VARCHAR(120) NOT NULL CHECK (nombre = btrim(nombre) AND nombre <> ''),
  identificacion        VARCHAR(10)  NOT NULL CHECK (identificacion ~ '^[0-9]{6,10}$'),
  "telefonoPrincipal"   CHAR(10)     NOT NULL CHECK ("telefonoPrincipal" ~ '^3[0-9]{9}$'),
  "telefonoSecundario"  CHAR(10)     CHECK ("telefonoSecundario" ~ '^3[0-9]{9}$'),
  estado                estado_registro NOT NULL DEFAULT 'ACTIVO',
  "textoBusqueda"       TEXT GENERATED ALWAYS AS
                          (f_normalizar(nombre || ' ' || identificacion || ' ' || "telefonoPrincipal")) STORED,
  "fechaCreacion"       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "fechaActualizacion"  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT cliente_identificacion_uk UNIQUE (identificacion),
  CONSTRAINT cliente_telefonos_ck CHECK ("telefonoSecundario" IS NULL OR "telefonoSecundario" <> "telefonoPrincipal")
);
CREATE INDEX cliente_fecha_creacion_idx ON cliente ("fechaCreacion" DESC);
CREATE INDEX cliente_busqueda_trgm ON cliente USING gin ("textoBusqueda" gin_trgm_ops);

CREATE TABLE marca_motocicleta (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre                VARCHAR(60) NOT NULL CHECK (nombre = btrim(nombre) AND nombre <> ''),
  "nombreNormalizado"   VARCHAR(60) NOT NULL CHECK ("nombreNormalizado" = lower(nombre)),
  "logoClave"           VARCHAR(255),
  estado                estado_registro NOT NULL DEFAULT 'ACTIVO',
  "fechaCreacion"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  "fechaActualizacion"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT marca_nombre_normalizado_uk UNIQUE ("nombreNormalizado")
);
CREATE INDEX marca_fecha_creacion_idx ON marca_motocicleta ("fechaCreacion" DESC);
CREATE INDEX marca_busqueda_trgm ON marca_motocicleta USING gin (f_normalizar(nombre) gin_trgm_ops);

CREATE TABLE procedimiento (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre                VARCHAR(120) NOT NULL CHECK (nombre = btrim(nombre) AND nombre <> ''),
  "nombreNormalizado"   VARCHAR(120) NOT NULL CHECK ("nombreNormalizado" = lower(nombre)),
  estado                estado_registro NOT NULL DEFAULT 'ACTIVO',
  "fechaCreacion"       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "fechaActualizacion"  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT procedimiento_nombre_normalizado_uk UNIQUE ("nombreNormalizado")
);
CREATE INDEX procedimiento_fecha_creacion_idx ON procedimiento ("fechaCreacion" DESC);
CREATE INDEX procedimiento_busqueda_trgm ON procedimiento USING gin (f_normalizar(nombre) gin_trgm_ops);

CREATE TABLE vehiculo (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "clienteId"           BIGINT      NOT NULL REFERENCES cliente (id) ON DELETE RESTRICT,
  "marcaId"             BIGINT      NOT NULL REFERENCES marca_motocicleta (id) ON DELETE RESTRICT,
  linea                 VARCHAR(60) NOT NULL CHECK (linea = btrim(linea) AND linea <> ''),
  modelo                SMALLINT    NOT NULL CHECK (modelo >= 1970),
  cilindraje            SMALLINT    NOT NULL CHECK (cilindraje BETWEEN 50 AND 2500),
  placa                 VARCHAR(6)  NOT NULL CHECK (placa ~ '^[A-Z]{3}[0-9]{2}[A-Z]?$'),
  "textoBusqueda"       TEXT GENERATED ALWAYS AS (f_normalizar(placa || ' ' || linea)) STORED,
  "fechaCreacion"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  "fechaActualizacion"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vehiculo_placa_uk UNIQUE (placa)
);
CREATE INDEX vehiculo_cliente_idx ON vehiculo ("clienteId");
CREATE INDEX vehiculo_marca_idx ON vehiculo ("marcaId");
CREATE INDEX vehiculo_fecha_creacion_idx ON vehiculo ("fechaCreacion" DESC);
CREATE INDEX vehiculo_busqueda_trgm ON vehiculo USING gin ("textoBusqueda" gin_trgm_ops);
