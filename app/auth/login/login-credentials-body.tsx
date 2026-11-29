'use client'

import { Loader2, Link2, Eye, EyeOff } from 'lucide-react'
import type { UseFormReturn } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { motion } from 'framer-motion'
import { EmailField } from './login-email-field'
import type { LoginFormValues } from './login-schema'

interface LoginCredentialsBodyProps {
  form: UseFormReturn<LoginFormValues>
  onSubmit: (values: LoginFormValues) => void
  loading: boolean
  error: string | null
  linking: boolean
  showPassword: boolean
  onTogglePassword: () => void
  onForgot: () => void
}

export function LoginCredentialsBody({ form, onSubmit, loading, error, linking, showPassword, onTogglePassword, onForgot }: LoginCredentialsBodyProps) {
  return (
    <motion.div
      key="login"
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 10 }}
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          <EmailField form={form} />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <div className="flex justify-between items-center">
                  <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Password</FormLabel>
                  <button
                    type="button"
                    onClick={onForgot}
                    className="text-xs font-semibold text-primary hover:text-primary/80 transition-colors"
                  >
                    Forgot?
                  </button>
                </div>
                <FormControl>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      placeholder="••••••••"
                      className="h-11 rounded-xl border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all pr-10"
                      {...field}
                    />
                    <button type="button" onClick={onTogglePassword} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </FormControl>
                <FormMessage className="text-[10px]" />
              </FormItem>
            )}
          />
          {linking && (
            <div className="rounded-md bg-accent border border-primary/20 p-3 text-xs text-foreground flex items-center gap-2">
              <Link2 className="h-4 w-4 text-primary shrink-0" />
              <span>Your existing sign-in credentials work here too. Sign in to link this app.</span>
            </div>
          )}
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
              'Sign In to Dashboard'
            )}
          </Button>
        </form>
      </Form>
    </motion.div>
  )
}