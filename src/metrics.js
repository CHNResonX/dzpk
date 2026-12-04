import { getString, setString } from './prefs.js'

const VISITOR_KEY = 'dzpk.visitorId'
const SESSION_HIT_KEY = 'dzpk.visitHit'

function randomId() {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID()
  } catch {
    // ignore
  }
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function getVisitorId() {
  let id = getString(VISITOR_KEY, '')
  if (!id) {
    id = randomId()
    setString(VISITOR_KEY, id)
  }
  return id
}

/**
 * Record a page visit once per browser tab session.
 * DAU is computed server-side from distinct visitor_id per Shanghai calendar day.
 */
export async function trackVisit({ path = '/', token = '' } = {}) {
  try {
    if (sessionStorage.getItem(SESSION_HIT_KEY) === '1') return
    sessionStorage.setItem(SESSION_HIT_KEY, '1')
  } catch {
    // private mode — still send once this call
  }

  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    await fetch('/api/metrics/visit', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({ visitorId: getVisitorId(), path }),
    })
  } catch {
    // ignore analytics failures
  }
}
