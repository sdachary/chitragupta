async function verifyWebhookSignature(signature, body, secret) {
  if (!secret) return true;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const data = typeof body === 'string' ? encoder.encode(body) : encoder.encode(JSON.stringify(body));
  const sigBytes = Uint8Array.from(atob(signature), c => c.charCodeAt(0));
  return crypto.subtle.verify('HMAC', key, sigBytes, data);
}

const webhookSignatureMiddleware = async (c, next) => {
  const secret = c.env.WEBHOOK_SECRET;
  if (!secret) return next();
  const signature = c.req.header('X-Webhook-Signature');
  if (!signature) return c.json(errorResponse(c, 'INVALID_INPUT', { message: 'Missing X-Webhook-Signature header' }), 401);
  const rawBody = await c.req.text();
  const valid = await verifyWebhookSignature(signature, rawBody, secret);
  if (!valid) return c.json({ error: 'Invalid webhook signature', code: 'INVALID_SIGNATURE' }, 401);
  c.set('rawBody', rawBody);
  await next();
};

export { verifyWebhookSignature, webhookSignatureMiddleware };
