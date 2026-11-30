import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': process.env.VITE_API_TARGET || 'http://127.0.0.1:8080' } },
  test: { environment: 'jsdom', include: ['src/**/*.test.tsx'], setupFiles: ['./src/testSetup.ts'] },
})
