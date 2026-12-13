import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { srcAlias } from './vite.alias.ts'
import { getApiProxyTarget } from './vite.proxy.ts'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  resolve: {
    alias: srcAlias,
  },
  server: {
    // La API solo autoriza por CORS el dominio de CORS_ORIGIN (RNF15): en desarrollo la web le pasa las
    // peticiones de /api por este proxy, así que para el navegador son del mismo origen.
    // Por defecto va a localhost:3000; API_PROXY_TARGET lo cambia (lo usan las pruebas e2e)
    proxy: {
      '/api': {
        target: getApiProxyTarget(process.env),
        changeOrigin: true,
      },
    },
  },
})
