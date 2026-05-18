type Listener = (data: any) => void;

interface EventBus {
  on(event: string, listener: Listener): void;
  off(event: string, listener: Listener): void;
  emit(event: string, data: any): void;
}

class EventBusImpl implements EventBus {
  private listeners: Map<string, Set<Listener>> = new Map();

  on(event: string, listener: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
  }

  off(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener);
  }

  emit(event: string, data: any) {
    this.listeners.get(event)?.forEach(fn => fn(data));
  }
}

export const bus = new EventBusImpl();

export interface SyncConfig {
  intervalMs: number;
  endpoints: string[];
  enabled: boolean;
}

let config: SyncConfig = {
  intervalMs: 30000,
  endpoints: ['/transactions', '/business-members', '/services'],
  enabled: true,
};

let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastSyncHash = '';

export function configureSync(cfg: Partial<SyncConfig>) {
  if (cfg.intervalMs) config.intervalMs = cfg.intervalMs;
  if (cfg.endpoints) config.endpoints = cfg.endpoints;
  if (cfg.enabled !== undefined) config.enabled = cfg.enabled;
}

export function startSync() {
  if (pollTimer) stopSync();
  if (!config.enabled) return;

  pollTimer = setInterval(pollForChanges, config.intervalMs);
}

export function stopSync() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function pollForChanges() {
  const orgId = localStorage.getItem('organizationId');
  if (!orgId || !config.enabled) return;

  try {
    const res = await fetch(`/api/v1/organizations/${orgId}/sync-check`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
    });
    if (!res.ok) return;

    const { hash, changes } = await res.json();
    if (hash !== lastSyncHash) {
      lastSyncHash = hash;
      if (changes?.transactions) bus.emit('transactions:updated', changes.transactions);
      if (changes?.partners) bus.emit('partners:updated', changes.partners);
      if (changes?.services) bus.emit('services:updated', changes.services);
      bus.emit('sync:complete', { hash, timestamp: Date.now() });
    }
  } catch {
    // Silently fail - next poll will retry
  }
}

export function initRealtimeSync() {
  startSync();

  // Pause polling when tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopSync();
    else startSync();
  });

  // Resume on focus
  window.addEventListener('focus', startSync);
  window.addEventListener('blur', stopSync);
}
