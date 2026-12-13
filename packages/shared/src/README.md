# Paquete compartido

Los archivos transversales (`enums.ts`, `errores.ts`, `health.ts`) quedan en la raíz de `src/`. Los esquemas de cada módulo van en una carpeta con el nombre del módulo de la API:

```
src/
├── comunes/texto.ts            createTextSchema
├── comunes/identificador.ts    idSchema
├── comunes/estricto.ts         createStrictObjectSchema
├── comunes/paginacion.ts       Consulta y respuesta de un listado paginado (HT-19)
├── autenticacion/contrasena.schemas.ts   Reglas de una contraseña nueva (contrasenaNuevaSchema)
├── roles/autorizacion.constantes.ts   Mensaje fijo del 403 SIN_PERMISO
├── usuarios/perfil.schemas.ts  Respuesta de GET /api/v1/me (perfilPropioSchema)
└── clientes/cliente.schemas.ts   Entrada (crear, editar, filtros) y respuesta
```

Las pruebas de cada carpeta van en su subcarpeta `test/` (`src/test/enums.test.ts`, `src/comunes/test/texto.test.ts`), no junto a los archivos de código.

Cada archivo nuevo se exporta desde `index.ts`. El mismo esquema valida el formulario en React Hook Form y la petición en `validateRequest`.
