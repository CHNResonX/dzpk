import { isIP } from 'node:net'

export function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve(null)
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(Object.assign(new Error('JSON 无效'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

export function clientIp(req) {
  const parseAddress = (raw) => {
    const value = String(raw || '').trim()
    const normalizeMapped = (address) => address.replace(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i, '$1')
    const bracketed = value.match(/^\[([^\]]+)\](?::\d+)?$/)
    if (bracketed && isIP(bracketed[1])) return normalizeMapped(bracketed[1])
    if (isIP(value)) return normalizeMapped(value)
    const ipv4WithPort = value.match(/^((?:\d{1,3}\.){3}\d{1,3}):\d+$/)
    return ipv4WithPort && isIP(ipv4WithPort[1]) ? normalizeMapped(ipv4WithPort[1]) : ''
  }
  // The origin is bound behind the reverse proxy in production; prefer the
  // canonical client-IP headers that the proxy overwrites.
  const cloudflareIp = parseAddress(req.headers['cf-connecting-ip'])
  if (cloudflareIp) return cloudflareIp
  const realIp = parseAddress(req.headers['x-real-ip'])
  if (realIp) return realIp

  // Proxies should append their peer address to X-Forwarded-For. Taking the
  // rightmost valid hop avoids trusting a client-supplied leftmost value.
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string') {
    const hops = forwarded.split(',').map((value) => value.trim()).filter(Boolean)
    for (let i = hops.length - 1; i >= 0; i--) {
      const address = parseAddress(hops[i])
      if (address) return address
    }
  }
  return parseAddress(req.socket?.remoteAddress) || ''
}

export function bearerToken(req) {
  const header = req.headers.authorization || ''
  const match = String(header).match(/^Bearer\s+(.+)$/i)
  if (match) return match[1].trim()
  const cookieName = process.env.AUTH_COOKIE_NAME || 'dzpk_session'
  const cookie = req.headers.cookie || ''
  const part = String(cookie)
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${cookieName}=`))
  if (!part) return ''
  return decodeURIComponent(part.slice(cookieName.length + 1))
}

const DAY_SEC = 24 * 60 * 60

/** Persistent login cookie lifetime, capped at SESSION_DAYS (default 15). */
export function sessionCookieMaxAge(expiresAt) {
  const cap = Math.max(1, Number(process.env.SESSION_DAYS || 15)) * DAY_SEC
  const until = new Date(expiresAt).getTime()
  if (!Number.isFinite(until)) return cap
  return Math.max(0, Math.min(cap, Math.floor((until - Date.now()) / 1000)))
}

/** Client sends this only after the player allows the login cookie. */
export function clientAllowsLoginCookie(req) {
  return String(req.headers['x-dzpk-cookie'] || '') === '1'
}

function cookieFlags() {
  const secure = String(process.env.PUBLIC_URL || '').startsWith('https')
  return secure ? ['Secure'] : []
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {string} token
 * @param {string | Date | number} expiresAt
 * @param {{ persist?: boolean }} [options] persist=false keeps a session cookie (browser close clears it)
 */
export function setSessionCookie(res, token, expiresAt, { persist = false } = {}) {
  const cookieName = process.env.AUTH_COOKIE_NAME || 'dzpk_session'
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...cookieFlags(),
  ]
  if (persist) parts.push(`Max-Age=${sessionCookieMaxAge(expiresAt)}`)
  res.setHeader('Set-Cookie', parts.join('; '))
}

export function clearSessionCookie(res) {
  const cookieName = process.env.AUTH_COOKIE_NAME || 'dzpk_session'
  const parts = [
    `${cookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...cookieFlags(),
  ]
  res.setHeader('Set-Cookie', parts.join('; '))
}
