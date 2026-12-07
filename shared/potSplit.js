/** Split an integer pot in the caller-provided odd-chip order. */
export function splitIntegerPot(amount, recipients) {
  const list = [...(recipients ?? [])]
  const shares = new Map()
  if (!list.length) return shares
  const total = Math.max(0, Math.floor(Number(amount) || 0))
  const base = Math.floor(total / list.length)
  let remainder = total - base * list.length
  for (const recipient of list) {
    shares.set(recipient, base + (remainder > 0 ? 1 : 0))
    if (remainder > 0) remainder -= 1
  }
  return shares
}
