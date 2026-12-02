import { supabase } from '../lib/supabase';
import type { ActiveShift, AppSettings, ITimeRepository, TimeEntry } from '../types/models';

const DEFAULT_SETTINGS: AppSettings = {
  globalHourlyRate: 10,
  currencySymbol: '₡',
  theme: 'light',
  paymentMode: 'hourly',
};

interface DbTimeEntry {
  id: string;
  user_id: string;
  date: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
  duration_minutes: number;
  hourly_rate: number;
  custom_rate: boolean;
  earnings: number;
  status: 'open' | 'closed';
  closed_at: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

function mapFromDb(row: DbTimeEntry): TimeEntry {
  return {
    id: row.id,
    userId: row.user_id,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    crossesMidnight: row.crosses_midnight,
    durationMinutes: row.duration_minutes,
    hourlyRate: Number(row.hourly_rate),
    customRate: row.custom_rate,
    earnings: Number(row.earnings),
    status: row.status,
    closedAt: row.closed_at ?? undefined,
    note: row.note ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapToDb(entry: TimeEntry, userId: string): DbTimeEntry {
  return {
    id: entry.id,
    user_id: userId,
    date: entry.date,
    start_time: entry.startTime,
    end_time: entry.endTime,
    crosses_midnight: entry.crossesMidnight,
    duration_minutes: entry.durationMinutes,
    hourly_rate: entry.hourlyRate,
    custom_rate: entry.customRate,
    earnings: entry.earnings,
    status: entry.status,
    closed_at: entry.closedAt ?? null,
    note: entry.note ?? null,
    created_at: entry.createdAt,
    updated_at: entry.updatedAt,
  };
}

export class SupabaseTimeRepository implements ITimeRepository {
  private userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  private get client() {
    if (!supabase) throw new Error('Supabase no está configurado.');
    return supabase;
  }

  async getEntries(): Promise<TimeEntry[]> {
    const { data, error } = await this.client
      .from('mj_time_entries')
      .select('*')
      .eq('user_id', this.userId)
      .order('date', { ascending: false })
      .order('start_time', { ascending: false });

    if (error) throw error;
    return (data as DbTimeEntry[]).map(mapFromDb);
  }

  async saveEntry(entry: TimeEntry): Promise<TimeEntry> {
    const payload = mapToDb(entry, this.userId);
    const { data, error } = await this.client
      .from('mj_time_entries')
      .upsert(payload, { onConflict: 'id' })
      .select()
      .single();

    if (error) throw error;
    return mapFromDb(data as DbTimeEntry);
  }

  async saveEntriesBatch(entries: TimeEntry[]): Promise<TimeEntry[]> {
    if (entries.length === 0) return [];
    const payload = entries.map(e => mapToDb(e, this.userId));
    const { data, error } = await this.client
      .from('mj_time_entries')
      .upsert(payload, { onConflict: 'id' })
      .select();

    if (error) throw error;
    return (data as DbTimeEntry[]).map(mapFromDb);
  }

  async updateEntry(updated: TimeEntry): Promise<TimeEntry> {
    if (updated.status === 'closed') {
      throw new Error('No se puede modificar un horario cerrado.');
    }

    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from('mj_time_entries')
      .update({
        date: updated.date,
        start_time: updated.startTime,
        end_time: updated.endTime,
        crosses_midnight: updated.crossesMidnight,
        duration_minutes: updated.durationMinutes,
        hourly_rate: updated.hourlyRate,
        custom_rate: updated.customRate,
        earnings: updated.earnings,
        note: updated.note ?? null,
        updated_at: now,
      })
      .eq('id', updated.id)
      .eq('user_id', this.userId)
      .eq('status', 'open')
      .select()
      .single();

    if (error) throw error;
    return mapFromDb(data as DbTimeEntry);
  }

  async deleteEntry(id: string): Promise<boolean> {
    const { error } = await this.client
      .from('mj_time_entries')
      .delete()
      .eq('id', id)
      .eq('user_id', this.userId);

    if (error) throw error;
    return true;
  }

  async closeEntries(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const { error } = await this.client
      .from('mj_time_entries')
      .update({
        status: 'closed',
        closed_at: now,
        updated_at: now,
      })
      .in('id', ids)
      .eq('user_id', this.userId)
      .eq('status', 'open');

    if (error) throw error;
  }

  async updateOpenEntriesRate(newRate: number): Promise<void> {
    const entries = await this.getEntries();
    const openEntries = entries.filter(e => e.status === 'open');
    if (openEntries.length === 0) return;

    const now = new Date().toISOString();
    const updates = openEntries.map(entry => {
      const earnings = Number(((entry.durationMinutes / 60) * newRate).toFixed(2));
      return this.client
        .from('mj_time_entries')
        .update({
          hourly_rate: newRate,
          earnings,
          custom_rate: false,
          updated_at: now,
        })
        .eq('id', entry.id)
        .eq('user_id', this.userId);
    });

    const results = await Promise.all(updates);
    const failed = results.find(r => r.error);
    if (failed?.error) throw failed.error;
  }

  async getActiveShift(): Promise<ActiveShift | null> {
    const { data, error } = await this.client
      .from('mj_active_shifts')
      .select('*')
      .eq('user_id', this.userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;

    return {
      startTime: data.start_time,
      hourlyRate: Number(data.hourly_rate),
      note: data.note ?? undefined,
    };
  }

  async setActiveShift(shift: ActiveShift | null): Promise<void> {
    if (!shift) {
      const { error } = await this.client
        .from('mj_active_shifts')
        .delete()
        .eq('user_id', this.userId);
      if (error) throw error;
      return;
    }

    const { error } = await this.client
      .from('mj_active_shifts')
      .upsert({
        user_id: this.userId,
        start_time: shift.startTime,
        hourly_rate: shift.hourlyRate,
        note: shift.note ?? null,
        updated_at: new Date().toISOString(),
      });
    if (error) throw error;
  }

  async getSettings(): Promise<AppSettings> {
    const { data, error } = await this.client
      .from('mj_settings')
      .select('*')
      .eq('user_id', this.userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return DEFAULT_SETTINGS;

    return {
      globalHourlyRate: Number(data.global_hourly_rate),
      currencySymbol: data.currency_symbol,
      theme: data.theme as 'light' | 'dark',
      paymentMode: data.payment_mode as 'hourly' | 'contract',
    };
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const { error } = await this.client
      .from('mj_settings')
      .upsert({
        user_id: this.userId,
        global_hourly_rate: settings.globalHourlyRate,
        currency_symbol: settings.currencySymbol,
        theme: settings.theme,
        payment_mode: settings.paymentMode,
        updated_at: new Date().toISOString(),
      });

    if (error) throw error;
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
        source: 'cloud',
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
        const payload = (parsed.entries as TimeEntry[]).map(e => mapToDb(e, this.userId));
        const { error } = await this.client
          .from('mj_time_entries')
          .upsert(payload, { onConflict: 'id' });
        if (error) throw error;
      }
      if (parsed.settings) {
        await this.saveSettings(parsed.settings);
      }
      if (parsed.activeShift !== undefined) {
        await this.setActiveShift(parsed.activeShift);
      }
      return true;
    } catch (e) {
      console.error('Error importando respaldo a la nube:', e);
      return false;
    }
  }
}
