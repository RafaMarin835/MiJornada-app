import type { ActiveShift, AppSettings, ITimeRepository, TimeEntry } from '../types/models';

const STORAGE_KEYS = {
  ENTRIES: 'gestor_time_entries',
  SETTINGS: 'gestor_settings',
  ACTIVE_SHIFT: 'gestor_active_shift',
};

const DEFAULT_SETTINGS: AppSettings = {
  globalHourlyRate: 10,
  currencySymbol: '$',
  theme: 'light',
  paymentMode: 'hourly',
};

/**
 * Implementación local desacoplada mediante interfaz ITimeRepository.
 * Hoy persiste en localStorage. En el futuro, se puede crear CloudTimeRepository
 * (con Supabase o Firebase) que implemente la misma interfaz sin tocar componentes de UI.
 */
export class LocalTimeRepository implements ITimeRepository {
  async getEntries(): Promise<TimeEntry[]> {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ENTRIES);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      console.error('Error al leer horarios locales:', e);
      return [];
    }
  }

  private saveAllEntries(entries: TimeEntry[]): void {
    localStorage.setItem(STORAGE_KEYS.ENTRIES, JSON.stringify(entries));
  }

  async saveEntry(entry: TimeEntry): Promise<TimeEntry> {
    const entries = await this.getEntries();
    entries.unshift(entry);
    this.saveAllEntries(entries);
    return entry;
  }

  async updateEntry(updated: TimeEntry): Promise<TimeEntry> {
    const entries = await this.getEntries();
    const index = entries.findIndex(e => e.id === updated.id);
    if (index !== -1) {
      // Regla de negocio: los horarios cerrados no se alteran
      if (entries[index].status === 'closed') {
        throw new Error('No se puede modificar un horario cerrado.');
      }
      entries[index] = {
        ...updated,
        updatedAt: new Date().toISOString()
      };
      this.saveAllEntries(entries);
      return entries[index];
    }
    throw new Error('Horario no encontrado.');
  }

  async deleteEntry(id: string): Promise<boolean> {
    const entries = await this.getEntries();
    const entry = entries.find(e => e.id === id);
    if (!entry) return false;
    const filtered = entries.filter(e => e.id !== id);
    this.saveAllEntries(filtered);
    return true;
  }

  async closeEntries(ids: string[]): Promise<void> {
    const entries = await this.getEntries();
    const now = new Date().toISOString();
    const idSet = new Set(ids);
    
    const updated = entries.map(entry => {
      if (idSet.has(entry.id) && entry.status === 'open') {
        return {
          ...entry,
          status: 'closed' as const,
          closedAt: now,
          updatedAt: now
        };
      }
      return entry;
    });

    this.saveAllEntries(updated);
  }

  async updateOpenEntriesRate(newRate: number): Promise<void> {
    const entries = await this.getEntries();
    const now = new Date().toISOString();
    
    const updated = entries.map(entry => {
      if (entry.status === 'open') {
        const earnings = Number(((entry.durationMinutes / 60) * newRate).toFixed(2));
        return {
          ...entry,
          hourlyRate: newRate,
          earnings,
          customRate: false,
          updatedAt: now
        };
      }
      return entry;
    });

    this.saveAllEntries(updated);
  }

  async getActiveShift(): Promise<ActiveShift | null> {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ACTIVE_SHIFT);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }

  async setActiveShift(shift: ActiveShift | null): Promise<void> {
    if (shift) {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_SHIFT, JSON.stringify(shift));
    } else {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_SHIFT);
    }
  }

  async getSettings(): Promise<AppSettings> {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      return data ? { ...DEFAULT_SETTINGS, ...JSON.parse(data) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    return settings;
  }

  async exportBackup(): Promise<string> {
    const entries = await this.getEntries();
    const settings = await this.getSettings();
    const activeShift = await this.getActiveShift();
    
    const backup = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      settings,
      entries,
      activeShift
    };

    return JSON.stringify(backup, null, 2);
  }

  async importBackup(jsonData: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(jsonData);
      if (Array.isArray(parsed.entries)) {
        this.saveAllEntries(parsed.entries);
      }
      if (parsed.settings) {
        await this.saveSettings(parsed.settings);
      }
      if (parsed.activeShift !== undefined) {
        await this.setActiveShift(parsed.activeShift);
      }
      return true;
    } catch (e) {
      console.error('Error importando respaldo:', e);
      return false;
    }
  }
  async clearEntriesAndShift(): Promise<void> {
    localStorage.removeItem(STORAGE_KEYS.ENTRIES);
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_SHIFT);
  }
}

export const localRepository = new LocalTimeRepository();
export const repository: ITimeRepository = localRepository;
