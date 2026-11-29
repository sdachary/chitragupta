'use client'

import { Plus, Package, Trash2 } from 'lucide-react'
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
import {
  validateCost,
  validateWholeNumber,
  type PurchaseItem,
} from './purchase-common'

interface ItemsFormProps {
  items: PurchaseItem[]
  className?: string
  onAddItem: () => void
  onRemoveItem: (index: number) => void
  onUpdateItem: (index: number, field: string, value: string | number) => void
}

export function PurchaseItemsCard({ items, onAddItem, onRemoveItem, onUpdateItem }: ItemsFormProps) {
  return (
    <Card className="border-border rounded-lg bg-background overflow-hidden">
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <Package className="h-4 w-4 text-primary" />
          Add Items
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-3">
        {items.map((item, index) => (
          <div key={item.id} className="bg-muted rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <Input
                placeholder="Item name"
                value={item.item_name}
                onChange={(e) => onUpdateItem(index, 'item_name', e.target.value)}
                className="h-10 rounded-lg border-border bg-background text-sm font-medium"
              />
              {items.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => onRemoveItem(index)}
                  className="h-10 w-10 ml-2 text-muted-foreground hover:text-red-500 hover:bg-red-500/10 rounded-lg shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="item-qty" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">Qty</label>
                <Input
                  id="item-qty"
                  type="text"
                  inputMode="numeric"
                  value={item.quantity}
                  onChange={(e) => onUpdateItem(index, 'quantity', validateWholeNumber(e.target.value))}
                  className="h-10 rounded-lg border-border bg-background text-sm font-bold text-center"
                />
              </div>
              <div>
                <label htmlFor="item-cost" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">Cost (₹)</label>
                <Input
                  id="item-cost"
                  type="text"
                  inputMode="decimal"
                  value={item.purchase_price}
                  onChange={(e) => onUpdateItem(index, 'purchase_price', validateCost(e.target.value))}
                  className="h-10 rounded-lg border-border bg-background text-sm font-bold"
                  placeholder="0.00"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="item-hsn" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">HSN</label>
                <Input
                  id="item-hsn"
                  value={item.hsn_code}
                  onChange={(e) => onUpdateItem(index, 'hsn_code', e.target.value)}
                  className="h-10 rounded-lg border-border bg-background text-sm font-bold"
                  placeholder="HSN (optional)"
                  maxLength={8}
                />
              </div>
              <div>
                <label htmlFor="item-gst" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">GST %</label>
                <GstRateSelect
                  value={item.gst_rate.toString()}
                  onValueChange={(value) => onUpdateItem(index, 'gst_rate', parseFloat(value))}
                  triggerId="item-gst"
                />
              </div>
            </div>
            <p className="text-xs font-bold text-foreground text-right tabular-nums">₹{(item.quantity * parseFloat(item.purchase_price as string || '0')).toFixed(2)}</p>
          </div>
        ))}
        <Button
          variant="outline"
          onClick={onAddItem}
          className="w-full h-11 rounded-lg border-border text-xs font-bold text-muted-foreground hover:bg-primary/10 hover:text-primary hover:border-primary/20 transition-all"
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Item
        </Button>
      </CardContent>
    </Card>
  )
}

export function PurchaseItemsTable({ items, className, onAddItem, onRemoveItem, onUpdateItem }: ItemsFormProps) {
  return (
    <Card className={cn("hidden md:block border-border rounded-lg bg-background overflow-hidden", className)}>
      <CardHeader className="bg-muted/30 border-b border-border/60 py-2 px-4">
        <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
          <Package className="h-4 w-4 text-primary" />
          Line Items
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/30">
              <TableRow className="border-border">
                <TableHead className="px-6 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Item Name</TableHead>
                <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Qty</TableHead>
                <TableHead className="w-28 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Cost (₹)</TableHead>
                <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">HSN</TableHead>
                <TableHead className="w-20 h-10 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">GST %</TableHead>
                <TableHead className="px-6 h-10 text-right text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</TableHead>
                <TableHead className="w-10 h-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={item.id} className="border-border hover:bg-accent transition-colors">
                  <TableCell className="px-5 py-2">
                    <Input
                      placeholder="e.g. Cotton T-Shirt"
                      value={item.item_name}
                      onChange={(e) => onUpdateItem(index, 'item_name', e.target.value)}
                      className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-medium"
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
                      value={item.purchase_price}
                      onChange={(e) => onUpdateItem(index, 'purchase_price', validateCost(e.target.value))}
                      className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-bold"
                      placeholder="0.00"
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <Input
                      value={item.hsn_code}
                      onChange={(e) => onUpdateItem(index, 'hsn_code', e.target.value)}
                      className="h-8 rounded-md border-border bg-background/50 focus:bg-background transition-all text-xs font-bold text-center"
                      placeholder="HSN"
                      maxLength={8}
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <GstRateSelect
                      size="sm"
                      value={item.gst_rate.toString()}
                      onValueChange={(value) => onUpdateItem(index, 'gst_rate', parseFloat(value))}
                    />
                  </TableCell>
                  <TableCell className="px-5 py-2 text-right font-bold text-foreground text-xs tabular-nums">
                    ₹{(item.quantity * parseFloat(item.purchase_price as string || '0')).toFixed(2)}
                  </TableCell>
                  <TableCell className="py-3 text-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onRemoveItem(index)}
                      disabled={items.length === 1}
                      className="h-8 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="p-3 border-t border-border flex items-center justify-between">
          <Button
            variant="outline"
            onClick={onAddItem}
            className="h-8 rounded-lg border-border text-xs font-bold text-muted-foreground hover:bg-primary/10 hover:text-primary hover:border-primary/20 transition-all"
          >
            <Plus className="mr-2 h-3 w-3" />
            Add New Item
          </Button>
          <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
            {items.length} records listed
          </div>
        </div>
      </CardContent>
    </Card>
  )
}