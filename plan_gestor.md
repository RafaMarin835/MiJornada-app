# Plan Maestro: Gestor de Horas de Trabajo (`plan_gestor.md`)

## 1. Visión y Objetivo
Aplicación web progresiva (**PWA**, *Mobile-First* y *Offline-First*) diseñada para gestionar horas trabajadas, calcular ganancias según tarifa por hora (con soporte estructural para contratos en el futuro), administrar cierres de horario inmutables por periodo y exportar reportes listos para Excel.

---

## 2. Stack Tecnológico Elegido

- **Frontend / Core**: **React 19 + TypeScript + Vite**
  - *Motivo*: Tipado estricto de extremo a extremo. Garantiza que las estructuras de datos estén listas desde el día 1 para migrar o sincronizar con una base de datos relacional en la nube sin tocar la interfaz.
- **Estilos e Interfaz**: **Tailwind CSS**
  - *Motivo*: Desarrollo ágil con diseño adaptativo (*Mobile-First*), soporte nativo para tema Claro/Oscuro mediante variables CSS y cero sobrecarga visual.
- **Persistencia Actual y Escalabilidad a Nube**: **Patrón Repositorio (`ITimeRepository`)**
  - *Fase 1 (Actual)*: `LocalTimeRepository` sobre almacenamiento local del navegador (`localStorage` / `IndexedDB`) con exportación e importación de copias de seguridad en `.json`.
  - *Fase 2 (Futura)*: `CloudTimeRepository` (ej. Supabase / PostgreSQL / Firebase). Al estar desacoplado tras una interfaz asíncrona (`Promise`), la interfaz gráfica no requerirá cambios.
- **Soporte Móvil / Offline**: **PWA (`manifest.webmanifest` + Service Worker)**
  - *Motivo*: Instalable en la pantalla de inicio de Android, iOS y PC; funciona sin conexión.
- **Exportación a Excel**: **Generación nativa `.xlsx` (`xlsx` / SheetJS)**
  - *Motivo*: Permite abrir los reportes directamente en Microsoft Excel o Google Sheets con columnas estructuradas y fila de sumatoria total.

---

## 3. Requerimientos Funcionales y Reglas de Negocio

### 3.1. Registro de Horario en Vivo ("Iniciar" / "Finalizar")
1. **Botón de Inicio**: Al tocar **"Iniciar horario"**, el sistema registra inmediatamente la fecha y hora exacta del dispositivo (`ActiveShift`).
2. **Persistencia de Turno Activo**: Si se cierra la pestaña o se apaga el teléfono, el turno iniciado se conserva. No requiere un cronómetro segundo a segundo; muestra la hora de entrada y el tiempo transcurrido aproximado.
3. **Botón de Finalización**: El turno activo habilita el botón **"Finalizar horario"**, el cual toma la hora de salida, calcula los minutos trabajados y guarda el registro como horario **Abierto** (`open`).
4. **Pausas / Descansos**: Cada bloque de trabajo es un horario independiente dentro del mismo día (finalizar al salir a descanso e iniciar uno nuevo al regresar).

### 3.2. Registro Manual y Turnos Nocturnos
1. Se pueden agregar horarios manualmente para el **día actual o días anteriores**.
2. Al crear un horario manual, se puede definir su fecha, hora de inicio, hora de fin, tarifa por hora (precargada con la tarifa global), nota opcional y si nace **Abierto** o **Cerrado**.
3. **Cruce de Medianoche**: Si la hora de salida es menor que la hora de entrada (ej. `22:00` a `02:00`), el sistema calcula automáticamente la duración cruzando la medianoche y asigna el registro al día en que inició el turno.
4. **Control de Solapamientos**: El sistema valida e impide que dos horarios de una misma fecha se solapen en su rango de horas.

### 3.3. Cierre de Horarios (Inmutabilidad)
1. Cada horario tiene un estado: **Abierto (`open`)** o **Cerrado (`closed`)**.
2. Un horario en estado **Cerrado** no puede editarse ni alterar sus horas/tarifas, pero **sí se permite eliminarlo** si el usuario lo requiere (previa confirmación).
3. **Cierre Masivo por Periodo (Semana / Quincena / Mes / Vista actual)**: Permite cerrar de una sola vez todos los horarios actualmente abiertos dentro del periodo seleccionado para no cerrarlos uno por uno.
4. **Flexibilidad retroactiva**: Cerrar los horarios actuales de un periodo bloquea únicamente esos registros; si se olvidó registrar un turno en esas fechas, aún es posible agregar un nuevo horario (abierto o cerrado).

