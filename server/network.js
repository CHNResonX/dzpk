import { networkInterfaces } from 'node:os'

/** Prefer PUBLIC_URL in production; otherwise advertise LAN IPv4 addresses. */
export function lanUrls(port) {
  const publicUrl = String(process.env.PUBLIC_URL ?? '')
    .trim()
    .replace(/\/$/, '')
  if (publicUrl) return [publicUrl]

  return Object.values(networkInterfaces())
    .flat()
    .filter((address) => address && address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${port}`)
}
