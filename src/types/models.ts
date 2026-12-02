export type EntryStatus = 'open' | 'closed';
export type PaymentMode = 'hourly' | 'contract';
export type AccentColor = 'emerald' | 'blue' | 'violet' | 'amber' | 'rose';
export type UiScale = 'normal' | 'large' | 'xlarge';

export interface ActiveShift {
  startTime: string;      // ISO 8601 string (fecha y hora exacta en que se inició)
  hourlyRate: number;     // Tarifa con la que se inició
  note?: string;
}

export interface TimeEntry {
  id: string;             // Identificador único (UUID)
  userId?: string;        // Preparado para sincronización en la nube
  date: string;           // YYYY-MM-DD (fecha del turno)
  startTime: string;      // HH:mm (formato 24h)
  endTime: string;        // HH:mm (formato 24h)
  crossesMidnight: boolean; // Si terminó al día siguiente
  durationMinutes: number;  // Minutos netos trabajados
  hourlyRate: number;       // Tarifa aplicada a este horario
  customRate: boolean;      // Indica si tiene tarifa personalizada
  earnings: number;         // (durationMinutes / 60) * hourlyRate
  status: EntryStatus;      // 'open' (editable/borrable) | 'closed' (inmutable)
  closedAt?: string;        // ISO timestamp si está cerrado
  note?: string;            // Nota o descripción opcional
  createdAt: string;        // ISO timestamp
  updatedAt: string;        // ISO timestamp
}

export interface AppSettings {
  globalHourlyRate: number;
  currencySymbol: string;
  theme: 'light' | 'dark';
  paymentMode: PaymentMode;
}

export type PeriodType = 'day' | 'week' | 'biweek' | 'month' | 'custom';

export interface PeriodFilter {
  type: PeriodType;
  referenceDate: string; // YYYY-MM-DD
  startDate?: string;    // Para custom
  endDate?: string;      // Para custom
  selectedDays?: string[]; // Días específicos dentro del rango (YYYY-MM-DD)
}

export interface ITimeRepository {
  getEntries(): Promise<TimeEntry[]>;
  saveEntry(entry: TimeEntry): Promise<TimeEntry>;
  updateEntry(entry: TimeEntry): Promise<TimeEntry>;
  deleteEntry(id: string): Promise<boolean>;
  closeEntries(ids: string[]): Promise<void>;
  updateOpenEntriesRate(newRate: number): Promise<void>;
  
  getActiveShift(): Promise<ActiveShift | null>;
  setActiveShift(shift: ActiveShift | null): Promise<void>;
  
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;

  exportBackup(): Promise<string>;
  importBackup(jsonData: string): Promise<boolean>;
}

