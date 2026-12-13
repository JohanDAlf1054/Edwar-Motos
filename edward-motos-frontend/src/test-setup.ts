import '@testing-library/jest-dom/vitest'
import './lib/configure-zod.ts'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Sin `globals`, Testing Library no limpia el DOM solo entre pruebas
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
