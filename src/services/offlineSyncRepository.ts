import type { ActiveShift, AppSettings, ITimeRepository, TimeEntry } from '../types/models';
import { SupabaseTimeRepository } from './supabaseRepository';

const DEFAULT_SETTINGS: AppSettings = {
  globalHourlyRate: 10,
  currencySymbol: '$',
  theme: 'light',
  paymentMode: 'hourly',
};

type SyncOperation =
  | { type: 'saveEntry'; entry: TimeEntry }
  | { type: 'saveEntriesBatch'; entries: TimeEntry[] }
  | { type: 'updateEntry'; entry: TimeEntry }
  | { type: 'deleteEntry'; id: string }
  | { type: 'closeEntries'; ids: string[] }
  | { type: 'updateOpenEntriesRate'; newRate: number }
  | { type: 'setActiveShift'; shift: ActiveShift | null }
  | { type: 'saveSettings'; settings: AppSettings };

interface CloudCacheData {
  entries: TimeEntry[];
  settings: AppSettings;
  activeShift: ActiveShift | null;
}

function isNetworkError(err: unknown): boolean {
  if (!navigator.onLine) return true;
  if (err instanceof TypeError) return true; // Failed to fetch
  if (err && typeof err === 'object') {
    const msg = String((err as { message?: string }).message || '').toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('timeout') ||
      msg.includes('offline')
    );
  }
  return false;
}

export class OfflineSyncRepository implements ITimeRepository {
  private remote: SupabaseTimeRepository;
  private cacheKey: string;
  private queueKey: string;
  private isSyncing = false;
  private onPendingChange?: (count: number) => void;
  private onSyncComplete?: () => void;

  constructor(
    userId: string,
    callbacks?: {
      onPendingChange?: (count: number) => void;
      onSyncComplete?: () => void;
    }
  ) {
    this.remote = new SupabaseTimeRepository(userId);
    this.cacheKey = `mj_cache_${userId}`;
    this.queueKey = `mj_queue_${userId}`;
    this.onPendingChange = callbacks?.onPendingChange;
    this.onSyncComplete = callbacks?.onSyncComplete;
  }

  private readCache(): CloudCacheData {
    try {
      const raw = localStorage.getItem(this.cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CloudCacheData>;
        return {
          entries: Array.isArray(parsed.entries) ? parsed.entries : [],
          settings: parsed.settings ? { ...DEFAULT_SETTINGS, ...parsed.settings } : DEFAULT_SETTINGS,
          activeShift: parsed.activeShift ?? null,
        };
      }
    } catch {
      // ignorar error de lectura
    }
    return { entries: [], settings: DEFAULT_SETTINGS, activeShift: null };
  }

  private writeCache(partial: Partial<CloudCacheData>): void {
    const current = this.readCache();
    localStorage.setItem(this.cacheKey, JSON.stringify({ ...current, ...partial }));
  }

  private readQueue(): SyncOperation[] {
    try {
      const raw = localStorage.getItem(this.queueKey);
      return raw ? (JSON.parse(raw) as SyncOperation[]) : [];
    } catch {
      return [];
    }
  }

  private writeQueue(queue: SyncOperation[]): void {
    localStorage.setItem(this.queueKey, JSON.stringify(queue));
    this.onPendingChange?.(queue.length);
  }

  private enqueue(op: SyncOperation): void {
    const queue = this.readQueue();
    queue.push(op);
    this.writeQueue(queue);
  }

  getPendingCount(): number {
    return this.readQueue().length;
  }

  async syncPendingQueue(): Promise<{ synced: number; remaining: number }> {
    if (this.isSyncing || !navigator.onLine) {
      return { synced: 0, remaining: this.readQueue().length };
    }

    const queue = this.readQueue();
    if (queue.length === 0) {
      return { synced: 0, remaining: 0 };
    }

    this.isSyncing = true;
    let syncedCount = 0;

    try {
      for (let i = 0; i < queue.length; i++) {
        const op = queue[i];
        try {
          await this.executeRemote(op);
          syncedCount++;
        } catch (err) {
          if (isNetworkError(err)) {
            // Se perdió la red en medio de la sincronización: conservar lo pendiente
            const remaining = queue.slice(i);
            this.writeQueue(remaining);
            return { synced: syncedCount, remaining: remaining.length };
          }
          // Si es un error de integridad/regla (ej. registro ya no existe al borrar/actualizar),
          // descartamos esa operación para no bloquear el resto de la cola.
          console.warn('Operación descartada durante sincronización:', op.type, err);
          syncedCount++;
        }
      }

      this.writeQueue([]);
      this.onSyncComplete?.();
      return { synced: syncedCount, remaining: 0 };
    } finally {
      this.isSyncing = false;
    }
  }

