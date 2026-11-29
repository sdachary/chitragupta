'use client'

import { Plus, Receipt, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import GstRateSelect from '@/components/shared/gst-rate-select'
import { ItemSelect, BatchSelect } from './billing-controls'
import { batchesForOption, pickFefoBatch, todayIso, type StockBatchRow, type StockOption } from '@/lib/stock'
import {
  validatePrice,
  validateWholeNumber,
  type BillingItem,
  type BillingMode,
} from './billing-common'

interface ItemsFormProps {
  mode: BillingMode
  items: BillingItem[]
  availableStock: StockOption[]
  batches: StockBatchRow[]
  stockLoading: boolean
  className?: string
  onAddItem: () => void
  onRemoveItem: (index: number) => void
  onUpdateItem: (index: number, field: string, value: string | number) => void
  onSelectItem: (index: number, option: StockOption) => void
  onSelectBatch: (index: number, batch: StockBatchRow | null) => void
}

/** Batches a line can draw on, plus whether we suggested one (FEFO). */
function lineBatches(
  batches: StockBatchRow[],
  options: StockOption[],
  line: BillingItem,
): { batches: StockBatchRow[]; suggestedId: string } {
  const option = options.find(o => o.key === (line.variant_id || line.stock_id))
  if (!option) return { batches: [], suggestedId: '' }
  const available = batchesForOption(batches, option)
  const pick = pickFefoBatch(available, { today: todayIso(), quantity: Number(line.quantity) })
  return { batches: available, suggestedId: pick?.id || '' }
}

/** Lot row for one invoice line. Renders nothing when the item has no lots. */
function LineBatches({
  index,
  items,
  availableStock,
  batches,
  onSelectBatch,
  size,
}: {
  index: number
  items: BillingItem[]
  availableStock: StockOption[]
  batches: StockBatchRow[]
  onSelectBatch: (index: number, batch: StockBatchRow | null) => void
  size: 'sm' | 'lg'
}) {
  const line = items[index]
  const { batches: lots, suggestedId } = lineBatches(batches, availableStock, line)
  if (lots.length === 0) return null
  return (
    <div>
      <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
        Lot / Batch
      </label>
      <BatchSelect
        value={line.batch_id}
        batches={lots}
        suggestedId={line.batch_id || suggestedId}
        today={todayIso()}
        onChange={(batch) => onSelectBatch(index, batch)}
        size={size}
      />
    </div>
  )
}

export function MobileItemsCard({ mode, items, availableStock, batches, stockLoading, onAddItem, onRemoveItem, onUpdateItem, onSelectItem, onSelectBatch }: ItemsFormProps) {
  return (
    <Card className="border border-border/50 shadow-sm rounded-lg bg-background">
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <Receipt className="h-4 w-4 text-primary" />
          Add Items
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        {items.map((item, index) => (
          <div key={item.id} className="bg-muted rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <ItemSelect
                value={item.variant_id || item.stock_id}
                onChange={(option) => onSelectItem(index, option)}
                availableStock={availableStock}
                stockLoading={stockLoading}
                size="lg"
              />
              {items.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => onRemoveItem(index)}
                  className="h-11 w-11 ml-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
            <LineBatches
              index={index}
              items={items}
              availableStock={availableStock}
              batches={batches}
              onSelectBatch={onSelectBatch}
              size="lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="b-qty" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">Qty</label>
                <Input
                  id="b-qty"
                  type="text"
                  inputMode="numeric"
                  value={item.quantity}
                  onChange={(e) => onUpdateItem(index, 'quantity', validateWholeNumber(e.target.value))}
                  className="h-11 rounded-lg border-border bg-background text-sm font-bold text-center"
                />
              </div>
              <div>
                <label htmlFor="b-price" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">Price (₹)</label>
                <Input
                  id="b-price"
                  type="text"
                  inputMode="decimal"
                  value={item.unit_price}
                  onChange={(e) => onUpdateItem(index, 'unit_price', validatePrice(e.target.value))}
                  className="h-11 rounded-lg border-border bg-background text-sm font-bold"
                  placeholder="0.00"
                />
              </div>
            </div>
            {mode === 'GST Bill' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="b-hsn" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">HSN</label>
                  <Input
                    id="b-hsn"
                    value={item.hsn_code || ''}
                    onChange={(e) => onUpdateItem(index, 'hsn_code', e.target.value)}
                    className="h-11 rounded-lg border-border bg-background text-sm font-bold"
                    placeholder="HSN"
                    maxLength={8}
                  />
                </div>
                <div>
                  <label htmlFor="b-gst" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">GST %</label>
                  <GstRateSelect
                    value={item.gst_rate.toString()}
                    onValueChange={(value) => onUpdateItem(index, 'gst_rate', parseFloat(value))}
                    placeholder="GST %"
                    triggerId="b-gst"
                    triggerClassName="h-11"
                  />
                </div>
              </div>
            )}
            <p className="text-sm font-bold text-foreground text-right tabular-nums">₹{item.total_price.toFixed(2)}</p>
          </div>
        ))}
        <Button
          variant="outline"
          onClick={onAddItem}
          className="w-full h-11 rounded-lg border-border text-xs font-bold text-muted-foreground hover:bg-accent hover:text-primary hover:border-primary/30 transition-all"
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Line Item
        </Button>
      </CardContent>
    </Card>
  )
}

