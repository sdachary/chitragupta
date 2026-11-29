import type { SupabaseClient } from '@supabase/supabase-js'
import { lowStockItems, type StockLevel } from './low-stock'

interface StockRow extends StockLevel {
  item_name: string
}

interface SaleRow {
  id: string
  invoice_number: string | null
  customer_name: string | null
  created_at: string
}

interface DueRow {
  customer_name: string | null
  net_amount: number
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

export async function fetchNotifications<T extends string = "public">(
  supabase: SupabaseClient<Record<string, unknown>, T>
): Promise<Notification[]> {
  const results: Notification[] = []

  try {

    // Respects each item's own min_stock_level rather than a fixed threshold —
    // see lib/low-stock.ts for why this was three different numbers before.
    // Fetched and filtered here rather than in SQL because the rule needs a
    // column-to-column comparison, and a merchant has tens of stock items, not
    // millions.
    const { data: allStock } = await supabase
      .from('stock')
      .select('item_name, quantity, min_stock_level')
      .gt('quantity', 0)
      .order('quantity', { ascending: true })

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

    const { data: todaySales } = await supabase
      .from('sales_transactions')
      .select('id, invoice_number, customer_name, created_at')
      .gte('created_at', todayStart.toISOString())
      .order('created_at', { ascending: false })
      .limit(5)

    if (todaySales && todaySales.length > 0) {
      ;(todaySales as SaleRow[]).slice(0, 3).forEach(sale => {
        results.push({
          id: `sale-${sale.id}`,
          title: 'New Sale Recorded',
          description: `${sale.customer_name || 'Walk-in'} — ${sale.invoice_number || `#${sale.id.slice(0, 8)}`}`,
          icon: 'receipt',
          variant: 'slate',
          href: `/reports/invoice/${sale.id}`,
          created_at: sale.created_at,
        })
      })
    }

    const { data: dues } = await supabase
      .from('sales_transactions')
      .select('customer_name, net_amount')
      .is('payment_method', null)
      .order('net_amount', { ascending: false })
      .limit(5)

    if (dues && dues.length > 0) {
      const totalDue = (dues as DueRow[]).reduce((sum, d) => sum + Number(d.net_amount), 0)
      results.push({
        id: 'payment-dues',
        title: 'Outstanding Dues',
        description: `${dues.length} unpaid sale${dues.length > 1 ? 's' : ''} totalling ₹${totalDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        icon: 'alert-circle',
        variant: 'rose',
        href: '/parties',
        created_at: new Date().toISOString(),
      })
    }
  } catch (err) {
    console.error('Failed to fetch notifications:', err)
  }

  return results
}
