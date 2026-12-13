-- Extensiones (SQL manual: Prisma no las declara sin una función en vista previa)
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Normaliza un texto para búsqueda: minúsculas y sin tildes. (SQL manual)
CREATE FUNCTION f_normalizar(texto text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, texto)) $$;

-- CreateEnum
CREATE TYPE "estado_registro" AS ENUM ('ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "motivo_cierre_sesion" AS ENUM ('CIERRE_MANUAL', 'INACTIVIDAD', 'USUARIO_INACTIVADO', 'CAMBIO_CONTRASENA');

-- CreateEnum
CREATE TYPE "estado_evento" AS ENUM ('PENDIENTE', 'PROCESADO', 'FALLIDO');
