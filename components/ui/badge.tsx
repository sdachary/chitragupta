import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-transparent px-2 py-0.5 text-xs font-mono font-medium whitespace-nowrap tabular-nums transition-colors focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-[var(--primary)] text-[var(--primary-foreground)]",
        success: "bg-[var(--success)] text-[var(--success-foreground)]",
        warning: "bg-[var(--warning)] text-[var(--warning-foreground)]",
        destructive: "bg-[var(--destructive)] text-[var(--destructive-foreground)]",
        info: "bg-[var(--blue)] text-[var(--blue-foreground)]",
        neutral: "bg-[var(--muted)] text-[var(--muted-foreground)] border border-[var(--border)]",
        outline: "border border-[var(--border)] bg-transparent",
      }
    },
    defaultVariants: {
      variant: "neutral"
    }
  }
)

function Badge({
  className,
  variant = "neutral",
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }