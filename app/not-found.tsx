import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { BrandMark } from '@/components/brand-mark'

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 text-center">
      <BrandMark className="h-14 w-14 mb-8" />
      <h1 className="text-6xl font-bold text-foreground tracking-tight mb-4">404</h1>
      <p className="text-muted-foreground mb-8 max-w-sm">
        This page does not exist or has been moved.
      </p>
      <Button asChild className="rounded-xl">
        <Link href="/dashboard">Go to Dashboard</Link>
      </Button>
    </div>
  )
}
