// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0
// This route was the reset target before the token-based route at
// /auth/reset-password existed, and it duplicated the whole form. The real
// handler is app/auth/reset-password/page.tsx, so this route only forwards the
// token there — old mailed links keep working instead of landing on a second
// implementation. Static export: read location on the client.

'use client'

import { useEffect } from 'react'

export default function LegacyResetPasswordPage() {
  useEffect(() => {
    const query = window.location.search
    window.location.replace(`/auth/reset-password${query}`)
  }, [])

  return null
}
