'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { BrandMark } from '@/components/brand-mark'
import Link from 'next/link'

// Local auth reset password — replaces Better-Auth client (decommissioned 2026-12-01)
async function resetPassword(token: string, newPassword: string) {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, newPassword }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error?.message || data.message || 'Reset failed.')
  return data
}

function ResetForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const token = searchParams.get('token') || ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!token) {
      setError('This reset link is invalid — request a new one from the login page.')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setLoading(true)
    try {
      await resetPassword(token, password)
      setDone(true)
      setTimeout(() => router.push('/auth/login'), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed. The link may have expired — request a new one.')
    } finally {
      setLoading(false)
    }
  }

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
              <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground mb-2">Set a new password</h2>
              {done ? (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">Password updated. Taking you to login…</p>
                  <Link href="/auth/login" className="text-sm text-primary hover:underline font-medium">Go to login now</Link>
                </div>
              ) : (
                <form onSubmit={onSubmit} className="space-y-5">
                  <div>
                    <label htmlFor="new-password" className="text-foreground/90 font-medium text-xs uppercase tracking-wider">New password</label>
                    <Input
                      id="new-password"
                      type="password"
                      autoComplete="new-password"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-11 mt-2 rounded-md border-border bg-transparent"
                    />
                  </div>
                  <div>
                    <label htmlFor="confirm-password" className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Confirm password</label>
                    <Input
                      id="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      placeholder="••••••••"
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      className="h-11 mt-2 rounded-md border-border bg-transparent"
                    />
                  </div>
                  {error && (
                    <div className="rounded-md bg-destructive/10 border border-destructive/20 p-4 text-xs font-medium text-destructive">
                      {error}
                    </div>
                  )}
                  <Button type="submit" size="lg" className="w-full h-11 rounded-md font-semibold" disabled={loading}>
                    {loading ? 'Updating…' : 'Update password'}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  )
}