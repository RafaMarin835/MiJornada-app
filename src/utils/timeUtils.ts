import type { TimeEntry } from '../types/models';

/**
 * Formatea un Date a 'YYYY-MM-DD' en hora local
 */
export function formatDateISO(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Extrae HH:mm de un Date en hora local
 */
export function formatTimeHM(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Convierte 'HH:mm' a minutos desde la medianoche
 */
export function timeStringToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Calcula la duración en minutos entre dos horas 'HH:mm'.
 * Si endTime < startTime, se asume cruce de medianoche (turno nocturno).
 */
export function calculateDuration(startTime: string, endTime: string): { durationMinutes: number; crossesMidnight: boolean } {
  const startMin = timeStringToMinutes(startTime);
  const endMin = timeStringToMinutes(endTime);

  if (endMin < startMin) {
    // Cruza medianoche: minutos restantes del día + minutos del día siguiente
    const durationMinutes = (24 * 60 - startMin) + endMin;
    return { durationMinutes, crossesMidnight: true };
  }

  return { durationMinutes: endMin - startMin, crossesMidnight: false };
}

/**
 * Convierte minutos a formato legible 'Xh Ym' (ej. 2h 15m)
 */
export function formatDurationReadable(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Convierte minutos a horas en formato decimal (ej. 135 min -> 2.25)
 */
export function minutesToDecimalHours(minutes: number): number {
  return Number((minutes / 60).toFixed(2));
}

/**
 * Calcula ganancias a partir de minutos y tarifa por hora
 */
export function calculateEarnings(durationMinutes: number, hourlyRate: number): number {
  return Number(((durationMinutes / 60) * hourlyRate).toFixed(2));
}

/**
 * Valida si un nuevo rango [startTime, endTime] en una fecha choca con horarios existentes
 */
export function checkOverlap(
  date: string,
  startTime: string,
  endTime: string,
  entries: TimeEntry[],
  excludeId?: string
): boolean {
  const newStart = timeStringToMinutes(startTime);
  const { durationMinutes: newDuration } = calculateDuration(startTime, endTime);
  const newEnd = newStart + newDuration; // en escala contigua

  const sameDayEntries = entries.filter(e => e.date === date && e.id !== excludeId);

  for (const entry of sameDayEntries) {
    const existStart = timeStringToMinutes(entry.startTime);
    const { durationMinutes: existDuration } = calculateDuration(entry.startTime, entry.endTime);
    const existEnd = existStart + existDuration;

    // Condición estándar de solapamiento en intervalos [a, b) y [c, d)
    if (Math.max(newStart, existStart) < Math.min(newEnd, existEnd)) {
      return true; // Hay colisión
    }
  }

  return false;
}

/**
 * Calcula el rango de Semana (Lunes a Domingo) para una fecha dada
 */
export function getWeekRange(dateStr: string): { start: string; end: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  
  // getDay(): 0 (Dom), 1 (Lun), ..., 6 (Sáb)
  const day = date.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  
  const monday = new Date(date);
  monday.setDate(date.getDate() + diffToMonday);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  return {
    start: formatDateISO(monday),
    end: formatDateISO(sunday)
  };
}

/**
 * Calcula el rango de Quincena (1-15 o 16-fin de mes) para una fecha dada
 */
export function getBiweekRange(dateStr: string): { start: string; end: string; label: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const year = y;
  const month = m;
  
  if (d <= 15) {
    return {
      start: `${year}-${String(month).padStart(2, '0')}-01`,
      end: `${year}-${String(month).padStart(2, '0')}-15`,
      label: `1ª Quincena de ${getMonthName(month)} ${year}`
    };
  } else {
    // Último día del mes
    const lastDay = new Date(year, month, 0).getDate();
    return {
      start: `${year}-${String(month).padStart(2, '0')}-16`,
      end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
      label: `2ª Quincena de ${getMonthName(month)} ${year}`
    };
  }
}

/**
 * Calcula el rango del Mes completo para una fecha dada
 */
export function getMonthRange(dateStr: string): { start: string; end: string; label: string } {
  const [y, m] = dateStr.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    label: `${getMonthName(m)} ${y}`
  };
}

export function getMonthName(monthNumber: number): string {
  const months = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];
  return months[monthNumber - 1] || '';
}

/**
 * Genera el listado de fechas 'YYYY-MM-DD' entre start y end inclusive
 */
export function getDaysInRange(start: string, end: string): string[] {
  const days: string[] = [];
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  
  const current = new Date(sy, sm - 1, sd);
  const target = new Date(ey, em - 1, ed);

  while (current <= target) {
    days.push(formatDateISO(current));
    current.setDate(current.getDate() + 1);
  }

  return days;
}

/**
 * Formato de fecha legible (ej. 'Lun 09 Nov')
 */
export function formatDisplayDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  
  return `${dayNames[date.getDay()]} ${String(d).padStart(2, '0')} ${monthNames[m - 1]}`;
}

/**
 * Genera opciones de hora en intervalos de 30 minutos ('00:00', '00:30', ..., '23:30')
 */
export function generateTimeOptions30Min(): string[] {
  const options: string[] = [];
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    options.push(`${hh}:00`);
    options.push(`${hh}:30`);
  }
  return options;
}
