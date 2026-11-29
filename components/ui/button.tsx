import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import * as Slot from "@radix-ui/react-slot"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 font-mono text-xs font-medium tabular-nums whitespace-nowrap transition-colors duration-150 outline-none select-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--background)] text-[var(--foreground)] border border-[var(--border)] hover:bg-[var(--muted)] hover:border-[var(--primary)]",
        outline:
          "border border-[var(--border)] bg-transparent hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]",
        ghost:
          "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]",
        destructive:
          "bg-[var(--destructive)]/10 text-[var(--destructive)] border border-[var(--destructive)]/20 hover:bg-[var(--destructive)]/20",
        link: "text-[var(--primary)] underline-offset-2 hover:underline",
      },
      size: {
        default: "h-9 gap-1.5 px-3 rounded-md",
        xs: "h-6 gap-1 rounded-md px-2 text-xs",
        sm: "h-8 gap-1 rounded-md px-2.5 text-xs",
        lg: "h-10 gap-2 rounded-md px-4 text-sm",
        icon: "size-9 rounded-md",
        "icon-xs": "size-6 rounded-md",
        "icon-sm": "size-7 rounded-md",
        "icon-lg": "size-11 rounded-md",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/* Button-in-Button CTA Pattern (high-end-visual-design §4.B + §5.B)
   Primary CTAs with trailing arrow get nested icon circle:
   - Hover: icon-circle translates diagonally (translate-x-1 -translate-y-[1px]) + scale-105
   - Active: entire button scale-[0.98] (tactile press)
   Ghost buttons: no nested circle (text only) */
const btnIconCircleVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-full bg-current/10 transition-transform duration-150 ease-out",
  {
    variants: {
      size: {
        default: "w-8 h-8",
        sm: "w-7 h-7",
        lg: "w-9 h-9",
      },
    },
    defaultVariants: { size: "default" },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  trailingIcon,
  trailingIconSize = "default",
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    trailingIcon?: React.ReactNode
    trailingIconSize?: "default" | "sm" | "lg"
  }) {
  const isPrimary = variant === "default"

  // When asChild is true, we must use Slot.Root and can ONLY render props.children
  // (Slot requires exactly one child). In that case, we cannot render trailingIcon.
  if (asChild) {
    const Comp = Slot.Root
    return (
      <Comp
        data-slot="button"
        data-variant={variant}
        data-size={size}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    )
  }

  // Normal button (not asChild) - can render trailingIcon
  const showTrailingIcon = isPrimary && trailingIcon

  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(
        buttonVariants({ variant, size, className }),
        isPrimary && "relative overflow-hidden"
      )}
      {...props}
    >
      {props.children}
      {showTrailingIcon && (
        <span
          className={cn(
            btnIconCircleVariants({ size: trailingIconSize }),
            "btn-icon-circle",
            "group-hover:translate-x-1 group-hover:-translate-y-[1px] group-hover:scale-105",
            "group-active:scale-95",
            "transition-transform duration-150 ease-out"
          )}
          aria-hidden="true"
        >
          {trailingIcon}
        </span>
      )}
    </button>
  )
}

export { Button, buttonVariants }