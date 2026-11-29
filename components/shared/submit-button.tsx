import { Button } from '@/components/ui/button'
import { Loader2 } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'

interface SubmitButtonProps {
  onClick: () => void
  loading: boolean
  label: ReactNode
  icon?: ComponentType<{ className?: string }>
  className?: string
}

export default function SubmitButton({ onClick, loading, label, icon: Icon, className }: SubmitButtonProps) {
  return (
    <Button onClick={onClick} disabled={loading} className={className}>
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : (
        <div className="flex items-center gap-2">
          {Icon && <Icon className="h-5 w-5" />}
          {label}
        </div>
      )}
    </Button>
  )
}