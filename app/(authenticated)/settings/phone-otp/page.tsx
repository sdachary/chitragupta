'use client'

import { useState, useEffect, useCallback } from 'react'
import { fetchWithAuthJson } from '@/lib/api-client'
import { Loader2, Phone, ShieldCheck, ShieldAlert, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { toast } from 'sonner'

interface PhoneStatus {
  phone_number: string | null
  phone_verified: boolean
}

interface PhoneOTPSendResponse {
  expires_at: string
}

export default function PhoneOTPPage() {
  const [status, setStatus] = useState<'loading' | 'verified' | 'unverified'>('loading')
  const [phoneNumber, setPhoneNumber] = useState<string | null>(null)
  const [otp, setOtp] = useState('')
  const [verifyLoading, setVerifyLoading] = useState(false)
  const [sendLoading, setSendLoading] = useState(false)
  const [removeLoading, setRemoveLoading] = useState(false)
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [countdown, setCountdown] = useState(0)

  const fetchStatus = useCallback(async () => {
    try {
      const data = await fetchWithAuthJson<PhoneStatus>('/api/v1/auth/phone/status')
      if (data.phone_verified && data.phone_number) {
        setStatus('verified')
        setPhoneNumber(data.phone_number)
      } else {
        setStatus('unverified')
        setPhoneNumber(null)
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to fetch phone status:', err)
      toast.error('Failed to load phone status')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!cancelled) await fetchStatus()
    }
    load()
    return () => { cancelled = true }
  }, [fetchStatus])

  // Countdown timer for OTP expiry
  useEffect(() => {
    if (!expiresAt) return
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
      setCountdown(remaining)
      if (remaining === 0) {
        clearInterval(interval)
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [expiresAt])

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  async function handleSendOTP() {
    const phone = prompt('Enter your 10-digit Indian mobile number:')
    if (!phone) return
    if (!/^[6-9]\d{9}$/.test(phone)) {
      toast.error('Invalid mobile number format')
      return
    }

    setSendLoading(true)
    try {
      const data = await fetchWithAuthJson<PhoneOTPSendResponse>('/api/v1/auth/phone/send', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phone }),
      })
      setPhoneNumber(phone)
      setExpiresAt(data.expires_at)
      setStatus('unverified')
      toast.success('OTP sent successfully')
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to send OTP:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to send OTP')
    } finally {
      setSendLoading(false)
    }
  }

  async function handleVerify() {
    if (!otp || otp.length !== 6 || !phoneNumber) {
      toast.error('Please enter a 6-digit OTP')
      return
    }

    setVerifyLoading(true)
    try {
      await fetchWithAuthJson('/api/v1/auth/phone/verify', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phoneNumber, otp }),
      })
      setStatus('verified')
      setOtp('')
      setExpiresAt(null)
      toast.success('Phone number verified successfully!')
      fetchStatus()
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to verify OTP:', err)
      toast.error(err instanceof Error ? err.message : 'Invalid OTP')
    } finally {
      setVerifyLoading(false)
    }
  }

  async function handleResend() {
    if (!phoneNumber) return
    setSendLoading(true)
    try {
      const data = await fetchWithAuthJson<PhoneOTPSendResponse>('/api/v1/auth/phone/send', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phoneNumber }),
      })
      setExpiresAt(data.expires_at)
      toast.success('OTP resent successfully')
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to resend OTP:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to resend OTP')
    } finally {
      setSendLoading(false)
    }
  }

  async function handleRemove() {
    if (!confirm('Are you sure you want to remove your phone number?')) return
    setRemoveLoading(true)
    try {
      await fetchWithAuthJson('/api/v1/auth/phone', {
        method: 'DELETE',
      })
      setStatus('unverified')
      setPhoneNumber(null)
      setOtp('')
      setExpiresAt(null)
      toast.success('Phone number removed')
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') console.error('Failed to remove phone:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to remove phone')
    } finally {
      setRemoveLoading(false)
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
        title="Phone Verification"
        description="Verify your phone number for additional security and notifications."
      />

      {status === 'verified' ? (
        <Card className="border-green-500/20">
          <CardHeader>
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-green-500" />
              <CardTitle>Phone Verified</CardTitle>
            </div>
            <CardDescription>
              Your phone number is verified and ready for notifications.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg bg-green-50 p-4 border border-green-200">
              <p className="text-sm text-green-800">
                <strong>Status:</strong> Verified
              </p>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <Phone className="h-5 w-5 text-muted-foreground" />
                <span className="font-mono text-lg">{phoneNumber}</span>
              </div>
              <Button variant="outline" onClick={handleRemove} disabled={removeLoading}>
                {removeLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Remove Phone
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {phoneNumber && !expiresAt ? (
            <Card className="border-amber-500/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <ShieldAlert className="h-6 w-6 text-amber-500" />
                  <CardTitle>Verification Pending</CardTitle>
                </div>
                <CardDescription>
                  We sent an OTP to {phoneNumber}. Enter it below to verify.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-muted-foreground mb-2">
                    6-Digit OTP
                  </label>
                  <Input
                    value={otp}
                    onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    maxLength={6}
                    className="text-center text-2xl font-mono tracking-widest"
                  />
                </div>
                <div className="flex gap-2">
                  <Button onClick={handleVerify} disabled={verifyLoading || otp.length !== 6}>
                    {verifyLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Verify
                  </Button>
                  <Button variant="outline" onClick={handleResend} disabled={sendLoading}>
                    {sendLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <RotateCcw className="h-4 w-4 mr-2" />}
                    Resend OTP
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Didn&apos;t receive the code? Click &ldquo;Resend OTP&rdquo; to get a new one.
                </p>
              </CardContent>
              <CardFooter className="flex justify-between">
                <Button variant="ghost" onClick={() => { setPhoneNumber(null); setOtp(''); }}>
                  Change Number
                </Button>
              </CardFooter>
            </Card>
          ) : (
            <>
              {phoneNumber && expiresAt && (
                <Card className="border-amber-500/20">
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <ShieldAlert className="h-6 w-6 text-amber-500" />
                      <CardTitle>Verification Pending</CardTitle>
                    </div>
                    <CardDescription>
                      We sent an OTP to {phoneNumber}. Enter it below to verify.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-lg bg-amber-50 p-4 border border-amber-200 flex items-center justify-between">
                      <div>
                        <p className="text-sm text-amber-800 font-medium">OTP expires in:</p>
                        <p className="text-2xl font-mono font-bold text-amber-700">{formatCountdown(countdown)}</p>
                      </div>
                      <Button variant="outline" onClick={handleResend} disabled={sendLoading || countdown > 0}>
                        {sendLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <RotateCcw className="h-4 w-4 mr-2" />}
                        Resend OTP
                      </Button>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-muted-foreground mb-2">
                        6-Digit OTP
                      </label>
                      <Input
                        value={otp}
                        onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="123456"
                        maxLength={6}
                        className="text-center text-2xl font-mono tracking-widest"
                      />
                    </div>
                    <Button onClick={handleVerify} disabled={verifyLoading || otp.length !== 6} className="w-full">
                      {verifyLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                      Verify
                    </Button>
                    <p className="text-sm text-muted-foreground text-center">
                      Didn&apos;t receive the code? Wait for the timer or click &ldquo;Resend OTP&rdquo; when available.
                    </p>
                  </CardContent>
                  <CardFooter className="flex justify-between">
                    <Button variant="ghost" onClick={() => { setPhoneNumber(null); setOtp(''); setExpiresAt(null); }}>
                      Change Number
                    </Button>
                  </CardFooter>
                </Card>
              )}
              {!phoneNumber && (
                <Card className="border-primary/20">
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <Phone className="h-6 w-6 text-primary" />
                      <CardTitle>Add Phone Number</CardTitle>
                    </div>
                    <CardDescription>
                      Verify your phone number to receive OTP-based login and important notifications.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4 text-sm text-muted-foreground">
                      <p><strong>Step 1:</strong> Click &ldquo;Send OTP&rdquo; and enter your 10-digit mobile number.</p>
                      <p><strong>Step 2:</strong> Enter the 6-digit OTP you receive via SMS.</p>
                      <p><strong>Step 3:</strong> Your phone will be verified and ready for use.</p>
                    </div>
                  </CardContent>
                  <CardFooter>
                    <Button onClick={handleSendOTP} disabled={sendLoading}>
                      {sendLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                      Send OTP
                    </Button>
                  </CardFooter>
                </Card>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}