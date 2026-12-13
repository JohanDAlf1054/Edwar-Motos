/**
 * Pone en español los mensajes por defecto de Zod en la web, igual que hace la API al cargar
 * `app.ts` (RNF20). Es un módulo de efecto secundario: se importa una vez al arrancar (`main.tsx`) y
 * en la preparación de las pruebas (`test-setup.ts`). No va en `@edwar-motos/shared` porque ese
 * paquete declara `sideEffects: false` y la compilación podría descartar la llamada.
 */
import { z } from 'zod'
import { es } from 'zod/locales'

z.config(es())
