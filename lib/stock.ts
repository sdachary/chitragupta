// Pure helpers for stock variants and batch/lot picking. No Supabase, no React —
// every rule a merchant can get wrong (which batch to sell, what a line is
// called on the invoice, which price a variant bills at) lives here so it can be
// tested instead of demonstrated. See lib/stock.test.ts.

export interface StockOption {
  /** stock.id for a plain item, stock_variants.id for a variant. */
  key: string
  /** The parent stock row. Always set, plain item or variant. */
  stock_id: string
  /** Value the billing API matches stock on. Always the parent item_name. */
  item_name: string
  /** Display text in the picker, e.g. "Cotton Shirt — Blue / L". */
  label: string
  /** Set only on variant options. */
  variant_id?: string
  /** Frozen text written to sales_items.variant_label so old invoices print. */
  variant_label?: string
  /** HSN + unit ride along so the bill line — and the IRN payload — need no lookup. */
  hsn_code?: string | null
  unit?: string | null
  selling_price: number
  quantity: number
}

export interface StockItemRow {
  id: string
  item_name: string
  quantity: number
  selling_price: number
  hsn_code?: string | null
  unit?: string | null
}

export interface StockVariantRow {
  id: string
  stock_id: string
  variant_name: string
  quantity: number
  selling_price: number
}

export interface StockBatchRow {
  id: string
  stock_id: string
  variant_id: string | null
  batch_no: string
  quantity: number
  /** ISO date (yyyy-mm-dd) or null when the batch does not expire. */
  expiry_date: string | null
}

/** The variant part of an invoice line. Never includes the item name. */
export function variantLabel(variantName: string): string {
  return variantName.trim()
}

/** "Cotton Shirt — Blue / L". Used for the picker and the printed invoice. */
export function optionLabel(itemName: string, variantName?: string | null): string {
  const v = variantName?.trim()
  return v ? `${itemName} — ${v}` : itemName
}

/**
 * Flatten stock rows and their variants into one picker list.
 *
 * An item that HAS variants contributes only its variants — listing the parent
 * as well would offer a phantom line that cannot be billed, because the variant
 * quantities are the real stock. An item with NO variants contributes itself,
 * which is the unchanged pre-variants behaviour.
 */
export function buildStockOptions(
  stock: StockItemRow[],
  variants: StockVariantRow[],
): StockOption[] {
  const variantsByStock = new Map<string, StockVariantRow[]>()
  for (const v of variants) {
    const list = variantsByStock.get(v.stock_id)
    if (list) list.push(v)
    else variantsByStock.set(v.stock_id, [v])
  }

  const options: StockOption[] = []
  for (const item of stock) {
    const itemVariants = variantsByStock.get(item.id)
    if (!itemVariants || itemVariants.length === 0) {
      options.push({
        key: item.id,
        stock_id: item.id,
        item_name: item.item_name,
        label: optionLabel(item.item_name),
        hsn_code: item.hsn_code || null,
        unit: item.unit || null,
        selling_price: item.selling_price,
        quantity: item.quantity,
      })
      continue
    }
    for (const v of itemVariants) {
      options.push({
        key: v.id,
        stock_id: item.id,
        item_name: item.item_name,
        label: optionLabel(item.item_name, v.variant_name),
        variant_id: v.id,
        variant_label: variantLabel(v.variant_name),
        hsn_code: item.hsn_code || null,
        unit: item.unit || null,
        selling_price: v.selling_price,
        quantity: v.quantity,
      })
    }
  }
  return options
}

/**
 * Batches belonging to one option: the variant's own, or — for a plain line —
 * only the batches recorded against the item itself, never a variant's.
 */
export function batchesForOption(
  batches: StockBatchRow[],
  option: StockOption,
): StockBatchRow[] {
  return batches.filter(b =>
    b.stock_id === option.stock_id &&
    // A variant line may also draw on the item's own lots, so a merchant who
    // tracks expiry at item level only can still sell them. A plain line must
    // never be offered another variant's lots.
    (!option.variant_id ? b.variant_id === null
      : b.variant_id === null || b.variant_id === option.variant_id),
  )
}

export function isExpired(batch: StockBatchRow, today: string): boolean {
  return batch.expiry_date !== null && batch.expiry_date < today
}

/**
 * FEFO: the earliest-expiring batch that can cover the whole line.
 *
 * Deliberately single-batch. A line needing 8 units whose batches hold 5 and 6
 * is NOT split across two of them — that would change the number of invoice
 * lines and their per-line GST, which is a bigger change than this feature
 * earns. Returns null when no single batch covers the line; the caller then
 * falls back to asking the merchant to pick.
 *
 * Ties on expiry_date fall back to batch_no so the pick is deterministic, and
 * non-expiring batches sort last: a dated batch is always used before them.
 */
export function pickFefoBatch(
  batches: StockBatchRow[],
  { today, quantity }: { today: string; quantity: number },
): StockBatchRow | null {
  if (quantity <= 0) return null
  const sellable = batches.filter(
    b => b.quantity >= quantity && !isExpired(b, today),
  )
  if (sellable.length === 0) return null
  return [...sellable].sort((a, b) => {
    const ax = a.expiry_date ?? '9999-12-31'
    const bx = b.expiry_date ?? '9999-12-31'
    return ax === bx ? a.batch_no.localeCompare(b.batch_no) : ax < bx ? -1 : 1
  })[0]
}

/** ISO yyyy-mm-dd for today, local timezone. */
export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
