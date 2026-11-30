'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { api } from '@/lib/api-client'
import { Loader2, Shield, ShieldCheck, ShieldAlert, Key, Copy, CheckCircle, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'

type TwoFactorStatus = { enabled: boolean; secret: string | null; qr_code: string | null }

export default function TwoFactorPage() {
  const router = useRouter()
  const supabase = createClient()
  const [status, setStatus] = useState<'loading' | 'enabled' | 'disabled'>('loading')
  const [secret, setSecret] = useState<string | null>(null)
  const [qrCode, setQrCode] = useState<string | null>(null)
  const [otp, setOtp] = useState('')
  const [verifyLoading, setVerifyLoading] = useState(false)
  const [disableLoading, setDisableLoading] = useState(false)
  const [copied, setCopied] = useState(false)

  const fetchStatus = useCallback(async () => {
    try {
      const data = await api.get<TwoFactorStatus>('/users/2fa/status')
      setStatus(data.enabled ? 'enabled' : 'disabled')
      if (data.secret && !data.enabled) {
        setSecret(data.secret)
        setQrCode(data.qr_code)
      }
    } catch (err) {
      console.error('Failed to fetch 2FA status:', err)
      toast.error('Failed to load 2FA status')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const data = await api.get<TwoFactorStatus>('/users/2fa/status')
        if (!cancelled) {
          setStatus(data.enabled ? 'enabled' : 'disabled')
          if (data.secret && !data.enabled) {
            setSecret(data.secret)
            setQrCode(data.qr_code)
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to fetch 2FA status:', err)
          toast.error('Failed to load 2FA status')
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  async function handleSetup() {
    try {
      const data = await api.post<TwoFactorStatus>('/users/2fa/setup')
      setSecret(data.secret)
      setQrCode(data.qr_code)
      setStatus('disabled')
      toast.success('2FA setup initiated. Scan the QR code with your authenticator app.')
    } catch (err) {
      console.error('Failed to setup 2FA:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to setup 2FA')
    }
  }

  async function handleVerify() {
    if (!otp || otp.length !== 6) {
      toast.error('Please enter a 6-digit code')
      return
    }
    setVerifyLoading(true)
    try {
      await api.post('/users/2fa/verify', { otp })
      setStatus('enabled')
      setSecret(null)
      setQrCode(null)
      setOtp('')
      toast.success('2FA enabled successfully!')
    } catch (err) {
      console.error('Failed to verify 2FA:', err)
      toast.error(err instanceof Error ? err.message : 'Invalid code. Please try again.')
    } finally {
      setVerifyLoading(false)
    }
  }

  async function handleDisable() {
    setDisableLoading(true)
    try {
      await api.post('/users/2fa/disable')
      setStatus('disabled')
      toast.success('2FA disabled')
    } catch (err) {
      console.error('Failed to disable 2FA:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to disable 2FA')
    } finally {
      setDisableLoading(false)
    }
  }

  async function copySecret() {
    if (secret) {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  if (status === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <PageHeader
        title="Two-Factor Authentication"
        description="Add an extra layer of security to your account with TOTP-based 2FA."
      />

      {status === 'enabled' ? (
        <Card className="border-green-500/20">
          <CardHeader>
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-green-500" />
              <CardTitle>2FA Enabled</CardTitle>
            </div>
            <CardDescription>
              Your account is protected with two-factor authentication.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg bg-green-50 p-4 border border-green-200">
              <p className="text-sm text-green-800">
                <strong>Status:</strong> Active — Every login requires a 6-digit code from your authenticator app.
              </p>
            </div>
          </CardContent>
          <CardFooter>
            <Button variant="destructive" onClick={handleDisable} disabled={disableLoading}>
              {disableLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Disable 2FA
            </Button>
          </CardFooter>
        </Card>
      ) : (
        <>
          {secret && qrCode ? (
            <Card className="border-amber-500/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <ShieldAlert className="h-6 w-6 text-amber-500" />
                  <CardTitle>Setup in Progress</CardTitle>
                </div>
                <CardDescription>
                  Scan the QR code with your authenticator app, then enter the 6-digit code to verify.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="text-center">
                  <img src={qrCode} alt="2FA QR Code" className="mx-auto h-64 w-64" />
                </div>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-muted-foreground mb-2">
                      Secret Key (manual entry)
                    </label>
                    <div className="flex gap-2">
                      <Input
                        value={secret}
                        readOnly
                        className="font-mono text-sm flex-1"
                      />
                      <Button variant="outline" onClick={copySecret} size="sm">
                        {copied ? <CheckCircle className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        <span className="ml-1">{copied ? 'Copied' : 'Copy'}</span>
                      </Button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-muted-foreground mb-2">
                      6-Digit Code from Authenticator App
                    </label>
                    <Input
                      value={otp}
                      onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      maxLength={6}
                      className="text-center text-2xl font-mono tracking-widest"
                    />
                  </div>
                </div>
              </CardContent>
              <CardFooter className="flex justify-between">
                <Button variant="ghost" onClick={() => { setSecret(null); setQrCode(null); }}>
                  Cancel Setup
                </Button>
                <Button onClick={handleVerify} disabled={verifyLoading || otp.length !== 6}>
                  {verifyLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  Verify & Enable
                </Button>
              </CardFooter>
            </Card>
          ) : (
            <Card className="border-primary/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <Shield className="h-6 w-6 text-primary" />
                  <CardTitle>Enable Two-Factor Authentication</CardTitle>
                </div>
                <CardDescription>
                  Add an extra layer of security. You&apos;ll need a 6-digit code from an authenticator app (Google Authenticator, Authy, 1Password, etc.) each time you log in.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4 text-sm text-muted-foreground">
                  <p><strong>Step 1:</strong> Click &quot;Begin Setup&quot; to generate a secret key.</p>
                  <p><strong>Step 2:</strong> Scan the QR code with your authenticator app.</p>
                  <p><strong>Step 3:</strong> Enter the 6-digit code to verify and enable.</p>
                </div>
              </CardContent>
              <CardFooter>
                <Button onClick={handleSetup}>Begin Setup</Button>
              </CardFooter>
            </Card>
          )}
        </>
      )}
    </div>
  )
}