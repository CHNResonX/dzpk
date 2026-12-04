import { getString, setString } from './prefs.js'

/** Player choice for storing the login session in a cookie. `allow` | `deny` | ''. */
export const COOKIE_CONSENT_KEY = 'dzpk.cookieConsent'

/** Login cookie / client token lifetime after the player allows it. */
export const SESSION_KEEP_MS = 15 * 24 * 60 * 60 * 1000

export function readCookieConsent() {
  const raw = getString(COOKIE_CONSENT_KEY, '')
  return raw === 'allow' || raw === 'deny' ? raw : ''
}

export function writeCookieConsent(value) {
  setString(COOKIE_CONSENT_KEY, value === 'allow' ? 'allow' : 'deny')
}

export function cookieConsentAllowed() {
  return readCookieConsent() === 'allow'
}
