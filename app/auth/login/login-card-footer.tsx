'use client'

import Link from 'next/link'
import { CardFooter } from '@/components/ui/card'

interface LoginCardFooterProps {
  linking: boolean
}

export default function LoginCardFooter({ linking }: LoginCardFooterProps) {
  return (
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
  )
}