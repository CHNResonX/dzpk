import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { roomServer } from './server/vitePlugin.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), roomServer()],
  server: {
    host: true,
    port: 5173,
  },
})
