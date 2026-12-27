'use client'

import { Link2, ShieldCheck } from 'lucide-react'
import { CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

interface LoginCardHeaderProps {
  linking: boolean
  mode: 'login' | 'forgot'
}

export default function LoginCardHeader({ linking, mode }: LoginCardHeaderProps) {
  return (
    <CardHeader className="space-y-3 p-8">
      <div className="flex justify-between items-center">
        <CardTitle className="font-heading text-2xl font-bold tracking-tight text-foreground">
          {linking ? 'Link Your Account' : mode === 'login' ? 'Welcome Back' : 'Recover Password'}
        </CardTitle>
        {mode === 'login' && (
          <div className="h-8 w-8 bg-accent rounded-lg flex items-center justify-center text-primary">
            {linking ? <Link2 className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
          </div>
        )}
      </div>
      <CardDescription className="text-muted-foreground text-sm leading-relaxed">
        {linking
          ? 'You already have an account. Sign in to link it with Chitragupta.'
          : mode === 'login'
            ? 'Access your merchant dashboard to manage your sales and stock.'
            : 'Enter your email and we will send you a link to reset your password.'}
      </CardDescription>
    </CardHeader>
  )
}