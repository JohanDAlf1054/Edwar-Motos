-- Copiado del Apéndice A de Modelo_Datos_Edwar_Motos.docx.
-- Escrito a mano porque Prisma no lo genera: IDENTITY, CHECK, la columna
-- generada textoBusqueda, los índices parciales y las restricciones UNIQUE.

-- Usuarios y sesiones --------------------------------------------------
CREATE TABLE usuario (
  id                         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre                     VARCHAR(120) NOT NULL CHECK (nombre = btrim(nombre) AND nombre <> ''),
  identificacion             VARCHAR(10)  NOT NULL CHECK (identificacion ~ '^[0-9]{6,10}$'),
  correo                     VARCHAR(254) NOT NULL CHECK (correo = lower(btrim(correo))),
  "contrasenaHash"           VARCHAR(255) NOT NULL,
  "rolId"                    BIGINT       NOT NULL REFERENCES rol (id) ON DELETE RESTRICT,
  "fotoClave"                VARCHAR(255),
  estado                     estado_registro NOT NULL DEFAULT 'ACTIVO',
  "asignableComoTecnico"     BOOLEAN      NOT NULL DEFAULT false,
  "requiereCambioContrasena" BOOLEAN      NOT NULL DEFAULT true,
  "contrasenaTemporalVence"  TIMESTAMPTZ,
  "intentosFallidos"         SMALLINT     NOT NULL DEFAULT 0 CHECK ("intentosFallidos" >= 0),
  "bloqueadoHasta"           TIMESTAMPTZ,
  "textoBusqueda"            TEXT GENERATED ALWAYS AS
                               (f_normalizar(nombre || ' ' || identificacion || ' ' || correo)) STORED,
  "fechaCreacion"            TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "fechaActualizacion"       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT usuario_identificacion_uk UNIQUE (identificacion),
  CONSTRAINT usuario_correo_uk UNIQUE (correo)
);
CREATE INDEX usuario_rol_idx ON usuario ("rolId");
CREATE INDEX usuario_fecha_creacion_idx ON usuario ("fechaCreacion" DESC);
CREATE INDEX usuario_tecnicos_idx ON usuario (nombre) WHERE estado = 'ACTIVO' AND "asignableComoTecnico";
CREATE INDEX usuario_busqueda_trgm ON usuario USING gin ("textoBusqueda" gin_trgm_ops);

CREATE TABLE sesion (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "usuarioId"            BIGINT      NOT NULL REFERENCES usuario (id) ON DELETE RESTRICT,
  "tokenRenovacionHash"  CHAR(64)    NOT NULL,
  activa                 BOOLEAN     NOT NULL DEFAULT true,
  "fechaInicio"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "venceEn"              TIMESTAMPTZ NOT NULL,
  "ultimaRenovacion"     TIMESTAMPTZ,
  "fechaCierre"          TIMESTAMPTZ,
  "motivoCierre"         motivo_cierre_sesion,
  CONSTRAINT sesion_token_uk UNIQUE ("tokenRenovacionHash"),
  CONSTRAINT sesion_vencimiento_ck CHECK ("venceEn" <= "fechaInicio" + interval '12 hours'),
  CONSTRAINT sesion_cierre_ck CHECK (activa OR ("fechaCierre" IS NOT NULL AND "motivoCierre" IS NOT NULL))
);
CREATE INDEX sesion_usuario_activa_idx ON sesion ("usuarioId") WHERE activa;

CREATE TABLE token_recuperacion (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "usuarioId"      BIGINT      NOT NULL REFERENCES usuario (id) ON DELETE RESTRICT,
  "tokenHash"      CHAR(64)    NOT NULL,
  "venceEn"        TIMESTAMPTZ NOT NULL,
  "usadoEn"        TIMESTAMPTZ,
  "fechaCreacion"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT token_recuperacion_token_uk UNIQUE ("tokenHash"),
  CONSTRAINT token_recuperacion_vencimiento_ck CHECK ("venceEn" <= "fechaCreacion" + interval '30 minutes')
);
CREATE INDEX token_recuperacion_usuario_idx ON token_recuperacion ("usuarioId");
