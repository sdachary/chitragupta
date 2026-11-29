'use client'

import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { EmptyState } from '@/components/ui/empty-state'
import { Download } from 'lucide-react'

export interface ReportColumn<T> {
  key: string
  label: string
  render: (item: T) => ReactNode
  headerClassName?: string
  cellClassName?: string
  align?: 'left' | 'right' | 'center'
}

interface ReportTableProps<T> {
  columns: ReportColumn<T>[]
  data: T[]
  keyExtractor: (item: T) => string
  countLabel: string
  onExport: () => void
  emptyIcon: ComponentType<{ className?: string }>
  emptyTitle?: string
  emptyHint?: string
}

export function ReportTable<T>({
  columns,
  data,
  keyExtractor,
  countLabel,
  onExport,
  emptyIcon,
  emptyTitle = 'No data found',
  emptyHint,
}: ReportTableProps<T>) {
  return (
    <Card className="border-border rounded-lg bg-background overflow-hidden">
      <div className="p-3 border-b border-border flex items-center justify-between">
        <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
          {countLabel}
        </span>
        <Button
          onClick={onExport}
          variant="outline"
          size="sm"
          className="h-8 rounded-lg border-border text-[10px] font-bold text-muted-foreground hover:bg-primary/10 hover:text-primary"
        >
          <Download className="h-3 w-3 mr-1" />
          Excel
        </Button>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/30">
            <TableRow className="border-border">
              {columns.map((col, i) => (
                <TableHead
                  key={col.key}
                  className={cn(
                    "h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground",
                    i === 0 && "px-6",
                    i === columns.length - 1 && col.align !== 'left' && "px-6",
                    col.align === 'right' && "text-right",
                    col.align === 'center' && "text-center",
                    col.headerClassName
                  )}
                >
                  {col.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((item) => (
              <TableRow key={keyExtractor(item)} className="border-border hover:bg-accent transition-colors">
                {columns.map((col, i) => (
                  <TableCell
                    key={col.key}
                    className={cn(
                      "text-xs font-medium text-muted-foreground",
                      i === 0 && "px-5 py-2",
                      i === columns.length - 1 && col.align !== 'left' && "px-5 py-2 text-right",
                      col.align === 'center' && "text-center",
                      col.cellClassName
                    )}
                  >
                    {col.render(item)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {data.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns.length}>
                  <EmptyState icon={emptyIcon} title={emptyTitle} hint={emptyHint} />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}
