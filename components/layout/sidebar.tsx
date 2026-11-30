'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { type LucideIcon, User, Database, LogOut, MoreHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BrandMark } from '@/components/brand-mark'

export interface SidebarItem {
  name: string
  href: string
  icon: LucideIcon
}

interface SidebarProps {
  items: SidebarItem[]
  open: boolean
  onClose: () => void
  onSignOut: () => void
}

export function Sidebar({ items, open, onClose, onSignOut }: SidebarProps) {
  const pathname = usePathname()
  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-foreground/40 backdrop-blur-sm lg:hidden"
            onClick={onClose}
          />
        )}
      </AnimatePresence>

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 bg-sidebar border-r border-sidebar-border transition-all duration-300 ease-in-out lg:relative shadow-xl shadow-sidebar-border/30 flex flex-col group/sidebar",
          "w-16 lg:hover:w-64",
          open ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className="flex h-16 items-center justify-center lg:justify-center lg:group-hover/sidebar:justify-start lg:group-hover/sidebar:px-6 border-b border-sidebar-border/50 transition-all px-0">
          <Link href="/dashboard" className="flex items-center gap-3 px-2">
            <BrandMark className="h-8 w-8" />
            <h1 className="font-heading text-lg font-bold tracking-tight text-sidebar-foreground transition-[max-width,opacity] duration-200 delay-150 lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px]">Chitragupta</h1>
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-6 space-y-1.5">
          <div className="h-3" />
          {items.map((item) => {
            const Icon = item.icon
            const isActive = pathname === item.href
            return (
              <Link
                key={item.name}
                href={item.href}
                onClick={onClose}
                className={cn(
                  'flex items-center h-11 lg:h-10 text-sm font-medium rounded-lg transition-all duration-200 group relative',
                  'justify-start',
                  'px-3',
                  isActive
                    ? 'bg-sidebar-accent text-primary font-semibold shadow-sm'
                    : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                )}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeTab"
                    className="absolute left-0 w-1 h-5 bg-primary rounded-r-full"
                  />
                )}
                <Icon className={cn(
                  "h-4 w-4 shrink-0 transition-colors",
                  isActive ? "text-primary" : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground",
                  "mr-3"
                )} />
                <span className={cn(
                  "transition-[max-width,opacity] duration-200 delay-150 overflow-hidden whitespace-nowrap",
                  "lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px] lg:block",
                  "hidden"
                )}>
                  {item.name}
                </span>
              </Link>
            )
          })}
        </nav>

        <div className="p-4 border-t border-sidebar-border/50 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-widest text-sidebar-foreground/50 px-3 mb-2 transition-[max-width,opacity] duration-200 delay-150 lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px] lg:block hidden">
            Account
          </div>
          <Link
            href="/settings"
            onClick={onClose}
            className={cn(
              "flex items-center h-11 lg:h-10 text-sm font-medium rounded-lg transition-all text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
              "justify-start",
              "px-3"
            )}
          >
            <User className={cn("h-4 w-4 shrink-0", "mr-3")} />
            <span className={cn(
              "transition-[max-width,opacity] duration-200 delay-150 overflow-hidden whitespace-nowrap",
              "lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px] lg:block",
              "hidden"
            )}>
              Settings
            </span>
          </Link>
          <Link
            href="/settings/backup"
            onClick={onClose}
            className={cn(
              "flex items-center h-11 lg:h-10 text-sm font-medium rounded-lg transition-all text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
              "justify-start",
              "px-3"
            )}
          >
            <Database className={cn("h-4 w-4 shrink-0", "mr-3")} />
            <span className={cn(
              "transition-[max-width,opacity] duration-200 delay-150 overflow-hidden whitespace-nowrap",
              "lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px] lg:block",
              "hidden"
            )}>
              Backup & Export
            </span>
          </Link>
          <button
            onClick={() => { onClose(); onSignOut() }}
            className={cn(
              "flex items-center w-full h-11 lg:h-10 text-sm font-medium rounded-lg transition-all text-red-500 hover:bg-red-500/10",
              "justify-start",
              "px-3"
            )}
          >
            <LogOut className={cn("h-4 w-4 shrink-0", "mr-3")} />
            <span className={cn(
              "transition-[max-width,opacity] duration-200 delay-150 overflow-hidden whitespace-nowrap",
              "lg:opacity-0 lg:max-w-0 lg:group-hover/sidebar:opacity-100 lg:group-hover/sidebar:max-w-[200px] lg:block",
              "hidden"
            )}>
              Sign Out
            </span>
          </button>
        </div>
      </aside>
    </>
  )
}

interface MobileBottomNavProps {
  items: SidebarItem[]
  onMore: () => void
}

export function MobileBottomNav({ items, onMore }: MobileBottomNavProps) {
  const pathname = usePathname()
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 bg-background border-t border-border lg:hidden safe-area-bottom">
      <div className="flex items-center justify-around h-14 px-2">
        {items.slice(0, 4).map((item) => {
          const Icon = item.icon
          const isActive = pathname === item.href || pathname.startsWith(item.href + '/')
          return (
            <Link
              key={item.name}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 h-12 px-3 rounded-xl transition-all relative min-w-[56px]",
                isActive ? "text-primary" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {isActive && (
                <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-primary rounded-full" />
              )}
              <Icon className="h-5 w-5" />
              <span className="text-[9px] font-bold uppercase tracking-wider">{item.name}</span>
            </Link>
          )
        })}
        <Link
          href="#more"
          onClick={(e) => { e.preventDefault(); onMore() }}
          className="flex flex-col items-center justify-center gap-0.5 h-12 px-3 rounded-xl text-muted-foreground transition-all min-w-[56px]"
        >
          <MoreHorizontal className="h-5 w-5" />
          <span className="text-[9px] font-bold uppercase tracking-wider">More</span>
        </Link>
      </div>
    </nav>
  )
}
