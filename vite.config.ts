import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // three + drei is one ~1.1 MB shared chunk; the lab and the encoder load lazily
  build: { chunkSizeWarningLimit: 1500 }
})