  private async executeRemote(op: SyncOperation): Promise<void> {
    switch (op.type) {
      case 'saveEntry':
        await this.remote.saveEntry(op.entry);
        break;
      case 'saveEntriesBatch':
        await this.remote.saveEntriesBatch(op.entries);
        break;
      case 'updateEntry':
        await this.remote.updateEntry(op.entry);
        break;
      case 'deleteEntry':
        await this.remote.deleteEntry(op.id);
        break;
      case 'closeEntries':
        await this.remote.closeEntries(op.ids);
        break;
      case 'updateOpenEntriesRate':
        await this.remote.updateOpenEntriesRate(op.newRate);
        break;
      case 'setActiveShift':
        await this.remote.setActiveShift(op.shift);
        break;
      case 'saveSettings':
        await this.remote.saveSettings(op.settings);
        break;
    }
  }

  async getEntries(): Promise<TimeEntry[]> {
    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        const remoteEntries = await this.remote.getEntries();
        this.writeCache({ entries: remoteEntries });
        return remoteEntries;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCache().entries;
  }

  async saveEntry(entry: TimeEntry): Promise<TimeEntry> {
    const cache = this.readCache();
    this.writeCache({ entries: [entry, ...cache.entries] });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        return await this.remote.saveEntry(entry);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'saveEntry', entry });
    return entry;
  }

  async saveEntriesBatch(entries: TimeEntry[]): Promise<TimeEntry[]> {
    if (entries.length === 0) return [];
    const cache = this.readCache();
    this.writeCache({ entries: [...entries, ...cache.entries] });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        return await this.remote.saveEntriesBatch(entries);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'saveEntriesBatch', entries });
    return entries;
  }

  async updateEntry(updated: TimeEntry): Promise<TimeEntry> {
    const cache = this.readCache();
    const existing = cache.entries.find(e => e.id === updated.id);
    if (existing && existing.status === 'closed') {
      throw new Error('No se puede modificar un horario cerrado.');
    }

    const withTimestamp = { ...updated, updatedAt: new Date().toISOString() };
    this.writeCache({
      entries: cache.entries.map(e => (e.id === updated.id ? withTimestamp : e)),
    });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        return await this.remote.updateEntry(withTimestamp);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'updateEntry', entry: withTimestamp });
    return withTimestamp;
  }

  async deleteEntry(id: string): Promise<boolean> {
    const cache = this.readCache();
    this.writeCache({ entries: cache.entries.filter(e => e.id !== id) });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        return await this.remote.deleteEntry(id);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'deleteEntry', id });
    return true;
  }

  async closeEntries(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const idSet = new Set(ids);
    const cache = this.readCache();

    this.writeCache({
      entries: cache.entries.map(e =>
        idSet.has(e.id) && e.status === 'open'
          ? { ...e, status: 'closed' as const, closedAt: now, updatedAt: now }
          : e
      ),
    });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        await this.remote.closeEntries(ids);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'closeEntries', ids });
  }

  async updateOpenEntriesRate(newRate: number): Promise<void> {
    const now = new Date().toISOString();
    const cache = this.readCache();
    this.writeCache({
      entries: cache.entries.map(e =>
        e.status === 'open'
          ? {
              ...e,
              hourlyRate: newRate,
              earnings: Number(((e.durationMinutes / 60) * newRate).toFixed(2)),
              customRate: false,
              updatedAt: now,
            }
          : e
      ),
    });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        await this.remote.updateOpenEntriesRate(newRate);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'updateOpenEntriesRate', newRate });
  }

  async getActiveShift(): Promise<ActiveShift | null> {
    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        const shift = await this.remote.getActiveShift();
        this.writeCache({ activeShift: shift });
        return shift;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCache().activeShift;
  }

  async setActiveShift(shift: ActiveShift | null): Promise<void> {
    this.writeCache({ activeShift: shift });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        await this.remote.setActiveShift(shift);
        return;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'setActiveShift', shift });
  }

  async getSettings(): Promise<AppSettings> {
    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        const settings = await this.remote.getSettings();
        this.writeCache({ settings });
        return settings;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCache().settings;
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    this.writeCache({ settings });

    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        return await this.remote.saveSettings(settings);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }

    this.enqueue({ type: 'saveSettings', settings });
    return settings;
  }

  async exportBackup(): Promise<string> {
    const [entries, settings, activeShift] = await Promise.all([
      this.getEntries(),
      this.getSettings(),
      this.getActiveShift(),
    ]);

    return JSON.stringify(
      {
        version: '1.0',
        source: navigator.onLine ? 'cloud' : 'offline-cache',
        exportedAt: new Date().toISOString(),
        settings,
        entries,
        activeShift,
      },
      null,
      2
    );
  }

  async importBackup(jsonData: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(jsonData);
      if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        await this.saveEntriesBatch(parsed.entries as TimeEntry[]);
      }
      if (parsed.settings) {
        await this.saveSettings(parsed.settings as AppSettings);
      }
      if (parsed.activeShift !== undefined) {
        await this.setActiveShift(parsed.activeShift as ActiveShift | null);
      }
      return true;
    } catch (e) {
      console.error('Error importando respaldo:', e);
      return false;
    }
  }
}
