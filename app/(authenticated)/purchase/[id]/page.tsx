import PurchaseDetail from './purchase-detail'

export function generateStaticParams() {
  return [{ id: 'placeholder' }]
}

export default function PurchaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <PurchaseDetail idPromise={params} />
}
