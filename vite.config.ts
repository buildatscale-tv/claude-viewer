import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { dataMiddleware } from './server/dataMiddleware.mjs'

// The viewer reads the export in place. `dataMiddleware` serves the files in the
// parent directory, so `npm run dev` and the built server behave the same way.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'claude-export-data',
      configureServer(server) {
        server.middlewares.use(dataMiddleware())
      },
      configurePreviewServer(server) {
        server.middlewares.use(dataMiddleware())
      },
    },
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
})
