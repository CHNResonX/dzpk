/**
 * Display-name rules:
 * - no emoji / symbols outside normal text
 * - width budget = 10 (1 CJK ≈ 2 Latin) ⇒ at most 5 Chinese, or 10 English letters
 */

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/u

/** Fullwidth / CJK blocks that count as “one Chinese character width unit ×2”. */
function isWideChar(ch) {
  const code = ch.codePointAt(0)
  if (code == null) return false
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x20000 && code <= 0x2fa1f)
  )
}

export function displayNameWidth(value) {
  let width = 0
  for (const ch of String(value || '')) {
    width += isWideChar(ch) ? 2 : 1
  }
  return width
}

export function normalizeDisplayName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ')
}

/**
 * @returns {{ ok: true, name: string } | { ok: false, error: string }}
 */
export function validateDisplayName(value) {
  const name = normalizeDisplayName(value)
  if (!name) return { ok: false, error: '请填写用户名称' }
  if (EMOJI_RE.test(name)) return { ok: false, error: '用户名称不能包含表情符号' }
  // Allow letters, numbers, CJK, middle dot, underscore, hyphen, space.
  if (!/^[\p{L}\p{N}\u00B7\u30FB_\-.\s]+$/u.test(name)) {
    return { ok: false, error: '用户名称含有不允许的字符' }
  }
  const width = displayNameWidth(name)
  if (width > 10) {
    return { ok: false, error: '用户名称过长：最多 5 个汉字，或同等长度的英文（约 10 个字母）' }
  }
  return { ok: true, name }
}

const QQ_EMAIL_RE = /^[a-zA-Z0-9._%+-]+@qq\.com$/i

export function normalizeQqEmail(value) {
  return String(value ?? '').trim().toLowerCase()
}

/**
 * @returns {{ ok: true, email: string } | { ok: false, error: string }}
 */
export function validateQqEmail(value) {
  const email = normalizeQqEmail(value)
  if (!email) return { ok: false, error: '请填写 QQ 邮箱' }
  if (!QQ_EMAIL_RE.test(email)) return { ok: false, error: '注册必须使用 QQ 邮箱（以 @qq.com 结尾）' }
  return { ok: true, email }
}
