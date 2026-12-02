import type { ActiveShift, AppSettings, ITimeRepository, TimeEntry } from '../types/models';
import { SupabaseTimeRepository } from './supabaseRepository';

const DEFAULT_SETTINGS: AppSettings = {
  globalHourlyRate: 10,
  currencySymbol: '₡',
  theme: 'light',
  paymentMode: 'hourly',
};

const NETWORK_TIMEOUT_MS = 4000;

type SyncOperation =
  | { type: 'saveEntry'; entry: TimeEntry }
  | { type: 'saveEntriesBatch'; entries: TimeEntry[] }
  | { type: 'updateEntry'; entry: TimeEntry }
  | { type: 'deleteEntry'; id: string }
  | { type: 'closeEntries'; ids: string[] }
  | { type: 'updateOpenEntriesRate'; newRate: number }
  | { type: 'setActiveShift'; shift: ActiveShift | null }
  | { type: 'saveSettings'; settings: AppSettings };

export interface CloudCacheData {
  entries: TimeEntry[];
  settings: AppSettings;
  activeShift: ActiveShift | null;
}

function withTimeout<T>(promise: Promise<T>, ms = NETWORK_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout')), ms);
    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isNetworkError(err: unknown): boolean {
  if (!navigator.onLine) return true;
  if (err instanceof TypeError) return true;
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

  readCacheSnapshot(): CloudCacheData {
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
    const current = this.readCacheSnapshot();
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

  private enqueueAndSync(op: SyncOperation): void {
    const queue = this.readQueue();
    queue.push(op);
    this.writeQueue(queue);
    if (navigator.onLine) {
      void this.syncPendingQueue();
    }
  }

  getPendingCount(): number {
    return this.readQueue().length;
  }

  async syncPendingQueue(): Promise<{ synced: number; remaining: number }> {
    if (this.isSyncing || !navigator.onLine) {
      return { synced: 0, remaining: this.readQueue().length };
    }

    if (this.readQueue().length === 0) {
      return { synced: 0, remaining: 0 };
    }

    this.isSyncing = true;
    let totalSynced = 0;

    try {
      while (this.readQueue().length > 0) {
        if (!navigator.onLine) break;
        const batch = this.readQueue();
        const op = batch[0];

        try {
          await withTimeout(this.executeRemote(op));
          totalSynced++;
          // Eliminar solo el primer elemento actual (preserva operaciones nuevas que hayan entrado durante el await)
          const latest = this.readQueue();
          latest.shift();
          this.writeQueue(latest);
        } catch (err) {
          if (isNetworkError(err)) {
            return { synced: totalSynced, remaining: this.readQueue().length };
          }
          console.warn('Operación descartada durante sincronización:', op.type, err);
          totalSynced++;
          const latest = this.readQueue();
          latest.shift();
          this.writeQueue(latest);
        }
      }

      if (totalSynced > 0 && this.readQueue().length === 0) {
        this.onSyncComplete?.();
      }
      return { synced: totalSynced, remaining: this.readQueue().length };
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
        const remoteEntries = await withTimeout(this.remote.getEntries());
        this.writeCache({ entries: remoteEntries });
        return remoteEntries;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCacheSnapshot().entries;
  }

  async saveEntry(entry: TimeEntry): Promise<TimeEntry> {
    const cache = this.readCacheSnapshot();
    this.writeCache({ entries: [entry, ...cache.entries] });
    this.enqueueAndSync({ type: 'saveEntry', entry });
    return entry;
  }

  async saveEntriesBatch(entries: TimeEntry[]): Promise<TimeEntry[]> {
    if (entries.length === 0) return [];
    const cache = this.readCacheSnapshot();
    this.writeCache({ entries: [...entries, ...cache.entries] });
    this.enqueueAndSync({ type: 'saveEntriesBatch', entries });
    return entries;
  }

  async updateEntry(updated: TimeEntry): Promise<TimeEntry> {
    const cache = this.readCacheSnapshot();
    const existing = cache.entries.find(e => e.id === updated.id);
    if (existing && existing.status === 'closed') {
      throw new Error('No se puede modificar un horario cerrado.');
    }

    const withTimestamp = { ...updated, updatedAt: new Date().toISOString() };
    this.writeCache({
      entries: cache.entries.map(e => (e.id === updated.id ? withTimestamp : e)),
    });
    this.enqueueAndSync({ type: 'updateEntry', entry: withTimestamp });
    return withTimestamp;
  }

  async deleteEntry(id: string): Promise<boolean> {
    const cache = this.readCacheSnapshot();
    this.writeCache({ entries: cache.entries.filter(e => e.id !== id) });
    this.enqueueAndSync({ type: 'deleteEntry', id });
    return true;
  }

  async closeEntries(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const idSet = new Set(ids);
    const cache = this.readCacheSnapshot();

    this.writeCache({
      entries: cache.entries.map(e =>
        idSet.has(e.id) && e.status === 'open'
          ? { ...e, status: 'closed' as const, closedAt: now, updatedAt: now }
          : e
      ),
    });
    this.enqueueAndSync({ type: 'closeEntries', ids });
  }

  async updateOpenEntriesRate(newRate: number): Promise<void> {
    const now = new Date().toISOString();
    const cache = this.readCacheSnapshot();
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
    this.enqueueAndSync({ type: 'updateOpenEntriesRate', newRate });
  }

  async getActiveShift(): Promise<ActiveShift | null> {
    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        const shift = await withTimeout(this.remote.getActiveShift());
        this.writeCache({ activeShift: shift });
        return shift;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCacheSnapshot().activeShift;
  }

  async setActiveShift(shift: ActiveShift | null): Promise<void> {
    this.writeCache({ activeShift: shift });
    this.enqueueAndSync({ type: 'setActiveShift', shift });
  }

  async getSettings(): Promise<AppSettings> {
    if (navigator.onLine && this.readQueue().length === 0) {
      try {
        const settings = await withTimeout(this.remote.getSettings());
        this.writeCache({ settings });
        return settings;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    return this.readCacheSnapshot().settings;
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    this.writeCache({ settings });
    this.enqueueAndSync({ type: 'saveSettings', settings });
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
