import { networkInterfaces } from 'node:os'

function cleanUrl(value) {
  return String(value ?? '')
    .trim()
    .replace(/\/$/, '')
}

/**
 * Prefer PUBLIC_URL in production; otherwise advertise LAN IPv4 addresses.
 * PUBLIC_URL_FALLBACK (optional) is listed second — useful when the domain
 * is intermittently unreachable on some ISP paths (share both links).
 */
export function lanUrls(port) {
  const urls = []
  const primary = cleanUrl(process.env.PUBLIC_URL)
  const fallback = cleanUrl(process.env.PUBLIC_URL_FALLBACK)
  if (primary) urls.push(primary)
  if (fallback && fallback !== primary) urls.push(fallback)
  if (urls.length) return urls

  return Object.values(networkInterfaces())
    .flat()
    .filter((address) => address && address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${port}`)
}
