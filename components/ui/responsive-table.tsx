import type { ComponentType, ReactNode } from 'react'
import { Package } from 'lucide-react'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/ui/empty-state'

export interface Column<T> {
  key: string
  label: string
  render: (item: T) => React.ReactNode
  className?: string
  hideOnMobile?: boolean
}

interface ResponsiveTableProps<T> {
  columns: Column<T>[]
  data: T[]
  keyExtractor: (item: T) => string
  onRowClick?: (item: T) => void
  emptyMessage?: string
  emptyIcon?: ComponentType<{ className?: string }>
  emptyHint?: string
  emptyAction?: ReactNode
}

export function ResponsiveTable<T>({
  columns,
  data,
  keyExtractor,
  onRowClick,
  emptyMessage = 'No data found',
  emptyIcon,
  emptyHint,
  emptyAction,
}: ResponsiveTableProps<T>) {
  if (data.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon ?? Package}
        title={emptyMessage}
        hint={emptyHint}
        action={emptyAction}
      />
    )
  }

  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full">
          <thead className="bg-muted/30">
            <tr className="border-b border-border">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    "px-5 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground text-left",
                    col.className
                  )}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((item) => (
              <tr
                key={keyExtractor(item)}
                className={cn(
                  "border-b border-border/50 hover:bg-accent/50 transition-colors",
                  onRowClick && "cursor-pointer"
                )}
                onClick={() => onRowClick?.(item)}
              >
                {columns.map((col) => (
                  <td key={col.key} className={cn("px-5 py-3", col.className)}>
                    {col.render(item)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="md:hidden space-y-2">
        {data.map((item) => {
          const Component = onRowClick ? 'button' : 'div'
          return (
          <Component
            key={keyExtractor(item)}
            type={onRowClick ? 'button' : undefined}
            className={cn(
              "bg-card rounded-xl border border-border/50 p-4 space-y-2.5 text-left w-full",
              onRowClick && "cursor-pointer active:bg-accent"
            )}
            onClick={() => onRowClick?.(item)}
          >
            {columns.filter(col => !col.hideOnMobile).map((col) => (
              <div key={col.key} className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0 w-20">
                  {col.label}
                </span>
                <span className={cn("text-xs font-medium text-foreground text-right", col.className)}>
                  {col.render(item)}
                </span>
              </div>
            ))}
          </Component>
        )})}
      </div>
    </>
  )
}
