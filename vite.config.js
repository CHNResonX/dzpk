import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { roomServer } from './server/vitePlugin.js'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Prefer HTTP origin when HTTPS to the public domain is reset by the network.
  const remoteOrigin = (env.VITE_API_ORIGIN || 'http://45.205.18.253').replace(/\/$/, '')
  // Local frontend talks to production by default. Set VITE_USE_LOCAL_API=1 for local hub/db.
  const useLocalApi = env.VITE_USE_LOCAL_API === '1'
  const remoteIsHttps = remoteOrigin.startsWith('https://')

  return {
    plugins: [vue(), ...(useLocalApi ? [roomServer()] : [])],
    server: {
      host: true,
      port: 5173,
      ...(useLocalApi
        ? {}
        : {
            proxy: {
              '/api': {
                target: remoteOrigin,
                changeOrigin: true,
                secure: remoteIsHttps,
              },
              '/ws': {
                target: remoteOrigin,
                changeOrigin: true,
                secure: remoteIsHttps,
                ws: true,
              },
            },
          }),
    },
  }
})
