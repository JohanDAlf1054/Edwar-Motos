-- Copiado del Apéndice A de Modelo_Datos_Edwar_Motos.docx.
-- Escrito a mano porque Prisma no lo genera: IDENTITY, CHECK y el índice parcial.

-- Configuración --------------------------------------------------------
CREATE TABLE configuracion_sistema (
  id                          SMALLINT    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  "tiempoInactividadMinutos"  SMALLINT    NOT NULL DEFAULT 60
                                CHECK ("tiempoInactividadMinutos" BETWEEN 30 AND 120),
  "logotipoClave"             VARCHAR(255),
  "fechaActualizacion"        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Eventos pendientes hacia MongoDB (bandeja de salida) ----------------
CREATE TABLE evento_pendiente (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo              VARCHAR(40)   NOT NULL,
  carga             JSONB         NOT NULL,
  estado            estado_evento NOT NULL DEFAULT 'PENDIENTE',
  intentos          SMALLINT      NOT NULL DEFAULT 0,
  "ultimoError"     TEXT,
  "fechaCreacion"   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  "fechaProcesado"  TIMESTAMPTZ
);
CREATE INDEX evento_pendiente_idx ON evento_pendiente (id) WHERE estado = 'PENDIENTE';
