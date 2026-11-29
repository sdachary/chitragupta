import PartyDetailClient from './party-detail'

export async function generateStaticParams() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (supabaseUrl && supabaseAnonKey) {
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/parties?select=id`, {
        headers: { apikey: supabaseAnonKey },
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data) && data.length > 0) {
          return data.map((p: { id: string }) => ({ id: p.id }))
        }
      }
    } catch {
      // fall through to placeholder
    }
  }
  return [{ id: 'placeholder' }]
}

export default function PartyDetailPage() {
  return <PartyDetailClient />
}
