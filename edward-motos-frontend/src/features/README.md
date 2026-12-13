# Módulos de la web

Una carpeta por módulo, con el mismo nombre que el módulo de la API. `catalogos/` agrupa submódulos (`marcas/`, `procedimientos/`), igual que en la API.

Un módulo pequeño queda plano, como `health/`. Cuando crece, se divide así:

```
features/clientes/
├── pages/                cliente-list-page.tsx · cliente-detail-page.tsx · cliente-form-page.tsx
├── components/           cliente-form.tsx · cliente-card.tsx
├── hooks/                use-clientes-query.ts · use-create-cliente-mutation.ts
├── cliente.api.ts        Funciones que llaman a la API; validan la respuesta con @edwar-motos/shared
└── cliente.routes.tsx    Rutas que el módulo agrega a appRoutes
```

Reglas:

- Los componentes no llaman a `fetch`: usan un hook, y el hook usa `<entidad>.api.ts`.
- `<entidad>.api.ts` usa el cliente común de `lib/api-client.ts` (previsto).
- Las pruebas van en la carpeta `test/` del módulo (`test/*.test.ts(x)`), no junto a cada archivo; importan el código con `../`.

Módulos previstos: `autenticacion`, `usuarios`, `roles`, `clientes`, `vehiculos`, `catalogos/marcas`, `catalogos/procedimientos`, `ordenes-servicio`, `bitacora` y `configuracion`. Cada carpeta se crea con su primera historia de usuario.
