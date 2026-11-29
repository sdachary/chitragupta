import InvoiceDetailClient from './invoice-detail'

export async function generateStaticParams() {
  return [{ id: 'placeholder' }]
}

export default function InvoiceDetailPage() {
  return <InvoiceDetailClient />
}
