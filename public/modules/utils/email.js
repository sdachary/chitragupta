// Email via the shared mail-relay (Gmail SMTP) on oradb — replaces Resend.
// Edge apps can't reach SMTP directly, so we POST to the nginx /mail/ route
// (→ /opt/mail-relay /send), which sends via the shared Gmail sender.
const RELAY_URL = 'https://api.vayalabs.in/mail/send'

export async function sendEmail(env, { to, subject, html }) {
  try {
    const response = await fetch(RELAY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Mail-Relay-Token': env.MAIL_RELAY_TOKEN || '',
      },
      body: JSON.stringify({ to, subject, html }),
    })

    if (!response.ok) {
      console.error('[email] relay error:', await response.text())
      return false
    }
    return true
  } catch (err) {
    console.error('[email] Send failed:', err)
    return false
  }
}
