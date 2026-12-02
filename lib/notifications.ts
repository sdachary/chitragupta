import { api } from './api-client'
import { lowStockItems, type StockLevel } from './low-stock'

interface StockRow extends StockLevel {
  item_name: string
}

interface SaleRow {
  id: string
  description: string | null
  customer_name: string | null
  amount_paise: number | null
  created_at: string
}

export interface Notification {
  id: string
  title: string
  description: string
  icon: 'package' | 'receipt' | 'users' | 'alert-circle'
  variant: 'emerald' | 'slate' | 'amber' | 'rose'
  href?: string
  created_at: string
}

// The notification bell.
//
// It used to query PostgREST as the anon role (which has no grant on this
// schema) against tables nothing writes, so it always came back empty
// (KAN-125). It reads the API now: the stock list and today's transactions.
//
// No argument any more — the caller passed a Supabase client that could not
// read anything.
export async function fetchNotifications(): Promise<Notification[]> {
  const results: Notification[] = []

  try {
    // Respects each item's own min_stock_level rather than a fixed threshold —
    // see lib/low-stock.ts for why this was three different numbers before.
    const { stock: allStock } = await api.get<{ stock: StockRow[] }>('/stock')

    const stock = lowStockItems((allStock ?? []) as StockLevel[]).slice(0, 5)

    if (stock && stock.length > 0) {
      results.push({
        id: 'low-stock',
        title: 'Low Stock Alert',
        description: `${stock.length} item${stock.length > 1 ? 's' : ''} below threshold: ${(stock as StockRow[]).map(s => `${s.item_name} (${Number(s.quantity).toFixed(0)})`).join(', ')}`,
        icon: 'package',
        variant: 'amber',
        href: '/dashboard/stock',
        created_at: new Date().toISOString(),
      })
    }

    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)

    const { transactions } = await api.get<{ transactions: SaleRow[] }>(
      `/transactions?type=income&limit=5&start_date=${encodeURIComponent(todayStart.toISOString())}`,
    )

    if (transactions && transactions.length > 0) {
      transactions.slice(0, 3).forEach(sale => {
        results.push({
          id: `sale-${sale.id}`,
          title: 'New Sale Recorded',
          description: `${sale.customer_name || 'Walk-in'} — ${sale.description || `#${sale.id.slice(0, 8)}`}`,
          icon: 'receipt',
          variant: 'slate',
          href: `/reports/invoice/${sale.id}`,
          created_at: sale.created_at,
        })
      })
    }
  } catch (err) {
    console.error('Failed to fetch notifications:', err)
  }

  return results
}
