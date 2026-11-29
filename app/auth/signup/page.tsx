'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import * as z from 'zod'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { Input } from '@/components/ui/input'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import Link from 'next/link'
import { Loader2, Store, User, Mail, Lock, Eye, EyeOff } from 'lucide-react'
import { motion } from 'framer-motion'
import IconInput from '@/components/shared/icon-input'
import { BrandMark } from '@/components/brand-mark'
import { setCachedProfile } from '@/lib/utils'

const signupSchema = z.object({
  shopName: z.string().min(2, 'Shop name is required'),
  ownerName: z.string().min(2, 'Owner name is required'),
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  // DPDP: no guardian-consent flow exists, so signup is 18+. The DB CHECK is
  // the real gate; this is the readable error. Native date input, no picker lib.
  dob: z.string().min(1, 'Date of birth is required').refine((s) => {
    const d = new Date(s + 'T00:00:00')
    if (Number.isNaN(d.getTime())) return false
    const cutoff = new Date()
    cutoff.setFullYear(cutoff.getFullYear() - 18)
    return d <= cutoff
  }, 'You must be 18 or older to create an account'),
  consent: z.literal(true, { message: 'You must consent to data processing' }),
})

export default function SignupPage() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const supabase = createClient()
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current)
    }
  }, [])

  const form = useForm<z.infer<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      shopName: '',
      ownerName: '',
      email: '',
      password: '',
      dob: '',
      consent: false as true,
    },
  })

  async function onSubmit(values: z.infer<typeof signupSchema>) {
    setLoading(true)
    setError(null)

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        data: {
          shop_name: values.shopName,
          owner_name: values.ownerName,
        },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    })

    if (authError) {
      if (authError.message?.toLowerCase().includes('already registered') || authError.message?.toLowerCase().includes('already exists')) {
        router.push(`/auth/login?email=${encodeURIComponent(values.email)}&linking=true`)
        return
      }
      setError(authError.message)
      setLoading(false)
      return
    }

    if (authData.user) {
      setCachedProfile({ owner_name: values.ownerName, shop_name: values.shopName })
      try {
        // id is a generated uuid now; the auth provider's identifier goes in
        // auth_user_id. Upserting on auth_user_id makes a repeated signup with
        // the same account update the existing merchant instead of failing on
        // the uuid primary key.
        await supabase.from('merchant_profile').upsert({
          auth_user_id: authData.user.id,
          owner_name: values.ownerName,
          shop_name: values.shopName,
          email: values.email,
          date_of_birth: values.dob,
        }, { onConflict: 'auth_user_id' })
        // Server-side consent (timestamps, version, IP/UA, audit). Failures
        // only warn — the user is already registered; evidence backfills later.
        const consentRes = await fetch('/api/consent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            features: ['profile_storage', 'invoice_data', 'email_updates', 'customer_data'],
            granted: true,
          }),
        })
        if (!consentRes.ok) console.warn('[signup] Consent record request failed:', consentRes.status)
      } catch (e) {
        console.warn('[signup] Consent record insert failed:', e)
      }

      redirectTimerRef.current = setTimeout(() => {
        router.push('/dashboard')
        router.refresh()
      }, 2000)
    }
  }

  return (
    <main id="main-content" className="flex min-h-dvh bg-background overflow-hidden relative">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>
      {/* Decorative background wash — tokens live in globals.css, not inline. */}
      <div className="fixed inset-0 pointer-events-none z-0 auth-ambient" aria-hidden />

      <div className="flex-1 flex items-center justify-center p-6 relative z-10">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="w-full max-w-md"
        >
          <div className="flex justify-center mb-8">
            <Link href="/" className="flex items-center gap-3 group">
              <BrandMark className="h-12 w-12" />
              <h1 className="font-heading text-3xl font-bold tracking-tight text-foreground">Bepara</h1>
            </Link>
          </div>

          <Card className="border border-border rounded-lg overflow-hidden bg-card">
            <CardHeader className="space-y-3 p-8">
              <CardTitle className="font-heading text-2xl font-bold tracking-tight text-foreground">Create merchant account</CardTitle>
              <CardDescription className="text-muted-foreground text-sm leading-relaxed">
                Add your shop and start billing. Takes about two minutes.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-8 pb-8">
              <Form {...form}>
                <form onSubmit={(e) => { e.preventDefault(); form.handleSubmit(onSubmit)(e) }} className="space-y-5">
                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="shopName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Shop Name</FormLabel>
                          <FormControl>
                            <IconInput
                              id="shopName"
                              icon={Store}
                              placeholder="Retail Co."
                              className="h-11 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage className="text-[10px]" />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="ownerName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Owner Name</FormLabel>
                          <FormControl>
                            <IconInput
                              id="ownerName"
                              icon={User}
                              placeholder="John Doe"
                              className="h-11 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage className="text-[10px]" />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={form.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Email Address</FormLabel>
                        <FormControl>
                            <IconInput
                              id="email"
                              icon={Mail}
                              type="email"
                              placeholder="name@business.com"
                            className="h-11 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage className="text-[10px]" />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="password"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Password</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                              id="password"
                              type={showPassword ? "text" : "password"}
                              placeholder="••••••••"
                              className="h-11 pl-10 pr-10 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
                              {...field}
                            />
                            <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </FormControl>
                        <FormMessage className="text-[10px]" />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="dob"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Date of Birth</FormLabel>
                        <FormControl>
                          <Input
                            id="dob"
                            type="date"
                            max={new Date().toISOString().split('T')[0]}
                            className="h-11 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage className="text-[10px]" />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="consent"
                    render={({ field }) => (
                      <FormItem>
                          <div className="flex items-start gap-3 rounded-md bg-muted/30 border border-border p-4">
                          <FormControl>
                            <input
                              id="consent"
                              type="checkbox"
                              checked={field.value as boolean}
                              onChange={field.onChange}
                              className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary/20"
                            />
                          </FormControl>
                          <label htmlFor="consent" className="text-xs text-muted-foreground leading-relaxed cursor-pointer select-none">
                            I consent to processing of my business and customer data per{' '}
                            <Link href="/privacy" className="text-primary hover:underline font-medium">
                              Privacy Policy
                            </Link>
                          </label>
                        </div>
                        <FormMessage className="text-[10px]" />
                      </FormItem>
                    )}
                  />

                  {error && (
                    <motion.div 
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="rounded-md bg-destructive/10 border border-destructive/20 p-4 text-xs font-medium text-destructive"
                    >
                      {error}
                    </motion.div>
                  )}

                  <Button type="submit" size="lg" className="w-full h-11 rounded-md font-semibold transition-all" disabled={loading}>
                    {loading ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      'Create account'
                    )}
                  </Button>
                </form>
              </Form>
            </CardContent>
            <CardFooter className="flex flex-col p-8 pt-0 border-t border-border/50">
              <div className="pt-6 text-center">
                <p className="text-sm text-muted-foreground">
                  Already have an account?{' '}
                  <Link href="/auth/login" className="text-primary font-semibold hover:underline transition-all">
                    Sign in here
                  </Link>
                </p>
              </div>
            </CardFooter>
          </Card>
          
          <div className="mt-8 flex items-center justify-center text-muted-foreground/60">
            <p className="text-xs font-semibold uppercase tracking-widest">GST billing for Indian merchants</p>
          </div>
        </motion.div>
      </div>
    </main>
  )
}
