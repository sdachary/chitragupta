import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import type { ComponentType } from 'react'

interface IconInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  icon: ComponentType<{ className?: string }>
  containerClassName?: string
}

export default function IconInput({ icon: Icon, containerClassName, className, ...props }: IconInputProps) {
  return (
    <div className={cn("relative", containerClassName)}>
      <Icon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
      <Input className={cn("pl-10", className)} {...props} />
    </div>
  )
}