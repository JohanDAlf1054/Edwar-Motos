# Módulos de dominio de la API

Cada módulo de dominio vive en su propia carpeta y sigue la misma plantilla. El nombre de archivo es `<entidad>.<capa>.ts`, en kebab-case y con la entidad en singular.

```
modules/clientes/
├── cliente.routes.ts       Router: authenticate → requirePermission → validateRequest → controlador
├── cliente.controller.ts   Lee getValidatedInput, llama al servicio y responde. No contiene reglas de negocio
├── cliente.service.ts      Reglas de negocio. Es lo único que otros módulos pueden importar
├── cliente.repository.ts   Acceso a datos con Prisma o Mongoose. Ningún archivo fuera del módulo lo importa
├── index.ts                Frontera pública: exporta solo el router y el servicio
└── test/                   Todas las pruebas del módulo (*.test.ts): Supertest para las rutas, Vitest para el resto
```

Reglas:

- Un módulo importa otro módulo solo desde su `index.ts`. Nunca importa su repositorio ni su controlador.
- Los esquemas Zod de entrada y de respuesta se definen en `@edwar-motos/shared`, no en el módulo.
- `routes.ts` (raíz de `src/`) monta el router que exporta cada `index.ts` bajo `/api/v1`.
- `catalogos/` es una carpeta que agrupa submódulos (`marcas/`, `procedimientos/`). Cada submódulo sigue la plantilla completa.

Módulos previstos: `autenticacion`, `usuarios`, `roles`, `clientes`, `vehiculos`, `catalogos/marcas`, `catalogos/procedimientos`, `ordenes-servicio`, `bitacora` y `configuracion`.
