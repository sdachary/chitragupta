import PartyDetailClient from './party-detail'

// The party ids are tenant data and cannot be known at build time. This used
// to list them from PostgREST with the anon key, which has no grant on the
// chitragupta schema — so it never returned anything and fell through to the
// placeholder anyway (KAN-125). Every other id is rendered on demand.
export function generateStaticParams() {
  return [{ id: 'placeholder' }]
}

export default function PartyDetailPage() {
  return <PartyDetailClient />
}
