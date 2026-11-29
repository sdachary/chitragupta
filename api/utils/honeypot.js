// Honeypot bot filter. Bots fill and POST the hidden `website` field that
// humans never see; every auth entry point checks it here so the swallow is
// uniform. A non-empty string is considered a bot.
export function isHoneypotSubmission(body) {
  return typeof body?.website === 'string' && body.website.length > 0;
}