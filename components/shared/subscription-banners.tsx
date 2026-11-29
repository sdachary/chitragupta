import { Banner } from '@/components/ui/banner'

interface SubscriptionStatusBannersProps {
  status?: string
  error?: string
  warning?: string
  suspended: boolean
}

// ponytail: single overdue/suspended banner set shared by the billing and
// purchase flows (previously byte-identical copies with different names).
export function SubscriptionStatusBanners({ status, error, warning, suspended }: SubscriptionStatusBannersProps) {
  return (
    <>
      {status === 'overdue' && (
        <Banner>
          <div className="text-xs font-bold uppercase tracking-wider">Payment Overdue</div>
          <div className="text-xs">{warning}</div>
        </Banner>
      )}
      {suspended && (
        <Banner tone="danger" className="p-4">
          <div className="text-sm font-bold">Subscription Suspended</div>
          <div className="mt-1 text-xs">{error}</div>
        </Banner>
      )}
    </>
  )
}
