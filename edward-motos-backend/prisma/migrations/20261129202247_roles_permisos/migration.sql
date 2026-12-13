-- CreateEnum
CREATE TYPE "modulo_permiso" AS ENUM ('ORDENES_SERVICIO', 'CLIENTES', 'VEHICULOS', 'MARCAS', 'PROCEDIMIENTOS', 'USUARIOS', 'ROLES', 'CONFIGURACION', 'BITACORA');

-- CreateEnum
CREATE TYPE "accion_permiso" AS ENUM ('VER', 'CREAR', 'EDITAR', 'INACTIVAR', 'ELIMINAR', 'CAMBIAR_ESTADO', 'CANCELAR', 'GESTIONAR_REPUESTOS', 'TRANSFERIR', 'RESTABLECER_CONTRASENA');

-- CreateTable
CREATE TABLE "rol" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY,
    "nombre" VARCHAR(60) NOT NULL CHECK ("nombre" = btrim("nombre") AND "nombre" <> ''),
    "descripcion" VARCHAR(255),
    "esPredeterminado" BOOLEAN NOT NULL DEFAULT false,
    "fechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "fechaActualizacion" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "rol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permiso" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY,
    "modulo" "modulo_permiso" NOT NULL,
    "accion" "accion_permiso" NOT NULL,

    CONSTRAINT "permiso_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "permiso_modulo_accion_uk" UNIQUE ("modulo", "accion")
);

-- CreateTable
CREATE TABLE "rol_permiso" (
    "rolId" BIGINT NOT NULL,
    "permisoId" BIGINT NOT NULL,

    CONSTRAINT "rol_permiso_pkey" PRIMARY KEY ("rolId","permisoId")
);

-- CreateIndex (SQL manual: Prisma no declara índices sobre expresiones)
CREATE UNIQUE INDEX "rol_nombre_uk" ON "rol"(lower("nombre"));

-- CreateIndex
CREATE INDEX "rol_fecha_creacion_idx" ON "rol"("fechaCreacion" DESC);

-- CreateIndex
CREATE INDEX "rol_permiso_permiso_idx" ON "rol_permiso"("permisoId");

-- AddForeignKey
ALTER TABLE "rol_permiso" ADD CONSTRAINT "rol_permiso_rolId_fkey" FOREIGN KEY ("rolId") REFERENCES "rol"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rol_permiso" ADD CONSTRAINT "rol_permiso_permisoId_fkey" FOREIGN KEY ("permisoId") REFERENCES "permiso"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
