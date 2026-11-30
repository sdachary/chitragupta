'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import {
  LayoutDashboard,
  ShoppingCart,
  Receipt,
  BarChart3,
  Package,
  Search,
  Bell,
  Sun,
  Moon,
  User,
  Menu,
  Users,
  CreditCard,
  AlertCircle,
  CheckCircle,
  Shield,
  Database,
  LogOut,
  Calendar,
  Upload,
  ClipboardList,
  FileCheck2,
  Smartphone,
} from 'lucide-react'
import { cn, getCachedProfile, setCachedProfile } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { fetchUserWorkspaces, selectFirstWorkspace, getOrgId, setOrgId } from '@/lib/api-client'
import { motion, useScroll } from 'framer-motion'
import { Toaster } from '@/components/ui/sonner'
import OnboardingWizard from '@/components/onboarding-wizard'
import { fetchNotifications } from '@/lib/notifications'
import type { Notification } from '@/lib/notifications'
import { useTheme } from 'next-themes'
import { SubscriptionProvider, useSubscription } from '@/lib/subscription-context'
import { NotificationItem } from '@/components/layout/notification-item'
import { Sidebar, MobileBottomNav } from '@/components/layout/sidebar'
import type { SidebarItem } from '@/components/layout/sidebar'

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <SubscriptionProvider>
      <DashboardLayoutInner>{children}</DashboardLayoutInner>
    </SubscriptionProvider>
  )
}