### 3.4. CRUD e Historial con Filtros de Periodo
1. **CRUD de Horarios Abiertos**: Crear, ver, editar (fecha, horas, tarifa individual, nota) y eliminar cualquier horario mientras permanezca en estado `open`.
2. **Visualización y Filtros del Historial**:
   - **Por Día**: Muestra un día específico.
   - **Por Semana**: Rango de **Lunes a Domingo**.
   - **Por Quincena**: Calendario fijo del **1 al 15** y del **16 al último día del mes**.
   - **Por Mes**: Mes calendario completo.
   - **Selección Personalizada**: Permite elegir un rango de fechas (`Desde` – `Hasta`) o marcar días específicos dentro del periodo para ver cuánto se ganó exactamente en esos días.

### 3.5. Gestión de Tarifas y Moneda (Global e Individual)
1. **Moneda Configurable**: Permite elegir entre **Colones (`₡`)** y **Dólares (`$`)**.
2. **Valor Global de Pago por Hora**: Configurable en cualquier momento desde la barra superior.
3. **Actualización en Horarios Abiertos**: Al modificar la tarifa global, esta se aplica a los nuevos horarios y el sistema consulta al usuario: *"¿Deseas actualizar también la tarifa de todos los horarios abiertos actuales?"*.
4. **Tarifa Específica por Horario**: Cualquier horario abierto puede modificar su propio precio por hora sin alterar la tarifa global.

### 3.6. Cálculo de Ganancias
- El cálculo es **proporcional exacto al minuto trabajado**:
  $$\text{Ganancia} = \left(\frac{\text{Minutos Trabajados}}{60}\right) \times \text{Tarifa por Hora}$$
- Se muestra tanto el formato legible (`Xh Ym`, ej. `2h 15m`) como el formato decimal (`2.25 h`) útil para contabilidad y Excel.
- El panel de resumen muestra en todo momento: **Ganancia Total del Periodo**, **Horas Totales**, **Ganancia en Abiertos** y **Ganancia en Cerrados**.

### 3.7. Exportación y Respaldo
1. **Exportar a Excel (`.xlsx`)**: Exporta los horarios correspondientes al filtro activo en pantalla (incluyendo selección de días específicos), detallando Fecha, Entrada, Salida, Duración (`HH:MM`), Horas Decimales, Tarifa/h, Ganancia, Estado y Nota, cerrando con una **fila resumen de Totales**.
2. **Respaldo Portable (`.json`)**: Exportación e importación completa de datos para transferir información entre el móvil y la PC mientras se opera en modo local.

### 3.8. Tema Visual e Interfaz Minimalista
1. **Selector de Tema Claro / Oscuro**: Persistente y accesible con un toque.
2. **Interfaz en Ventana Única (*Single-Screen UX*)**: Sin menús complejos ni navegación profunda. Toda la información esencial (Botón de Inicio/Fin, Resumen de Ganancias, Filtros de Periodo e Historial editable) convive en una vista limpia, con tipografía tabular para cifras y mínima saturación de iconos.

---

## 4. Modelo de Datos (`TimeEntry` & `AppSettings`)

```typescript
export type EntryStatus = 'open' | 'closed';
export type PaymentMode = 'hourly' | 'contract';

export interface ActiveShift {
  startTime: string;      // ISO 8601 timestamp
  hourlyRate: number;
  note?: string;
}

export interface TimeEntry {
  id: string;             // UUID v4 (listo para PK en base de datos cloud)
  userId?: string;        // Reservado para futura autenticación en la nube
  date: string;           // YYYY-MM-DD (fecha de inicio del turno)
  startTime: string;      // HH:mm (24h)
  endTime: string;        // HH:mm (24h)
  crossesMidnight: boolean;
  durationMinutes: number;
  hourlyRate: number;
  customRate: boolean;
  earnings: number;
  status: EntryStatus;
  closedAt?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  globalHourlyRate: number;
  currencySymbol: string;
  theme: 'light' | 'dark';
  paymentMode: PaymentMode;
}
```

---

## 5. Hoja de Ruta (Roadmap)

- **Fase 1 (MVP Actual)**:
  - Reloj de entrada/salida con persistencia local.
  - CRUD completo de horarios abiertos y registro manual con soporte de cruce de medianoche y validación de solapamientos.
  - Cierres individuales y masivos por Día, Semana, Quincena, Mes o selección de días.
  - Tarifa global e individual con actualización opcional de abiertos.
  - Exportación a Excel (`.xlsx`) y respaldo `.json`.
  - Tema Claro/Oscuro e interfaz minimalista adaptable a móvil y escritorio.
- **Fase 2 (Futuro — Sincronización Cloud)**:
  - Implementar `SupabaseTimeRepository` cumpliendo la interfaz `ITimeRepository`.
  - Autenticación ligera para sincronizar automáticamente móvil y PC.
- **Fase 3 (Futuro — Modalidad por Contrato)**:
  - Activar `paymentMode: 'contract'` permitiendo definir monto fijo por proyecto/quincena o meta de horas contratadas.

