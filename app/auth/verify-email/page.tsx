'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { BrandMark } from '@/components/brand-mark'
import Link from 'next/link'

// The verification link is a GET, but the token is redeemed with a POST — a
// prefetch or a mail scanner must not consume the single-use token.
async function redeemVerification(token: string) {
  const res = await fetch('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error?.message || 'Verification failed.')
  return data
}

type State = 'verifying' | 'done' | 'failed'

function VerifyEmailContent() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token') || ''
  const [state, setState] = useState<State>('verifying')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    async function run() {
      if (!token) {
        if (!cancelled) {
          setState('failed')
          setMessage('This verification link is invalid — request a new one from the login page.')
        }
        return
      }
      try {
        await redeemVerification(token)
        if (!cancelled) setState('done')
      } catch (err) {
        if (!cancelled) {
          setState('failed')
          setMessage(err instanceof Error ? err.message : 'Verification failed. The link may have expired.')
        }
      }
    }
    run()
    return () => { cancelled = true }
  }, [token])

  return (
    <main id="main-content" className="flex min-h-dvh bg-background overflow-hidden relative">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>
      <div className="flex-1 flex items-center justify-center p-6 relative z-10">
        <div className="w-full max-w-md">
          <div className="flex justify-center mb-8">
            <Link href="/" className="flex items-center gap-3 group">
              <BrandMark className="h-12 w-12" />
              <h1 className="font-heading text-3xl font-bold tracking-tight text-foreground">Chitragupta</h1>
            </Link>
          </div>
          <Card className="border border-border rounded-lg overflow-hidden bg-card">
            <CardContent className="px-8 py-8">
              <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground mb-2">
                {state === 'done' ? 'Email verified' : state === 'failed' ? 'Verification failed' : 'Verifying your email'}
              </h2>
              {state === 'verifying' && (
                <p className="text-sm text-muted-foreground">One moment…</p>
              )}
              {state === 'done' && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Your email address is confirmed. You can sign in now.
                  </p>
                  <Link href="/auth/login" className="text-sm text-primary hover:underline font-medium">Go to login</Link>
                </div>
              )}
              {state === 'failed' && (
                <div className="space-y-4">
                  <div className="rounded-md bg-destructive/10 border border-destructive/20 p-4 text-xs font-medium text-destructive">
                    {message}
                  </div>
                  <Link href="/auth/login" className="text-sm text-primary hover:underline font-medium">Back to login</Link>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  )
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmailContent />
    </Suspense>
  )
}
