import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bootDatabase } from './boot.js'
import { handleApiRequest } from './http/api.js'
import { lanUrls } from './network.js'
import { createRoomHub, isRoomSocketRequest } from './rooms.js'

const PORT = Number(process.env.PORT) || 8080
const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url))
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
}

async function resolveFile(urlPath) {
  const relative = normalize(decodeURIComponent(urlPath)).replace(/^[/\\]+/, '')
  const candidate = resolve(DIST_DIR, relative)
  if (candidate === DIST_DIR || candidate.startsWith(`${DIST_DIR}${sep}`)) {
    const info = await stat(candidate).catch(() => null)
    if (info?.isFile()) return candidate
  }
  return join(DIST_DIR, 'index.html')
}

await bootDatabase()

const publicHosts = new Set(['xczdz.top', 'chndzpk.ccwu.cc'])
const hub = createRoomHub({
  getShareUrls: (request) => {
    const host = String(request?.headers?.host ?? '').split(':')[0].toLowerCase()
    return publicHosts.has(host) ? [`https://${host}`] : lanUrls(PORT)
  },
})

const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    if (pathname === '/health') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: true }))
      return
    }
    if (await handleApiRequest(request, response, { hub })) return

    const file = await resolveFile(pathname)
    const info = await stat(file).catch(() => null)
    if (!info) {
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('还没有构建，请先运行 npm run build')
      return
    }
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(pathname)
        ? 'public, max-age=31536000, immutable'
        : extname(file) === '.html'
          ? 'no-cache'
          : 'public, max-age=3600',
    })
    createReadStream(file).pipe(response)
  } catch (error) {
    if (!response.headersSent) {
      response.writeHead(error instanceof URIError ? 400 : 500, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      response.end(error instanceof URIError ? 'Invalid request path' : 'Internal server error')
    } else {
      response.destroy()
    }
  }
})

server.on('upgrade', (request, socket, head) => {
  if (isRoomSocketRequest(request)) hub.handleUpgrade(request, socket, head)
  else socket.destroy()
})

await hub.ready

server.listen(PORT, '0.0.0.0', () => {
  console.log(`德州扑克练习房已启动: http://localhost:${PORT}`)
  for (const url of lanUrls(PORT)) console.log(`局域网地址: ${url}`)
})
