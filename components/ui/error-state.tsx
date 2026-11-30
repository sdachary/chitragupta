'use client'

import React, { useState, useCallback, useEffect } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { AlertCircle, RefreshCw, X } from 'lucide-react'

/* ============================================================
   ERROR STATES — DESIGN.md §4.5
   Inline (forms) + Toast (transient) — always with Retry action
   ============================================================ */

/* ------------------------------------------------------------------
   INLINE FORM ERROR — attached to field
   ------------------------------------------------------------------ */

interface FormFieldErrorProps {
  message: string
  id?: string
}

export function FormFieldError({ message, id }: FormFieldErrorProps) {
  return (
    <p
      id={id}
      className="mt-1.5 text-[11px] font-medium text-[var(--destructive)] flex items-center gap-1.5"
      role="alert"
      aria-live="polite"
    >
      <AlertCircle className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
      {message}
    </p>
  )
}

/* ------------------------------------------------------------------
   TOAST NOTIFICATION — transient, top-right, auto-dismiss + retry
   ------------------------------------------------------------------ */

interface ToastState {
  id: string
  message: string
  type: 'error' | 'success' | 'warning' | 'info'
  action?: { label: string; onClick: () => void }
  dismissible?: boolean
  duration?: number
}

const TOAST_LIMIT = 5

interface ToastContextProps {
  toasts: ToastState[]
  toast: (toast: Omit<ToastState, 'id'>) => string
  dismiss: (id: string) => void
  remove: (id: string) => void
}

const ToastContext = React.createContext<ToastContextProps | null>(null)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastState[]>([])

  const addToast = useCallback((toast: Omit<ToastState, 'id'>) => {
    const id = Math.random().toString(36).slice(2, 9)
    const newToast = { ...toast, id }
    setToasts(prev => [...prev.slice(-TOAST_LIMIT + 1), newToast])
    return id
  }, [])

  const dismiss = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const remove = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return (
    <ToastContext.Provider value={{ toasts, toast: addToast, dismiss, remove }}>
      {children}
      <ToastViewport />
    </ToastContext.Provider>
  )
}

function useToast() {
  const context = React.useContext(ToastContext)
  if (!context) throw new Error('useToast must be used within ToastProvider')
  return context
}

/* ------------------------------------------------------------------
   TOAST COMPONENT
   ------------------------------------------------------------------ */

interface ToastProps extends ToastState {
  onDismiss: (id: string) => void
}

function Toast({ id, message, type, action, dismissible = true, duration = 5000, onDismiss }: ToastProps) {
  const [visible] = useState(true)
  const [exiting, setExiting] = useState(false)

  const colors = {
    error: 'bg-[var(--destructive)] text-white border-[var(--destructive)]',
    success: 'bg-[var(--success)] text-white border-[var(--success)]',
    warning: 'bg-[var(--warning)] text-white border-[var(--warning)]',
    info: 'bg-[var(--primary)] text-white border-[var(--primary)]'
  }

  const icons = {
    error: AlertCircle,
    success: (() => <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>),
    warning: AlertCircle,
    info: (() => <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>)
  }

  const Icon = icons[type]

  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        setExiting(true)
        setTimeout(() => onDismiss(id), 200)
      }, duration)
      return () => clearTimeout(timer)
    }
  }, [duration, id, onDismiss])

  if (!visible) return null

  return (
    <div
      className={cn(
        'flex items-start gap-3 w-full max-w-sm rounded-lg border p-4 shadow-lg',
        'animate-in fade-in-0 slide-in-from-top-2',
        exiting && 'animate-out fade-out-0 slide-out-to-right-2',
        colors[type]
      )}
      role="alert"
      aria-live={type === 'error' ? 'assertive' : 'polite'}
    >
      <Icon className="h-5 w-5 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{message}</p>
        {action && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 border-current bg-transparent hover:bg-current/10"
            onClick={() => { action.onClick(); onDismiss(id); }}
          >
            {action.label}
            <RefreshCw className="ml-1.5 h-3 w-3" aria-hidden="true" />
          </Button>
        )}
      </div>
      {dismissible && (
        <button
          onClick={() => { setExiting(true); setTimeout(() => onDismiss(id), 200); }}
          className="flex-shrink-0 text-current/70 hover:text-current transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------
   TOAST VIEWPORT — fixed top-right stack
   ------------------------------------------------------------------ */

function ToastViewport() {
  const { toasts, remove } = useToast()

  return (
    <div
      className="fixed top-4 right-4 z-[100] flex flex-col gap-2 pointer-events-none"
      aria-live="polite"
      aria-label="Notifications"
    >
      {toasts.map(toast => (
        <Toast
          key={toast.id}
          {...toast}
          onDismiss={remove}
        />
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------
   HOOK — useToast for components
   ------------------------------------------------------------------ */

// Exported at line 91

/* ------------------------------------------------------------------
   RETRYABLE ERROR WRAPPER — for async operations
   ------------------------------------------------------------------ */

interface RetryableErrorProps {
  children: (actions: { retry: () => void; onError: (err: Error) => void }) => React.ReactNode
  fallback?: React.ReactNode
  onError?: (error: Error) => void
}

export function RetryableError({ children, fallback, onError }: RetryableErrorProps) {
  const [error, setError] = useState<Error | null>(null)
  const { toast } = useToast()

  const retry = useCallback(() => {
    setError(null)
  }, [])

  const handleError = useCallback((err: Error) => {
    setError(err)
    onError?.(err)
    toast({
      message: err.message || 'Something went wrong',
      type: 'error',
      action: { label: 'Retry', onClick: retry }
    })
  }, [onError, toast, retry])

  if (error) {
    return fallback || (
      <div className="rounded-lg border border-[var(--destructive)]/30 bg-[var(--destructive)]/10 p-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-[var(--destructive)] flex-shrink-0" />
          <div className="flex-1">
            <p className="font-medium text-[var(--destructive)]">Something went wrong</p>
            <p className="text-sm text-muted-foreground mt-1">{error.message}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Try again
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return <>{children({ retry, onError: handleError })}</>
}

/* ------------------------------------------------------------------
   ERROR BOUNDARY — for React component trees
   ------------------------------------------------------------------ */

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

interface ErrorBoundaryProps {
  children: React.ReactNode
  fallback?: React.ReactNode
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    this.props.onError?.(error, errorInfo)
    console.error('ErrorBoundary caught:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="rounded-lg border border-[var(--destructive)]/30 bg-[var(--destructive)]/10 p-6 text-center">
          <AlertCircle className="h-12 w-12 mx-auto text-[var(--destructive)] mb-3" />
          <h2 className="text-lg font-semibold text-foreground">Something went wrong</h2>
          <p className="text-sm text-muted-foreground mt-2 max-w-md mx-auto">
            {this.state.error?.message || 'An unexpected error occurred'}
          </p>
          <Button
            variant="default"
            className="mt-4"
            onClick={() => this.setState({ hasError: false, error: null })}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Try again
          </Button>
        </div>
      )
    }

    return this.props.children
  }
}