import * as XLSX from 'xlsx';
import type { TimeEntry } from '../types/models';
import { formatDurationReadable, minutesToDecimalHours } from './timeUtils';

/**
 * Genera y descarga un archivo .xlsx real con los horarios filtrados y fila final de totales
 */
export function exportEntriesToExcel(
  entries: TimeEntry[],
  periodLabel: string,
  currencySymbol: string = '$'
): void {
  if (entries.length === 0) {
    alert('No hay horarios registrados en el periodo seleccionado para exportar.');
    return;
  }

  // Ordenar cronológicamente ascendente para el reporte
  const sorted = [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.startTime.localeCompare(b.startTime);
  });

  let totalMinutes = 0;
  let totalEarnings = 0;

  const dataRows = sorted.map(e => {
    totalMinutes += e.durationMinutes;
    totalEarnings += e.earnings;

    return {
      'Fecha': e.date,
      'Entrada': e.startTime,
      'Salida': e.crossesMidnight ? `${e.endTime} (+1d)` : e.endTime,
      'Duración': formatDurationReadable(e.durationMinutes),
      'Horas (Decimal)': minutesToDecimalHours(e.durationMinutes),
      'Tarifa / Hora': `${currencySymbol} ${e.hourlyRate.toFixed(2)}`,
      'Ganancia': Number(e.earnings.toFixed(2)),
      'Estado': e.status === 'closed' ? 'CERRADO' : 'ABIERTO',
      'Nota / Proyecto': e.note || ''
    };
  });

  // Fila resumen de totales
  const summaryRow = {
    'Fecha': 'TOTALES',
    'Entrada': '',
    'Salida': '',
    'Duración': formatDurationReadable(totalMinutes),
    'Horas (Decimal)': minutesToDecimalHours(totalMinutes),
    'Tarifa / Hora': '',
    'Ganancia': Number(totalEarnings.toFixed(2)),
    'Estado': `${sorted.length} turnos`,
    'Nota / Proyecto': `Periodo: ${periodLabel}`
  };

  const fullData = [...dataRows, summaryRow];

  const worksheet = XLSX.utils.json_to_sheet(fullData);

  // Ajuste de ancho de columnas
  worksheet['!cols'] = [
    { wch: 12 }, // Fecha
    { wch: 10 }, // Entrada
    { wch: 12 }, // Salida
    { wch: 12 }, // Duración
    { wch: 14 }, // Horas Decimal
    { wch: 14 }, // Tarifa
    { wch: 12 }, // Ganancia
    { wch: 12 }, // Estado
    { wch: 30 }  // Nota
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Horas Trabajadas');

  // Nombre de archivo limpio
  const cleanLabel = periodLabel.replace(/[\/\s:]+/g, '_');
  const filename = `Reporte_Horas_${cleanLabel}.xlsx`;

  XLSX.writeFile(workbook, filename);
}
