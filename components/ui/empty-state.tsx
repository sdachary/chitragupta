import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Package, Receipt, BarChart3, FileText, Search, AlertCircle, CheckCircle, Mail, AlertTriangle } from 'lucide-react'

/* ============================================================
   EMPTY STATE — DESIGN.md §4.5
   Action-first: illustration + clear copy + primary CTA
   Not "No data" — "Create your first X →"
   ============================================================ */

interface EmptyStateProps {
  icon: ComponentType<{ className?: string }>
  title: string
  hint?: string
  action?: ReactNode
  variant?: 'default' | 'inline' | 'card'
  size?: 'sm' | 'md' | 'lg'
}

const iconMap: Record<string, ComponentType<{ className?: string }>> = {
  Package,
  Receipt,
  BarChart3,
  FileText,
  Search,
  AlertCircle,
  CheckCircle,
  Mail,
  AlertTriangle,
}

/* Default: centered, full-width (for page sections) */
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  variant = 'default',
  size = 'md'
}: EmptyStateProps) {
  const sizeClasses = {
    sm: 'gap-2 py-8 text-xs',
    md: 'gap-3 py-12 text-sm',
    lg: 'gap-4 py-16 text-base'
  }

  const iconSizes = {
    sm: 'h-8 w-8',
    md: 'h-12 w-12',
    lg: 'h-16 w-16'
  }

  const iconSize = iconSizes[size]

  if (variant === 'inline') {
    return (
      <div className={cn('flex items-center gap-3 p-4', sizeClasses[size])}>
        <span className={cn('shrink-0 grid place-items-center rounded-full bg-[var(--muted)]', iconSize)}>
          <Icon className="h-5 w-5 text-[var(--muted-foreground)]" />
        </span>
        <div className="min-w-0">
          <p className="font-medium text-foreground truncate">{title}</p>
          {hint && <p className="text-muted-foreground truncate">{hint}</p>}
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
    )
  }

  if (variant === 'card') {
    return (
      <div className={cn('rounded-md border border-[var(--border)] bg-[var(--card)] p-6 text-center', sizeClasses[size])}>
        <span className={cn('inline-grid place-items-center rounded-full bg-[var(--muted)] mx-auto mb-3', iconSize)}>
          <Icon className="h-6 w-6 text-[var(--muted-foreground)]" />
        </span>
        <p className="font-semibold text-foreground">{title}</p>
        {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
        {action && <div className="mt-4">{action}</div>}
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 py-12 text-center', sizeClasses[size])}>
      <span className={cn('inline-grid place-items-center rounded-full bg-[var(--muted)]', iconSize)}>
        <Icon className="h-6 w-6 text-[var(--muted-foreground)]" />
      </span>
      <div>
        <p className="font-semibold text-foreground">{title}</p>
        {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
      </div>
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/* Pre-composed empty states for common patterns */

export function EmptyStateNoData({
  resource = 'items',
  createLabel = 'Create',
  createHref,
  icon: Icon,
  ...props
}: {
  resource?: string
  createLabel?: string
  createHref?: string
  icon: ComponentType<{ className?: string }>
} & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={Icon}
      title={`No ${resource} yet`}
      hint={`Get started by creating your first ${resource.slice(0, -1)}.`}
      action={createHref && (
        <Button asChild>
          <a href={createHref}>{createLabel} {resource.slice(0, -1)}</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoResults({
  query,
  icon: Icon,
  ...props
}: {
  query?: string
  icon: ComponentType<{ className?: string }>
} & Omit<EmptyStateProps, 'icon' | 'title' | 'hint'>) {
  return (
    <EmptyState
      icon={Icon}
      title={query ? `No results for "${query}"` : 'No results found'}
      hint="Try adjusting your search or filters."
      {...props}
    />
  )
}

export function EmptyStateNoPermission({
  resource = 'this resource',
  icon: Icon,
  ...props
}: {
  resource?: string
  icon: ComponentType<{ className?: string }>
} & Omit<EmptyStateProps, 'icon' | 'title' | 'hint'>) {
  return (
    <EmptyState
      icon={Icon}
      title={`Can't access ${resource}`}
      hint="Contact your administrator for access."
      variant="card"
      size="lg"
      {...props}
    />
  )
}

/* Semantic empty state helpers with appropriate icons */

export function EmptyStateNoInvoices({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={FileText}
      title="No invoices yet"
      hint="Create your first invoice to get started."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Create invoice</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoInventory({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={Package}
      title="No inventory yet"
      hint="Add your first item to start tracking stock."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Add item</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoParties({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={FileText}
      title="No parties yet"
      hint="Add a customer or vendor to start billing."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Add party</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoPurchases({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={Package}
      title="No purchases yet"
      hint="Record a purchase bill to track expenses and TDS."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Record purchase</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoCustomers({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={FileText}
      title="No customers yet"
      hint="Add a customer to start billing."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Add customer</a>
        </Button>
      )}
      {...props}
    />
  )
}

export function EmptyStateNoStock({
  createHref,
  ...props
}: { createHref?: string } & Omit<EmptyStateProps, 'icon' | 'title' | 'hint' | 'action'>) {
  return (
    <EmptyState
      icon={Package}
      title="No stock items yet"
      hint="Add items to start tracking inventory."
      action={createHref && (
        <Button asChild>
          <a href={createHref}>Add item</a>
        </Button>
      )}
      {...props}
    />
  )
}