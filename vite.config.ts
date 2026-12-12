import { defineConfig } from 'vite'

export default defineConfig({
  base: '/CraftLog/',
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1' },
})
