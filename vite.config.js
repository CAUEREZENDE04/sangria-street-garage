import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const arquivo = (caminho) => fileURLToPath(new URL(caminho, import.meta.url))

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        site: arquivo('./index.html'),
        painel: arquivo('./painel.html'),
      },
    },
  },
})
