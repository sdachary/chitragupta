// Email via Resend's REST API (plain fetch, no SDK). Free tier: 100/day,
// 3k/month — fine at household scale. Dev no-op when no key is configured.

export const EMAIL_FROM = 'Chitragupta <noreply@vayalabs.in>';

export async function sendEmail(env, { to, subject, html, text }) {
  if (!env.RESEND_API_KEY) {
    console.log(JSON.stringify({ email: 'skipped (no RESEND_API_KEY)', to, subject }));
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to,
        subject,
        html,
        text: text || html.replace(/<[^>]*>/g, '').substring(0, 500),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const errorText = await res.text();
      console.error(JSON.stringify({ email: 'failed', status: res.status, subject, error: errorText }));
      return false;
    }
    // Logged so a deploy can be checked in `wrangler pages deployment tail`.
    console.log(JSON.stringify({ email: 'sent', to, subject }));
    return true;
  } catch (error) {
    console.error(JSON.stringify({ email: 'failed', error: String(error), subject }));
    return false;
  }
}