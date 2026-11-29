'use client'

import { Loader2, ArrowLeft } from 'lucide-react'
import type { UseFormReturn } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { motion } from 'framer-motion'
import { EmailField } from './login-email-field'
import type { LoginFormValues } from './login-schema'

interface LoginForgotBodyProps {
  form: UseFormReturn<LoginFormValues>
  onForgotPassword: (values: LoginFormValues) => void
  loading: boolean
  error: string | null
  successMsg: string | null
  onBack: () => void
}

export function LoginForgotBody({ form, onForgotPassword, loading, error, successMsg, onBack }: LoginForgotBodyProps) {
  return (
    <motion.div
      key="forgot"
      initial={{ opacity: 0, x: 10 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -10 }}
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onForgotPassword)} className="space-y-5">
          <EmailField form={form} />
          {error && (
            <div className="rounded-md bg-destructive/10 border border-destructive/20 p-4 text-xs font-medium text-destructive">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-md bg-accent border border-primary/20 p-4 text-xs font-medium text-primary">
              {successMsg}
            </div>
          )}
          <Button type="submit" size="lg" className="w-full h-11 rounded-md font-semibold transition-all" disabled={loading}>
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              'Send Reset Link'
            )}
          </Button>
          <button
            type="button"
            onClick={onBack}
            className="w-full flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Sign In
          </button>
        </form>
      </Form>
    </motion.div>
  )
}