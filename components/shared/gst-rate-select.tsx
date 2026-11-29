import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

const GST_RATES = [0, 5, 12, 18, 28] as const

interface GstRateSelectProps {
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  triggerId?: string
  size?: 'sm' | 'lg'
  triggerClassName?: string
}

export default function GstRateSelect({ value, onValueChange, placeholder = '0%', triggerId, size = 'lg', triggerClassName }: GstRateSelectProps) {
  const isLg = size === 'lg'
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger
        id={triggerId}
        className={cn(
          "border-border",
          isLg
            ? "h-10 rounded-lg bg-background text-sm font-bold"
            : "h-8 rounded-md bg-background/50 focus:bg-background transition-all text-xs font-bold",
          triggerClassName
        )}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {GST_RATES.map(rate => (
          <SelectItem key={rate} value={rate.toString()} className={isLg ? "text-sm font-bold" : "text-xs font-bold"}>
            {rate}%
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}