export function DesktopItemsTable({ mode, items, availableStock, batches, stockLoading, className, onAddItem, onRemoveItem, onUpdateItem, onSelectItem, onSelectBatch }: ItemsFormProps) {
  return (
    <Card className={cn("hidden md:block lg:col-span-2 border border-border/50 shadow-sm rounded-lg overflow-hidden bg-background", className)}>
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <Receipt className="h-4 w-4 text-primary" />
          Line Items
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/30">
              <TableRow className="border-border">
                <TableHead className="px-6 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Item Name</TableHead>
                <TableHead className="w-40 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Lot</TableHead>
                <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Qty</TableHead>
                <TableHead className="w-28 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Price (₹)</TableHead>
                {mode === 'GST Bill' && <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">HSN</TableHead>}
                {mode === 'GST Bill' && <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">GST %</TableHead>}
                <TableHead className="px-6 h-10 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</TableHead>
                <TableHead className="w-10 h-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={item.id} className="border-border hover:bg-accent transition-colors">
                  <TableCell className="px-5 py-2">
                    <ItemSelect
                      value={item.variant_id || item.stock_id}
                      onChange={(option) => onSelectItem(index, option)}
                      availableStock={availableStock}
                      stockLoading={stockLoading}
                      size="sm"
                    />
                  </TableCell>
                  <TableCell className="py-2">
                    <LineBatches
                      index={index}
                      items={items}
                      availableStock={availableStock}
                      batches={batches}
                      onSelectBatch={onSelectBatch}
                      size="sm"
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={item.quantity}
                      onChange={(e) => onUpdateItem(index, 'quantity', validateWholeNumber(e.target.value))}
                      className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-bold text-center"
                      placeholder="Qty"
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={item.unit_price}
                      onChange={(e) => onUpdateItem(index, 'unit_price', validatePrice(e.target.value))}
                      className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-bold"
                      placeholder="0.00"
                    />
                  </TableCell>
                  {mode === 'GST Bill' && (
                    <TableCell className="py-3">
                      <Input
                        value={item.hsn_code || ''}
                        onChange={(e) => onUpdateItem(index, 'hsn_code', e.target.value)}
                        className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-bold text-center"
                        placeholder="HSN"
                        maxLength={8}
                      />
                    </TableCell>
                  )}
                  {mode === 'GST Bill' && (
                    <TableCell className="py-3">
                      <GstRateSelect
                        size="sm"
                        value={item.gst_rate.toString()}
                        onValueChange={(value) => onUpdateItem(index, 'gst_rate', parseFloat(value))}
                        placeholder="GST %"
                      />
                    </TableCell>
                  )}
                  <TableCell className="px-5 py-2 text-right font-bold text-foreground text-xs tabular-nums">
                    ₹{item.total_price.toFixed(2)}
                  </TableCell>
                  <TableCell className="py-3 text-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onRemoveItem(index)}
                      disabled={items.length === 1}
                      className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-between">
          <Button
            variant="outline"
            onClick={onAddItem}
            className="h-9 rounded-lg border-border text-xs font-bold text-muted-foreground hover:bg-accent hover:text-primary hover:border-primary/30 transition-all"
          >
            <Plus className="mr-2 h-3 w-3" />
            Add Line Item
          </Button>
          <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
            {items.length} items listed
          </div>
        </div>
      </CardContent>
    </Card>
  )
}