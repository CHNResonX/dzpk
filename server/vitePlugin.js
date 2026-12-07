import { bootDatabase } from './boot.js'
import { handleApiRequest } from './http/api.js'
import { createRoomHub, isRoomSocketRequest } from './rooms.js'

export function roomServer() {
  return {
    name: 'dzpk-room-server',
    async configureServer(server) {
      try {
        await bootDatabase()
      } catch (error) {
        console.error('[dzpk] database boot failed — start postgres or set DATABASE_URL', error)
      }

      const hub = createRoomHub({
        getShareUrls: () =>
          (server.resolvedUrls?.network ?? []).map((url) => url.replace(/\/$/, '')),
      })
      await hub.ready

      server.middlewares.use(async (req, res, next) => {
        try {
          if (await handleApiRequest(req, res, { hub })) return
        } catch (error) {
          console.error('[dzpk] api middleware', error)
          if (!res.headersSent) {
            res.statusCode = 500
            res.end('api error')
            return
          }
        }
        next()
      })

      server.httpServer?.on('upgrade', (request, socket, head) => {
        if (isRoomSocketRequest(request)) hub.handleUpgrade(request, socket, head)
      })
      server.httpServer?.once('close', () => hub.close())
    },
  }
}
