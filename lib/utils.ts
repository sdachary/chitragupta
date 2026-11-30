import { twMerge } from "tailwind-merge"

export function cn(...inputs: (string | undefined | null | false)[]) {
  return twMerge(inputs)
}

const apiBaseUrl = process.env.NEXT_PUBLIC_CHITRAGUPTA_API_URL || process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '')

export function getApiUrl(path: string): string {
  if (!apiBaseUrl) {
    throw new Error('NEXT_PUBLIC_CHITRAGUPTA_API_URL or NEXT_PUBLIC_SUPABASE_URL is not defined')
  }
  return `${apiBaseUrl}/api${path}`
}

const PROFILE_CACHE_KEY = 'chitragupta.profile'

export function getCachedProfile(): { owner_name: string; shop_name: string } | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY)
    return raw ? (JSON.parse(raw) as { owner_name: string; shop_name: string }) : null
  } catch {
    return null
  }
}

export function setCachedProfile(profile: { owner_name: string; shop_name: string }) {
  try {
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile))
  } catch {}
}


