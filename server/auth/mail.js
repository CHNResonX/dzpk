import nodemailer from 'nodemailer'

let transporter = null

function smtpConfig() {
  const user = process.env.SMTP_USER || process.env.QQ_SMTP_USER || ''
  const pass = process.env.SMTP_PASS || process.env.QQ_SMTP_PASS || ''
  const host = process.env.SMTP_HOST || 'smtp.qq.com'
  const port = Number(process.env.SMTP_PORT || 465)
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === '1' : port === 465
  return { user, pass, host, port, secure }
}

export function mailConfigured() {
  const { user, pass } = smtpConfig()
  return Boolean(user && pass)
}

function getTransporter() {
  if (transporter) return transporter
  const { user, pass, host, port, secure } = smtpConfig()
  if (!user || !pass) {
    throw Object.assign(new Error('邮件服务未配置（需要 SMTP_USER / SMTP_PASS）'), { status: 503 })
  }
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    pool: true,
    maxConnections: 1,
    maxMessages: 20,
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
  })
  return transporter
}

export async function sendQqVerificationEmail(to, code) {
  const { user } = smtpConfig()
  const from = process.env.SMTP_FROM || `CHN德州扑克 <${user}>`
  const transport = getTransporter()
  await transport.sendMail({
    from,
    to,
    subject: `注册验证码 ${code}`,
    text: `你的注册验证码是：${code}\n\n5 分钟内有效。如非本人操作请忽略。\n\n— CHN 德州扑克`,
    html: `<p>你的注册验证码是：</p><p style="font-size:28px;letter-spacing:0.2em;font-weight:700">${code}</p><p>5 分钟内有效。如非本人操作请忽略。</p><p>— CHN 德州扑克</p>`,
  })
}

/** Queue SMTP send so the HTTP request does not wait on QQ mail latency. */
export function sendQqVerificationEmailSoon(to, code) {
  void sendQqVerificationEmail(to, code).catch((error) => {
    console.error('[dzpk] email send failed', to, error?.message || error)
  })
}
