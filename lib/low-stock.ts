// ponytail: this rule existed in three places as three different hardcoded
// numbers — the dashboard counter used <10, the notification bell used <=5, and
// the Stock page used the merchant's own min_stock_level. So "set a reorder
// level" did nothing for two of the three surfaces, and the landing page claim
// about it was only half true.
//
// One helper, used by all three, so the next change cannot fork again.

/**
 * Fallback reorder level for items where the merchant never set one.
 *
 * The column defaults to 0, and `quantity <= 0` matches nothing, so a strict
 * reading would silently switch off alerts for every merchant who has never
 * opened the Stock page. Without this floor they would go from "anything under
 * 10" to "nothing at all", which is a worse regression than the one being fixed.
 * A merchant who sets a level always wins — this only covers "not set".
 */
export const DEFAULT_REORDER_LEVEL = 5

export interface StockLevel {
  quantity: number
  min_stock_level?: number | null
}

/** The level that actually applies to an item. */
export function reorderLevelFor(item: StockLevel): number {
  const configured = Number(item.min_stock_level ?? 0)
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_REORDER_LEVEL
}

export function isLowStock(item: StockLevel): boolean {
  return Number(item.quantity) <= reorderLevelFor(item)
}

export function lowStockItems<T extends StockLevel>(items: T[]): T[] {
  return items.filter(isLowStock)
}

export function lowStockCount<T extends StockLevel>(items: T[]): number {
  return lowStockItems(items).length
}
