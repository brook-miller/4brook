import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/',
  build: {
    // Vite 8 bundles with Rolldown; `rolldownOptions` is the current option
    // (rollupOptions is kept only as a deprecated alias). Multi-page app: both
    // the homepage and /odds/ need their own HTML entry in the same build.
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        odds: fileURLToPath(new URL('./odds/index.html', import.meta.url)),
        // The /odds1/../odds4/ design variants are dev-only now (v2 won and is served
        // at /odds/), so they are no longer part of the production build.
      },
    },
  },
})
