import { estimateEquity } from '../../shared/coach.js'

self.onmessage = (event) => {
  const { id, hole, board, opponents, iterations } = event.data
  try {
    const result = estimateEquity(hole, board, opponents, iterations ?? 2000)
    self.postMessage({ id, ok: true, result })
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error?.message ?? error) })
  }
}