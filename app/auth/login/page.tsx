'use client'

import { Suspense, useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { motion, AnimatePresence } from 'framer-motion'
import { Skeleton } from '@/components/ui/skeleton'
import { loginSchema, type LoginFormValues } from './login-schema'
import { LoginCredentialsBody } from './login-credentials-body'
import { LoginForgotBody } from './login-forgot-body'
import { BrandMark } from '@/components/brand-mark'
import Link from 'next/link'

function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<'login' | 'forgot'>('login')
  const [showPassword, setShowPassword] = useState(false)
  const supabase = createClient()
  const linking = searchParams.get('linking') === 'true'

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })

  useEffect(() => {
    const email = searchParams.get('email')
    if (email) {
      form.setValue('email', email)
    }
  }, [searchParams, form])

  async function linkProfile() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return

    const apiBaseUrl = process.env.NEXT_PUBLIC_CHITRAGUPTA_API_URL || process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '')
    await fetch(`${apiBaseUrl}/api/link-profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ app: 'chitragupta', profile_data: {} }),
    })
  }

  async function onSubmit(values: LoginFormValues) {
    setLoading(true)
    setError(null)

    const { error, data } = await supabase.auth.signInWithPassword({
      email: values.email,
      password: values.password,
    })

    if (error) {
      setError(error.message)
      setLoading(false)
    } else if (data.user) {
      if (linking) {
        await linkProfile()
      }
      router.push('/dashboard')
      router.refresh()
    }
  }

  async function onForgotPassword(values: LoginFormValues) {
    setLoading(true)
    setError(null)
    setSuccessMsg(null)

    const { error } = await supabase.auth.resetPasswordForEmail(values.email, {
      redirectTo: `${window.location.origin}/auth/reset-password`,
    })

    setLoading(false)
    if (error) {
      setError(error.message)
    } else {
      setSuccessMsg('Password reset link sent! Check your email.')
    }
  }

  return (
    <main id="main-content" className="flex min-h-dvh bg-background overflow-hidden relative">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>
      <div className="fixed inset-0 pointer-events-none z-0 auth-ambient" aria-hidden />

      <div className="flex-1 flex items-center justify-center p-6 relative z-10">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="w-full max-w-md"
        >
          <div className="flex justify-center mb-8">
            <BrandMark className="h-12 w-12" />
          </div>

          <Card className="border border-border rounded-xl overflow-hidden bg-card">
            <CardHeader className="space-y-3 p-8 pb-4">
              <CardTitle className="font-heading text-2xl font-bold tracking-tight text-foreground">
                {linking ? 'Link Your Account' : mode === 'login' ? 'Welcome Back' : 'Recover Password'}
              </CardTitle>
              <CardDescription className="text-muted-foreground text-sm leading-relaxed">
                {linking
                  ? 'You already have an account. Sign in to link it with Chitragupta.'
                  : mode === 'login'
                    ? 'Access your dashboard to manage billing, stock, and compliance.'
                    : 'Enter your email and we will send you a link to reset your password.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-8 pb-8">
              <h1 className="sr-only">Log in to Chitragupta</h1>
              <AnimatePresence mode="wait">
                {mode === 'login' ? (
                  <LoginCredentialsBody
                    form={form}
                    onSubmit={onSubmit}
                    loading={loading}
                    error={error}
                    linking={linking}
                    showPassword={showPassword}
                    onTogglePassword={() => setShowPassword(!showPassword)}
                    onForgot={() => setMode('forgot')}
                  />
                ) : (
                  <LoginForgotBody
                    form={form}
                    onForgotPassword={onForgotPassword}
                    loading={loading}
                    error={error}
                    successMsg={successMsg}
                    onBack={() => setMode('login')}
                  />
                )}
              </AnimatePresence>
            </CardContent>
            <CardFooter className="flex flex-col p-8 pt-0 border-t border-border/50">
              <div className="pt-6 text-center">
                {linking ? (
                  <p className="text-sm text-muted-foreground">
                    Not you?{' '}
                    <Link href="/auth/signup" className="text-primary font-semibold hover:underline transition-all">
                      Use a different email
                    </Link>
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    New to Chitragupta?{' '}
                    <Link href="/auth/signup" className="text-primary font-semibold hover:underline transition-all">
                      Create an account
                    </Link>
                  </p>
                )}
              </div>
            </CardFooter>
          </Card>

          <div className="mt-8 flex items-center justify-center text-muted-foreground/60">
            <p className="text-xs font-semibold uppercase tracking-widest">GST billing & inventory for Indian merchants</p>
          </div>
        </motion.div>
      </div>
    </main>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex min-h-dvh items-center justify-center bg-background"><div className="w-full max-w-md space-y-6 px-6"><div className="flex justify-center"><Skeleton className="h-12 w-12 rounded-md" /></div><Skeleton className="h-[400px] w-full rounded-xl" /></div></div>}>
      <LoginForm />
    </Suspense>
  )
}