'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { ChevronDown } from 'lucide-react'

interface Party {
  id: string
  name: string
  phone: string | null
  gstin: string | null
  pan: string | null
  type: 'customer' | 'supplier'
}

interface PartyDropdownProps {
  parties: Party[]
  selectedParty: Party | null
  onSelect: (party: Party) => void
  size?: 'sm' | 'lg'
  emptyHref?: string
  placeholder?: string
}

export default function PartyDropdown({
  parties,
  selectedParty,
  onSelect,
  size = 'lg',
  emptyHref = '/parties',
  placeholder = 'Select a supplier...',
}: PartyDropdownProps) {
  const [open, setOpen] = useState(false)
  const isLg = size === 'lg'

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "w-full text-left flex items-center justify-between border border-border bg-muted/20 hover:bg-background transition-all",
          isLg ? "h-12 px-3 rounded-lg text-sm font-medium" : "h-9 px-3 rounded-md text-xs font-medium"
        )}
      >
        <span className={selectedParty ? 'text-foreground' : 'text-muted-foreground'}>
          {selectedParty ? selectedParty.name : placeholder}
        </span>
        <ChevronDown className={cn("text-muted-foreground shrink-0", isLg ? "h-4 w-4" : "h-3.5 w-3.5")} />
      </button>
      {open && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-background border border-border rounded-lg shadow-lg z-50 max-h-48 overflow-y-auto">
          {parties.map(p => (
            <button
              key={p.id}
              type="button"
              className={cn(
                "w-full text-left text-foreground hover:bg-primary/10 cursor-pointer flex items-center justify-between",
                isLg ? "px-4 py-3 text-sm border-b border-border" : "px-3 py-2.5 text-xs"
              )}
              onClick={() => { onSelect(p); setOpen(false) }}
            >
              <span className="font-medium">{p.name}</span>
              {p.phone && <span className={cn("text-muted-foreground", isLg ? "text-xs" : "text-[10px]")}>{p.phone}</span>}
            </button>
          ))}
          {parties.length === 0 && (
            <div className={cn("text-xs text-muted-foreground text-center", isLg ? "px-4 py-3" : "px-3 py-2.5")}>
              No suppliers found. <Link href={emptyHref} className="text-primary hover:underline">Add one</Link>
            </div>
          )}
        </div>
      )}
    </div>
  )
}