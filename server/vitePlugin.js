import { createRoomHub, isRoomSocketRequest } from './rooms.js'

export function roomServer() {
  return {
    name: 'dzpk-room-server',
    configureServer(server) {
      const hub = createRoomHub({
        getShareUrls: () =>
          (server.resolvedUrls?.network ?? []).map((url) => url.replace(/\/$/, '')),
      })

      server.httpServer?.on('upgrade', (request, socket, head) => {
        if (isRoomSocketRequest(request)) hub.handleUpgrade(request, socket, head)
      })
      server.httpServer?.once('close', () => hub.close())
    },
  }
}
