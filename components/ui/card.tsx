import * as React from "react"

import { cn } from "@/lib/utils"

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(
        "group/card flex flex-col gap-4 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card)] py-3 text-sm text-[var(--card-foreground)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:gap-2.5 data-[size=sm]:py-2 data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-md *:[img:last-child]:rounded-b-md",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-md px-3 group-data-[size=sm]/card:px-2.5 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-3 group-data-[size=sm]/card:[.border-b]:pb-2",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-heading text-base leading-snug font-semibold group-data-[size=sm]/card:text-sm",
        className
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-xs text-[var(--muted-foreground)]", className)}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-3 group-data-[size=sm]/card:px-2.5", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-md border-t bg-[var(--muted)]/50 p-3 group-data-[size=sm]/card:p-2",
        className
      )}
      {...props}
    />
  )
}

/* StatCard — Ledger panel per DESIGN.md §4:
   The number is the hero (display face, money numerals);
   a thin top rule carries tone; label is a small eyebrow beneath.
   No icon-chip, no icon above label. */
function StatCard({
  className,
  value,
  label,
  trend,
  trendUp = true,
  ...props
}: React.ComponentProps<"div"> & {
  value: React.ReactNode
  label: string
  trend?: string
  trendUp?: boolean
}) {
  return (
    <div
      data-slot="stat-card"
      className={cn(
        "relative overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card)] p-4 transition-[border-color,box-shadow] duration-150",
        "before:content-[''] before:absolute before:top-0 before:left-0 before:right-0 before:h-[2px] before:bg-[var(--primary)] before:opacity-0 before:transition-opacity before:duration-150",
        "hover:border-[var(--primary)] hover:shadow-[var(--sh1)] hover:before:opacity-100",
        className
      )}
      {...props}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-[var(--muted-foreground)]">
          {label}
        </p>
        {trend && (
          <span
            className={cn(
              "font-mono text-xs font-medium",
              trendUp ? "text-[var(--success)]" : "text-[var(--destructive)]"
            )}
          >
            {trendUp ? "▲" : "▼"} {trend}
          </span>
        )}
      </div>
      <p className="font-heading text-3xl font-bold tracking-tighter text-[var(--foreground)] font-mono tabular-nums mt-2">
        {value}
      </p>
    </div>
  )
}

export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  StatCard,
}