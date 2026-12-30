import { defineConfig } from 'vite'

const local = { target: 'http://127.0.0.1:8131', changeOrigin: true }
export default defineConfig({
  server: {
    host: '127.0.0.1', cors: false, strictPort: true,
    proxy: { '/api': local, '/specimen': local },
  },
  preview: { host: '127.0.0.1' },
})
