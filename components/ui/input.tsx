import * as React from "react"

import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus-visible:border-[var(--primary)] focus-visible:ring-1 focus-visible:ring-[var(--ring)] focus-visible:ring-[var(--primary)]/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-[var(--input)] disabled:opacity-50 aria-invalid:border-[var(--destructive)] aria-invalid:ring-3 aria-invalid:ring-[var(--destructive)]/20 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-[var(--input)]/50 disabled:opacity-50",
        type === "number" && "font-mono tabular-nums",
        className
      )}
      {...props}
    />
  )
}

export { Input }