function DashboardLayoutInner({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const { setTheme, resolvedTheme } = useTheme()
  const supabase = useMemo(() => createClient(), [])
  const mainRef = useRef<HTMLElement>(null)
  const { scrollY } = useScroll({ container: mainRef })
  const { subscription } = useSubscription()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [profile, setProfile] = useState<{ owner_name: string; shop_name: string; is_admin?: boolean } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [notifOpen, setNotifOpen] = useState(false)
  const profileRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const notifRef = useRef<HTMLDivElement>(null)

  const sidebarItems: SidebarItem[] = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Billing', href: '/billing', icon: Receipt },
    { name: 'Purchase', href: '/purchase', icon: ShoppingCart },
    { name: 'Parties', href: '/parties', icon: Users },
    { name: 'Stock', href: '/dashboard/stock', icon: Package },
    { name: 'Reports', href: '/reports', icon: BarChart3 },
    { name: 'Scheduled Reports', href: '/reports/scheduled', icon: Calendar },
    { name: 'Approvals', href: '/approvals', icon: ClipboardList },
    { name: 'Compliance', href: '/compliance', icon: FileCheck2 },
    { name: 'Subscription', href: '/subscription', icon: CreditCard },
    ...(profile?.is_admin ? [{ name: 'Admin', href: '/admin/subscriptions', icon: Shield }] : []),
  ]

  const searchableItems: SidebarItem[] = [
    ...sidebarItems,
    { name: 'Settings', href: '/settings', icon: User },
    { name: 'Backup & Export', href: '/settings/backup', icon: Database },
    { name: 'CSV Import', href: '/settings/csv-import', icon: Upload },
    { name: 'Phone OTP', href: '/settings/phone-otp', icon: Smartphone },
  ]

  const filteredSearch = searchQuery
    ? searchableItems.filter(item =>
        item.name.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : searchableItems

  const fetchProfile = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      // workspace_members.user_id is a uuid; user.id is the Better Auth nanoid.
      // The users table maps auth_user_id -> user_id (uuid). We need to resolve
      // the user's uuid first, then find their workspace memberships.
      const { data: userData } = await supabase
        .from('users')
        .select('id, name')
        .eq('auth_user_id', user.id)
        .maybeSingle()

      if (!userData) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('User not found in users table')
        }
        const cached = getCachedProfile()
        if (cached) setProfile(cached)
        return
      }

      // Ensure an organization is selected
      let orgId = getOrgId()
      if (!orgId) {
        orgId = await selectFirstWorkspace()
      }

      // Fetch profile from workspace_members for the selected org
      if (orgId) {
        const { data: membership } = await supabase
          .from('workspace_members')
          .select('member_name, role, ownership_percentage')
          .eq('workspace_id', orgId)
          .eq('user_id', userData.id)
          .maybeSingle()

        if (membership) {
          // Backend-resolved admin flag from chitragupta API
          try {
            const { data: { session } } = await supabase.auth.getSession()
            if (session?.access_token) {
              // isAdmin is derived from role or env allowlist in chitragupta
              const isAdmin = membership.role === 'OWNER' || membership.role === 'ADMIN'
              setProfile({
                owner_name: membership.member_name || userData.name || 'User',
                shop_name: membership.member_name || 'Workspace',
                is_admin: isAdmin,
              })
              setCachedProfile({ owner_name: membership.member_name || userData.name || 'User', shop_name: membership.member_name || 'Workspace' })
            }
          } catch {
            // Fallback to membership role
            const isAdmin = membership.role === 'OWNER' || membership.role === 'ADMIN'
            setProfile({
              owner_name: membership.member_name || userData.name || 'User',
              shop_name: membership.member_name || 'Workspace',
              is_admin: isAdmin,
            })
            setCachedProfile({ owner_name: membership.member_name || userData.name || 'User', shop_name: membership.member_name || 'Workspace' })
          }
        } else {
          // No membership in this org, try to select another
          const workspaces = await fetchUserWorkspaces()
          if (workspaces.length > 0) {
            setOrgId(workspaces[0].id)
            // Will re-fetch on next render
          }
        }
      } else {
        // No workspaces at all
        const cached = getCachedProfile()
        if (cached) setProfile(cached)
      }
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('Failed to fetch profile:', error)
      }
      const cached = getCachedProfile()
      if (cached) setProfile(cached)
    }
  }, [supabase])

  useEffect(() => {
    return scrollY.on('change', (y) => setScrolled(y > 20))
  }, [scrollY])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false)
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false)
      }
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchFocused(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchInputRef.current?.focus()
        setSearchFocused(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => fetchProfile(), 0)
    return () => clearTimeout(timer)
  }, [fetchProfile])

  useEffect(() => {
    const handler = () => fetchProfile()
    window.addEventListener('profile-updated', handler)
    return () => window.removeEventListener('profile-updated', handler)
  }, [fetchProfile])

  useEffect(() => {
    fetchNotifications(supabase).then(setNotifications)
    const interval = setInterval(() => fetchNotifications(supabase).then(setNotifications), 30000)
    return () => clearInterval(interval)
  }, [supabase])

  const handleSignOut = async () => {
    await supabase.auth.signOut()
    router.push('/auth/login')
    router.refresh()
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      {/* Mobile Sidebar Overlay + Sidebar */}
      <Sidebar
        items={sidebarItems}
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        onSignOut={handleSignOut}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Top Navigation / Header */}
        <header className={cn(
          "h-14 lg:h-16 bg-background/80 backdrop-blur-md border-b border-border flex items-center justify-between px-4 lg:px-8 z-30 transition-all",
          scrolled && "shadow-sm border-border"
        )}>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-10 w-10"
            >
              <Menu className="h-6 w-6 text-muted-foreground" />
            </Button>
            
            <div className="relative" ref={searchRef}>
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/70 peer-focus-within:text-foreground transition-colors" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search pages…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onKeyDown={e => {
                  if (e.key === 'Escape') { setSearchFocused(false); setSearchQuery(''); (e.target as HTMLInputElement).blur() }
                  if (e.key === 'Enter' && filteredSearch.length > 0) {
                    setSearchFocused(false)
                    setSearchQuery('')
                    router.push(filteredSearch[0].href)
                  }
                }}
                className="h-9 w-40 sm:w-64 bg-muted border border-transparent rounded-lg pl-9 pr-14 text-xs focus:bg-background focus:border-border focus:ring-4 focus:ring-ring/20 transition-all outline-none"
              />
              <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 hidden sm:inline-flex items-center gap-0.5 rounded border border-border bg-background/50 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                ⌘K
              </kbd>
              {searchFocused && searchQuery && (
                <div className="absolute top-full left-0 mt-1 w-56 sm:w-64 bg-popover rounded-xl shadow-xl border border-border/50 py-1 max-h-60 overflow-y-auto z-50">
                  {filteredSearch.length === 0 && (
                    <p className="px-4 py-3 text-xs text-muted-foreground">No results</p>
                  )}
                  {filteredSearch.map(item => {
                    const Icon = item.icon
                    return (
                      <button
                        key={item.name}
                        onClick={() => { setSearchFocused(false); setSearchQuery(''); router.push(item.href) }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-xs text-foreground/80 hover:bg-accent transition-colors"
                      >
                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                        {item.name}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 relative">
            <div className="hidden lg:block" ref={notifRef}>
              <Button variant="ghost" size="icon" onClick={() => setNotifOpen(o => !o)} className="text-muted-foreground hover:text-primary hover:bg-accent rounded-xl h-10 w-10">
                <Bell className="h-5 w-5" />
                {notifications.length > 0 && (
                  <span className="absolute top-2.5 right-2.5 h-2 w-2 bg-red-500 rounded-full border-2 border-background animate-pulse" />
                )}
              </Button>
              {notifOpen && (
                <div className="absolute top-full right-0 mt-2 w-80 bg-popover rounded-2xl shadow-2xl shadow-border/50 border border-border/50 p-4 z-50">
                  <div className="flex items-center justify-between mb-3 px-1">
                    <p className="text-sm font-bold text-foreground">Notifications</p>
                    {notifications.length > 0 && (
                      <button className="text-[10px] font-bold text-primary hover:underline">Mark all read</button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-6">No new notifications</p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto">
                      {notifications.map(n => <NotificationItem key={n.id} n={n} />)}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="h-8 w-px bg-border mx-1 hidden sm:block" />

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="text-muted-foreground hover:text-primary hover:bg-accent rounded-xl h-10 w-10"
            >
              <Sun className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            </Button>

            <div className="relative" ref={profileRef}>
              <button
                type="button"
                className="flex items-center gap-3 pl-2 group cursor-pointer outline-none focus-visible:ring-2 ring-primary rounded-lg"
                onClick={() => setProfileOpen(!profileOpen)}
              >
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-semibold text-foreground leading-none mb-1 group-hover:text-primary transition-colors">
                    {profile?.owner_name || 'Merchant'}
                  </p>
                  <p className="text-[10px] text-muted-foreground font-medium">
                    {profile?.shop_name || 'Merchant'}
                  </p>
                </div>
                <div className="h-10 w-10 bg-muted rounded-xl border border-border flex items-center justify-center text-muted-foreground overflow-hidden group-hover:border-primary/30 transition-all">
                  <User className="h-6 w-6" />
                </div>
              </button>

                {profileOpen && (
                  <div className="absolute top-full right-0 mt-2 w-64 bg-popover rounded-xl shadow-xl border border-border/50 py-2 z-50">
                     <div className="px-4 py-2.5 border-b border-border/50">
                        <p className="text-xs font-bold text-foreground">{profile?.owner_name || 'Merchant'}</p>
                        <p className="text-[10px] text-muted-foreground">{profile?.shop_name}</p>
                     </div>

                     {subscription && (
                        <div className="px-4 py-2.5 border-b border-border/50">
                          <div className="flex items-center gap-2">
                            {subscription.status === 'trial' && <AlertCircle className="h-3.5 w-3.5 text-primary" />}
                            {subscription.status === 'active' && <CheckCircle className="h-3.5 w-3.5 text-primary" />}
                            {subscription.status === 'overdue' && <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />}
                            {subscription.status === 'suspended' && <AlertCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />}
                            <span className="text-xs font-medium capitalize">{subscription.status}</span>
                          </div>
                          {subscription.status === 'trial' && subscription.trial_end && (
                            <p className="text-[10px] text-muted-foreground mt-1">
                              Trial ends {new Date(subscription.trial_end).toLocaleDateString()}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="lg:hidden border-b border-border/50">
                        <button
                          onClick={() => { setProfileOpen(false); setNotifOpen(true) }}
                          className="flex items-center justify-between w-full px-4 py-2.5 text-xs font-medium text-foreground/80 hover:bg-accent transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <Bell className="h-4 w-4 text-muted-foreground" />
                            Notifications
                          </div>
                          {notifications.length > 0 && (
                            <span className="h-5 min-w-[20px] px-1.5 bg-primary text-primary-foreground text-[10px] font-bold rounded-full flex items-center justify-center">
                              {notifications.length}
                            </span>
                          )}
                        </button>
                      </div>

                      <Link
                        href="/settings"
                        className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-foreground/80 hover:bg-accent hover:text-primary transition-colors"
                        onClick={() => setProfileOpen(false)}
                      >
                        <User className="h-4 w-4" />
                        Settings
                      </Link>

                     {subscription && subscription.status !== 'active' && subscription.status !== 'trial' && (
                        <div
                          className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-muted-foreground"
                        >
                          <CreditCard className="h-4 w-4" />
                          UPI Payment Coming Soon
                        </div>
                      )}

                    <div className="my-1 border-t border-border/50" />
                    <button
                      className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-red-600 hover:bg-red-500/10 w-full text-left transition-colors"
                      onClick={() => { setProfileOpen(false); handleSignOut() }}
                    >
                      <LogOut className="h-4 w-4" />
                      Sign Out
                    </button>
                </div>
              )}

            </div>
          </div>
        </header>

        {/* Main Content Area */}
        <main id="main-content" ref={mainRef} className="flex-1 overflow-y-auto p-4 lg:p-8 pb-20 lg:pb-8 scroll-smooth">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.25 }}
          >
            {children}
          </motion.div>
          <Toaster richColors closeButton />
          <OnboardingWizard />
        </main>

        {/* Mobile Bottom Navigation */}
        <MobileBottomNav
          items={sidebarItems}
          onMore={() => setMobileMenuOpen(true)}
        />
      </div>
    </div>
  )
}

