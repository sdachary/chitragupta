import { cn } from '@/lib/utils'
import { CheckCircle } from 'lucide-react'

interface StepperProps {
  steps: string[]
  current: number
}

export default function Stepper({ steps, current }: StepperProps) {
  return (
    <div className="md:hidden">
      <div className="flex items-center justify-between px-1 mb-4">
        {steps.map((s, i) => (
          <div key={s} className="flex items-center gap-1.5">
            <div className={cn(
              "h-7 w-7 rounded-full flex items-center justify-center text-[10px] font-bold transition-all",
              i === current ? "bg-primary text-primary-foreground" :
              i < current ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
            )}>
              {i < current ? <CheckCircle className="h-3.5 w-3.5" /> : i + 1}
            </div>
            <span className={cn(
              "text-[10px] font-bold",
              i === current ? "text-foreground" : "text-muted-foreground"
            )}>
              {s}
            </span>
            {i < steps.length - 1 && <div className="w-6 h-px bg-border mx-1" />}
          </div>
        ))}
      </div>
    </div>
  )
}