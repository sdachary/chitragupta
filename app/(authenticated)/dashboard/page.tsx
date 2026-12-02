'use client'

import { useEffect, useState, useMemo, memo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { createClient } from '@/lib/supabase/client'
import { fetchWithAuth, resolveOrgId } from '@/lib/api-client'
import { Package, Receipt, BarChart3, Check } from 'lucide-react'
import { StatCard } from '@/components/ui/stat-card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { PageSkeleton } from '@/components/ui/skeleton'

interface DailySale {
  sale_date: string
  transaction_count: number
  total_amount_paise: number
  total_tax_paise: number
}

interface DashboardData {
  dailySales: DailySale[]
  totalRevenue: number
  totalOrders: number
  lowStockCount: number
  activeCustomerCount: number
  totalGst: number
  pendingIrnCount: number
}

const MemoizedChart = memo(function Chart({ data }: { data: DailySale[] }) {
  const chartData = data.map(d => ({
    name: new Date(d.sale_date).toLocaleDateString('en-US', { weekday: 'short' }),
    sales: Number(d.total_amount_paise) / 100
  })).reverse()

  return (
    <div className="h-[220px] w-full">
      {chartData.length > 0 ? (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chartData}>
            <defs>
              <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.1}/>
                <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
            <XAxis
              dataKey="name"
              className="text-[10px] font-bold text-muted-foreground"
              tickLine={false}
              axisLine={false}
              dy={10}
            />
            <YAxis
              className="text-[10px] font-bold text-muted-foreground"
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => `₹${value}`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'hsl(var(--card))',
                border: '1px solid hsl(var(--border))',
                borderRadius: '8px',
                boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
                fontSize: '11px',
                fontWeight: 'bold',
                color: 'hsl(var(--foreground))'
              }}
            />
            <Area
              type="monotone"
              dataKey="sales"
              stroke="hsl(var(--primary))"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#colorSales)"
            />
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <EmptyState icon={BarChart3} title="No sales in the last 30 days" hint="Bills you create will appear here." />
      )}
    </div>
  )
})

function AlertPill({ text, tone = 'warn' }: { text: string; tone?: 'warn' | 'primary' }) {
  const styles =
    tone === 'warn'
      ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20'
      : 'text-primary bg-primary/10 border-primary/20'
  return (
    <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${styles}`}>{text}</span>
  )
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const supabase = useMemo(() => createClient(), [])

  useEffect(() => {
    async function loadDashboard() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        // One call, service role on the server: the browser has no grant on
        // this schema, and the live ledger is `transactions` (KAN-125).
        const orgId = await resolveOrgId()
        if (!orgId) {
          setLoading(false)
          return
        }
        const res = await fetchWithAuth(`/api/v1/organizations/${orgId}/dashboard`)
        if (!res.ok) throw new Error(`dashboard ${res.status}`)
        const body = await res.json()
        const totals = body.totals || {}

        setData({
          dailySales: body.daily_sales || [],
          // Money is integer paise everywhere; the page renders rupees.
          totalRevenue: Math.round(Number(totals.revenue_paise || 0)) / 100,
          totalOrders: Number(totals.orders || 0),
          lowStockCount: Number(totals.low_stock || 0),
          activeCustomerCount: Number(totals.customers || 0),
          totalGst: Math.round(Number(totals.gst_paise || 0)) / 100,
          pendingIrnCount: Number(totals.pending_irn || 0),
        })
      } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
          console.error('Failed to fetch dashboard data:', error)
        }
      } finally {
        setLoading(false)
      }
    }
    loadDashboard()
  }, [supabase])

  if (loading) {
    return <PageSkeleton />
  }

  const totalRevenue = data?.totalRevenue || 0
  const totalOrders = data?.totalOrders || 0
  const lowStock = data?.lowStockCount || 0
  const totalGst = data?.totalGst || 0
  const customers = data?.activeCustomerCount || 0
  const pendingIrn = data?.pendingIrnCount || 0

  const stats = [
    { label: 'Total Revenue', value: `₹${totalRevenue.toLocaleString('en-IN')}` },
    { label: 'Total Orders', value: totalOrders.toLocaleString('en-IN') },
    {
      label: 'Low Stock',
      value: lowStock.toLocaleString('en-IN'),
      hint: lowStock > 0 ? <AlertPill text="Alert" /> : undefined
    },
    {
      label: 'GST Collected',
      value: `₹${totalGst.toLocaleString('en-IN')}`,
      hint: pendingIrn > 0 ? <AlertPill text={`${pendingIrn} pending`} tone="primary" /> : undefined
    },
    { label: 'Active Customers', value: customers.toLocaleString('en-IN') }
  ]

  return (
    <div className="space-y-4 page-xl">
      <PageHeader
        title="Overview"
        description="Last 30 days at a glance — revenue, stock and GST compliance."
      />

      <div className="stats-grid asymmetric gap-4">
        {stats.map(({ label, value, hint }) => (
          <StatCard key={label} label={label} value={value} hint={hint} />
        ))}
      </div>

      <div className="bento-asymmetric gap-4 lg:grid-cols-7 section-lg">
        <div className="lg:col-span-4">
          <Card className="h-full card-lg">
            <CardHeader className="p-5 pb-1">
              <CardTitle className="text-sm font-bold text-foreground tracking-tight">Revenue Stream</CardTitle>
              <p className="text-[10px] text-muted-foreground mt-0.5 font-bold uppercase tracking-widest">Last 30 days</p>
            </CardHeader>
            <CardContent className="p-5">
              <MemoizedChart data={data?.dailySales || []} />
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-3">
          <Card className="h-full card-lg">
            <CardHeader className="p-5 pb-1">
              <CardTitle className="text-sm font-bold text-foreground tracking-tight">Attention</CardTitle>
            </CardHeader>
            <CardContent className="p-5 pt-1 space-y-2">
              {lowStock > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 flex gap-3">
                  <div className="h-8 w-8 shrink-0 bg-amber-500/10 rounded-lg flex items-center justify-center text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    <Package className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold text-foreground">Inventory Alert</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-normal font-medium">{lowStock} items below reorder level.</p>
                  </div>
                </div>
              )}

              {pendingIrn > 0 && (
                <div className="p-3 rounded-lg bg-primary/10 border border-primary/20 flex gap-3">
                  <div className="h-8 w-8 shrink-0 bg-primary/10 rounded-lg flex items-center justify-center text-primary border border-primary/20">
                    <Receipt className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold text-foreground">E-Invoice Pending</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-normal font-medium">{pendingIrn} GST invoices need IRN generation.</p>
                  </div>
                </div>
              )}

              {lowStock === 0 && pendingIrn === 0 && (
                <EmptyState icon={Check} title="All clear" hint="Nothing needs your attention right now." />
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}