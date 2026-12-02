import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Play, Square, Plus, Trash2, Edit3, Download, Upload, FileSpreadsheet, 
  Sun, Moon, Lock, CheckCircle2, ChevronLeft, ChevronRight, AlertCircle, X, Calendar,
  Cloud, LogOut, User, Settings, Palette, Type, WifiOff, RefreshCw
} from 'lucide-react';
import type { AccentColor, ActiveShift, AppSettings, ITimeRepository, PeriodFilter, PeriodType, TimeEntry, UiScale } from './types/models';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { localRepository } from './services/repository';
import { SupabaseTimeRepository } from './services/supabaseRepository';
import { OfflineSyncRepository } from './services/offlineSyncRepository';
import {
  fetchUserProfile,
  getCachedUserProfile,
  setCachedUserProfile,
  signInWithIdentifier,
  signOutCloud,
  signUpWithUsername,
  type AuthUserSummary,
} from './services/authService';
import { 
  calculateDuration, calculateEarnings, checkOverlap, formatDateISO, 
  formatDisplayDate, formatDurationReadable, formatTimeHM, generateTimeOptions30Min, getBiweekRange, 
  getDaysInRange, getMonthRange, getWeekRange, minutesToDecimalHours 
} from './utils/timeUtils';
import { exportEntriesToExcel } from './utils/excelExport';

const TIME_OPTIONS = generateTimeOptions30Min();
const UI_PREFS_KEY = 'gestor_ui_prefs';

const ACCENT_OPTIONS: { id: AccentColor; label: string; swatch: string }[] = [
  { id: 'emerald', label: 'Verde', swatch: '#059669' },
  { id: 'blue', label: 'Azul', swatch: '#2563eb' },
  { id: 'violet', label: 'Morado', swatch: '#7c3aed' },
  { id: 'amber', label: 'Ámbar', swatch: '#d97706' },
  { id: 'rose', label: 'Rosa', swatch: '#e11d48' },
];

const SCALE_OPTIONS: { id: UiScale; label: string; px: string; desc: string }[] = [
  { id: 'normal', label: 'Normal', px: '16px', desc: 'Estándar' },
  { id: 'large', label: 'Grande', px: '18px', desc: '+12%' },
  { id: 'xlarge', label: 'Muy grande', px: '20px', desc: '+25%' },
];

function loadUiPrefs(): { accentColor: AccentColor; uiScale: UiScale } {
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        accentColor: parsed.accentColor || 'emerald',
        uiScale: parsed.uiScale || 'normal',
      };
    }
  } catch {
    // ignorar errores de lectura
  }
  return { accentColor: 'emerald', uiScale: 'normal' };
}

export function App() {
  // Estado principal
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    globalHourlyRate: 10,
    currencySymbol: '₡',
    theme: 'light',
    paymentMode: 'hourly'
  });
  const [activeShift, setActiveShift] = useState<ActiveShift | null>(null);
  const [elapsedMinutes, setElapsedMinutes] = useState(0);

  // Filtros de periodo (Semanal por defecto)
  const todayStr = useMemo(() => formatDateISO(new Date()), []);
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>({
    type: 'week',
    referenceDate: todayStr,
    selectedDays: []
  });

  // Modales
  const [showManualModal, setShowManualModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [showRateModal, setShowRateModal] = useState(false);
  const [tempRate, setTempRate] = useState<string>('10');
  const [tempCurrency, setTempCurrency] = useState<string>('₡');
  const [showCloseConfirmModal, setShowCloseConfirmModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Preferencias visuales y accesibilidad (persistidas localmente por dispositivo)
  const initialUiPrefs = useMemo(() => loadUiPrefs(), []);
  const [accentColor, setAccentColor] = useState<AccentColor>(initialUiPrefs.accentColor);
  const [uiScale, setUiScale] = useState<UiScale>(initialUiPrefs.uiScale);

  useEffect(() => {
    document.documentElement.dataset.accent = accentColor;
    const scaleItem = SCALE_OPTIONS.find(s => s.id === uiScale) || SCALE_OPTIONS[0];
    document.documentElement.style.fontSize = scaleItem.px;
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ accentColor, uiScale }));
  }, [accentColor, uiScale]);

  const handleChangeCurrencyOnly = async (symbol: string) => {
    const updated: AppSettings = { ...settings, currencySymbol: symbol };
    setSettings(updated);
    setTempCurrency(symbol);
    await activeRepo.saveSettings(updated);
  };
  
  // Formulario manual
  const [formDate, setFormDate] = useState(todayStr);
  const [formStartTime, setFormStartTime] = useState('09:00');
  const [formEndTime, setFormEndTime] = useState('17:00');
  const [formRate, setFormRate] = useState<string>('10');
  const [formNote, setFormNote] = useState('');
  const [formStatus, setFormStatus] = useState<'open' | 'closed'>('open');
  const [formError, setFormError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const datePickerRef = useRef<HTMLInputElement>(null);

  // Estado de Autenticación y Nube (Supabase) - arranque instantáneo desde caché
  const cachedUserInitial = useMemo(
    () => (isSupabaseConfigured ? getCachedUserProfile() : null),
    []
  );
  const [cloudUser, setCloudUser] = useState<AuthUserSummary | null>(cachedUserInitial);
  const [authInitialized, setAuthInitialized] = useState(
    !isSupabaseConfigured || cachedUserInitial !== null || !navigator.onLine
  );
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authIdentifier, setAuthIdentifier] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Migración de datos locales -> nube al iniciar sesión / registrarse
  const [pendingMigration, setPendingMigration] = useState<{
    user: AuthUserSummary;
    cloudRepo: SupabaseTimeRepository;
    nonConflicting: TimeEntry[];
    conflicting: TimeEntry[];
    localShift: ActiveShift | null;
  } | null>(null);
  const [migrating, setMigrating] = useState(false);

  // Estado de red y cola offline
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncingNow, setSyncingNow] = useState(false);

  // Carga de datos desde el repositorio activo (local o nube offline-first)
  const loadFromRepository = async (repo: ITimeRepository) => {
    const loadedSettings = await repo.getSettings();
    setSettings(loadedSettings);
    setTempRate(String(loadedSettings.globalHourlyRate));
    setTempCurrency(loadedSettings.currencySymbol || '$');
    setFormRate(String(loadedSettings.globalHourlyRate));

    if (loadedSettings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    const [loadedEntries, shift] = await Promise.all([
      repo.getEntries(),
      repo.getActiveShift(),
    ]);
    setEntries(loadedEntries);
    setActiveShift(shift);
  };

  // Repositorio en la nube con caché offline y cola de sincronización
  const offlineCloudRepo = useMemo(() => {
    if (!cloudUser) return null;
    const repo = new OfflineSyncRepository(cloudUser.id, {
      onPendingChange: setPendingSyncCount,
      onSyncComplete: () => {
        loadFromRepository(repo);
      },
    });
    return repo;
  }, [cloudUser]);

  const activeRepo: ITimeRepository = offlineCloudRepo ?? localRepository;

  // Restaurar / validar sesión de Supabase en segundo plano sin bloquear el arranque offline
  useEffect(() => {
    if (!supabase) return;
    let mounted = true;

    async function restoreSession() {
      if (!navigator.onLine) {
        if (mounted) setAuthInitialized(true);
        return;
      }

      try {
        const sessionPromise = supabase!.auth.getSession();
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Session check timeout')), 3500)
        );
        const { data } = await Promise.race([sessionPromise, timeoutPromise]);
        if (!mounted) return;
        if (data.session?.user) {
          const profile = await fetchUserProfile(data.session.user.id);
          const resolved: AuthUserSummary = profile || {
            id: data.session.user.id,
            username: (data.session.user.user_metadata?.username as string) || 'usuario',
            email: data.session.user.email || '',
          };
          setCachedUserProfile(resolved);
          if (mounted) setCloudUser(resolved);
        } else {
          // Si ya no hay sesión en Supabase y estamos online, limpiar caché si no hay pendientes
          const cached = getCachedUserProfile();
          if (cached) {
            setCachedUserProfile(null);
            if (mounted) setCloudUser(null);
          }
        }
      } catch {
        // Si la red falló o expiró el timeout, mantenemos el usuario cacheado sin bloquear
      } finally {
        if (mounted) setAuthInitialized(true);
      }
    }

    restoreSession();
    return () => {
      mounted = false;
    };
  }, []);

  // Sincronización automática al recuperar internet y escucha de red
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (offlineCloudRepo) {
        offlineCloudRepo.syncPendingQueue();
      }
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [offlineCloudRepo]);

  useEffect(() => {
    if (!authInitialized) return;
    if (offlineCloudRepo) {
      // Pintar inmediatamente desde caché local (0 ms al recargar offline)
      const snap = offlineCloudRepo.readCacheSnapshot();
      setEntries(snap.entries);
      setActiveShift(snap.activeShift);
      setSettings(snap.settings);
      setTempRate(String(snap.settings.globalHourlyRate));
      setTempCurrency(snap.settings.currencySymbol || '₡');
      setFormRate(String(snap.settings.globalHourlyRate));
      if (snap.settings.theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }

      setPendingSyncCount(offlineCloudRepo.getPendingCount());
      if (navigator.onLine) {
        if (offlineCloudRepo.getPendingCount() > 0) {
          offlineCloudRepo.syncPendingQueue().then(() => loadFromRepository(offlineCloudRepo));
        } else {
          loadFromRepository(offlineCloudRepo);
        }
      }
      return;
    }

    setPendingSyncCount(0);
    loadFromRepository(activeRepo);
  }, [activeRepo, offlineCloudRepo, authInitialized]);

  const handleManualSync = async () => {
    if (!offlineCloudRepo || !navigator.onLine || syncingNow) return;
    setSyncingNow(true);
    try {
      await offlineCloudRepo.syncPendingQueue();
      await loadFromRepository(offlineCloudRepo);
    } finally {
      setSyncingNow(false);
    }
  };

  // Procesar flujo post-login/registro (detectar datos locales y choques con la nube)
  const handlePostAuth = async (user: AuthUserSummary) => {
    setCachedUserProfile(user);
    const cloudRepo = new SupabaseTimeRepository(user.id);
    const [localEntries, localShift] = await Promise.all([
      localRepository.getEntries(),
      localRepository.getActiveShift(),
    ]);

    if (localEntries.length === 0 && !localShift) {
      setCloudUser(user);
      setShowAuthModal(false);
      return;
    }

    const cloudEntries = await cloudRepo.getEntries();
    const acceptedForUpload: TimeEntry[] = [];
    const conflicting: TimeEntry[] = [];

    for (const localEntry of localEntries) {
      const collidesWithCloud = checkOverlap(
        localEntry.date,
        localEntry.startTime,
        localEntry.endTime,
        cloudEntries
      );
      const collidesWithAccepted = checkOverlap(
        localEntry.date,
        localEntry.startTime,
        localEntry.endTime,
        acceptedForUpload
      );

      if (collidesWithCloud || collidesWithAccepted) {
        conflicting.push(localEntry);
      } else {
        acceptedForUpload.push(localEntry);
      }
    }

    setShowAuthModal(false);
    setPendingMigration({
      user,
      cloudRepo,
      nonConflicting: acceptedForUpload,
      conflicting,
      localShift,
    });
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);

    try {
      let user: AuthUserSummary;
      if (authMode === 'login') {
        user = await signInWithIdentifier(authIdentifier, authPassword);
      } else {
        if (authPassword.length < 6) {
          throw new Error('La contraseña debe tener al menos 6 caracteres.');
        }
        user = await signUpWithUsername(authUsername, authEmail, authPassword);
      }

      setAuthPassword('');
      await handlePostAuth(user);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error de autenticación.';
      setAuthError(message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleConfirmMigration = async (uploadLocal: boolean) => {
    if (!pendingMigration) return;
    setMigrating(true);
    try {
      const { user, cloudRepo, nonConflicting, localShift } = pendingMigration;
      if (uploadLocal) {
        if (nonConflicting.length > 0) {
          await cloudRepo.saveEntriesBatch(nonConflicting);
        }
        if (localShift) {
          const existingCloudShift = await cloudRepo.getActiveShift();
          if (!existingCloudShift) {
            await cloudRepo.setActiveShift(localShift);
          }
        }
      }
      await localRepository.clearEntriesAndShift();
      setPendingMigration(null);
      setCloudUser(user);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al sincronizar con la nube.');
    } finally {
      setMigrating(false);
    }
  };

  const handleLogout = async () => {
    const msg =
      pendingSyncCount > 0
        ? `Tienes ${pendingSyncCount} cambio(s) pendiente(s) por subir a la nube. Si cierras sesión ahora no se subirán hasta que vuelvas a iniciar sesión con esta cuenta. ¿Cerrar sesión de todas formas?`
        : '¿Cerrar sesión? Al salir volverás al modo local en este dispositivo.';
    if (!confirm(msg)) return;
    await signOutCloud();
    setCloudUser(null);
  };

  // Timer para turno activo (calcula tiempo transcurrido en minutos)
  useEffect(() => {
    if (!activeShift) {
      setElapsedMinutes(0);
      return;
    }
    const updateElapsed = () => {
      const start = new Date(activeShift.startTime).getTime();
      const now = new Date().getTime();
      const diffMinutes = Math.floor((now - start) / 60000);
      setElapsedMinutes(Math.max(0, diffMinutes));
    };
    updateElapsed();
    const interval = setInterval(updateElapsed, 30000); // actualiza cada 30 segundos
    return () => clearInterval(interval);
  }, [activeShift]);

  // Cambiar tema
  const toggleTheme = async () => {
    const newTheme: 'light' | 'dark' = settings.theme === 'light' ? 'dark' : 'light';
    const updated: AppSettings = { ...settings, theme: newTheme };
    setSettings(updated);
    await activeRepo.saveSettings(updated);
    if (newTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  // 1. Iniciar Horario en vivo
  const handleStartShift = async () => {
    const now = new Date();
    const shift: ActiveShift = {
      startTime: now.toISOString(),
      hourlyRate: settings.globalHourlyRate,
    };
    await activeRepo.setActiveShift(shift);
    setActiveShift(shift);
  };

  // 1.1 Finalizar Horario en vivo
  const handleEndShift = async () => {
    if (!activeShift) return;
    const startDate = new Date(activeShift.startTime);
    const endDate = new Date();

    const date = formatDateISO(startDate);
    const startTime = formatTimeHM(startDate);
    const endTime = formatTimeHM(endDate);

    const { durationMinutes, crossesMidnight } = calculateDuration(startTime, endTime);
    if (durationMinutes <= 0) {
      alert('La duración debe ser mayor a 0 minutos.');
      return;
    }

    // Validar solapamientos
    if (checkOverlap(date, startTime, endTime, entries)) {
      alert('Este horario se solapa con otro horario ya existente en la misma fecha.');
      return;
    }

    const earnings = calculateEarnings(durationMinutes, activeShift.hourlyRate);

    const newEntry: TimeEntry = {
      id: crypto.randomUUID(),
      date,
      startTime,
      endTime,
      crossesMidnight,
      durationMinutes,
      hourlyRate: activeShift.hourlyRate,
      customRate: activeShift.hourlyRate !== settings.globalHourlyRate,
      earnings,
      status: 'open',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await activeRepo.saveEntry(newEntry);
    await activeRepo.setActiveShift(null);
    setActiveShift(null);
    setEntries(prev => [newEntry, ...prev]);
  };

  // Cancelar turno en vivo sin guardar
  const handleCancelShift = async () => {
    if (confirm('¿Deseas descartar el turno activo sin guardarlo?')) {
      await activeRepo.setActiveShift(null);
      setActiveShift(null);
    }
  };

  // 2. Guardar Horario Manual (Crear o Editar)
  const handleSaveManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const rateNum = parseFloat(formRate);
    if (isNaN(rateNum) || rateNum <= 0) {
      setFormError('Introduce una tarifa válida mayor a 0.');
      return;
    }

    const { durationMinutes, crossesMidnight } = calculateDuration(formStartTime, formEndTime);
    if (durationMinutes <= 0) {
      setFormError('La hora de inicio y fin no pueden ser idénticas.');
      return;
    }

    // Comprobar solapamiento
    const isOverlapping = checkOverlap(
      formDate, 
      formStartTime, 
      formEndTime, 
      entries, 
      editingEntry?.id
    );

    if (isOverlapping) {
      setFormError('Ya existe otro horario registrado que se cruza con estas horas.');
      return;
    }

    const earnings = calculateEarnings(durationMinutes, rateNum);

    if (editingEntry) {
      // Editar existente (solo si está abierto)
      if (editingEntry.status === 'closed') {
        alert('Este horario está cerrado y no puede alterarse.');
        return;
      }
      const updated: TimeEntry = {
        ...editingEntry,
        date: formDate,
        startTime: formStartTime,
        endTime: formEndTime,
        crossesMidnight,
        durationMinutes,
        hourlyRate: rateNum,
        customRate: rateNum !== settings.globalHourlyRate,
        earnings,
        note: formNote.trim() || undefined,
        updatedAt: new Date().toISOString(),
      };
      await activeRepo.updateEntry(updated);
      setEntries(prev => prev.map(item => item.id === updated.id ? updated : item));
    } else {
      // Crear nuevo
      const newEntry: TimeEntry = {
        id: crypto.randomUUID(),
        date: formDate,
        startTime: formStartTime,
        endTime: formEndTime,
        crossesMidnight,
        durationMinutes,
        hourlyRate: rateNum,
        customRate: rateNum !== settings.globalHourlyRate,
        earnings,
        status: formStatus,
        closedAt: formStatus === 'closed' ? new Date().toISOString() : undefined,
        note: formNote.trim() || undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await activeRepo.saveEntry(newEntry);
      setEntries(prev => [newEntry, ...prev]);
    }

    setShowManualModal(false);
    setEditingEntry(null);
  };

  // Abrir modal para crear manual
  const openCreateModal = () => {
    setEditingEntry(null);
    setFormDate(todayStr);
    setFormStartTime('08:00');
    setFormEndTime('16:00');
    setFormRate(String(settings.globalHourlyRate));
    setFormNote('');
    setFormStatus('open');
    setFormError('');
    setShowManualModal(true);
  };

  // Abrir modal para editar
  const openEditModal = (entry: TimeEntry) => {
    if (entry.status === 'closed') {
      alert('Un horario cerrado no puede ser modificado (solo eliminarse).');
      return;
    }
    setEditingEntry(entry);
    setFormDate(entry.date);
    setFormStartTime(entry.startTime);
    setFormEndTime(entry.endTime);
    setFormRate(String(entry.hourlyRate));
    setFormNote(entry.note || '');
    setFormStatus(entry.status);
    setFormError('');
    setShowManualModal(true);
  };

  // Eliminar horario (abierto o cerrado)
  const handleDeleteEntry = async (entry: TimeEntry) => {
    const estadoTexto = entry.status === 'closed' ? 'CERRADO' : 'abierto';
    if (confirm(`¿Eliminar el horario ${estadoTexto} del ${formatDisplayDate(entry.date)} (${entry.startTime} - ${entry.endTime})?`)) {
      await activeRepo.deleteEntry(entry.id);
      setEntries(prev => prev.filter(e => e.id !== entry.id));
    }
  };

  // 3. Modificar Tarifa Global y Moneda
  const handleUpdateGlobalRate = async (applyToOpenEntries: boolean) => {
    const newRate = parseFloat(tempRate);
    if (isNaN(newRate) || newRate <= 0) {
      alert('Introduce un número válido mayor a 0');
      return;
    }

    const updatedSettings: AppSettings = { 
      ...settings, 
      globalHourlyRate: newRate,
      currencySymbol: tempCurrency
    };
    setSettings(updatedSettings);
    await activeRepo.saveSettings(updatedSettings);

    if (applyToOpenEntries) {
      await activeRepo.updateOpenEntriesRate(newRate);
      const reloaded = await activeRepo.getEntries();
      setEntries(reloaded);
    }

    setShowRateModal(false);
  };

  // 4. Rango de Fechas del Periodo Activo
  const currentPeriodInfo = useMemo(() => {
    const ref = periodFilter.referenceDate;
    if (periodFilter.type === 'day') {
      return {
        startDate: ref,
        endDate: ref,
        label: formatDisplayDate(ref),
        allDays: [ref]
      };
    } else if (periodFilter.type === 'week') {
      const { start, end } = getWeekRange(ref);
      return {
        startDate: start,
        endDate: end,
        label: `Semana ${formatDisplayDate(start)} – ${formatDisplayDate(end)}`,
        allDays: getDaysInRange(start, end)
      };
    } else if (periodFilter.type === 'biweek') {
      const { start, end, label } = getBiweekRange(ref);
      return {
        startDate: start,
        endDate: end,
        label,
        allDays: getDaysInRange(start, end)
      };
    } else if (periodFilter.type === 'month') {
      const { start, end, label } = getMonthRange(ref);
      return {
        startDate: start,
        endDate: end,
        label,
        allDays: getDaysInRange(start, end)
      };
    } else {
      // Custom
      const start = periodFilter.startDate || ref;
      const end = periodFilter.endDate || ref;
      return {
        startDate: start,
        endDate: end,
        label: `Rango: ${start} a ${end}`,
        allDays: getDaysInRange(start, end)
      };
    }
  }, [periodFilter]);

  // Navegar entre periodos (< y >)
  const navigatePeriod = (delta: number) => {
    const [y, m, d] = periodFilter.referenceDate.split('-').map(Number);
    const date = new Date(y, m - 1, d);

    if (periodFilter.type === 'day') {
      date.setDate(date.getDate() + delta);
    } else if (periodFilter.type === 'week') {
      date.setDate(date.getDate() + delta * 7);
    } else if (periodFilter.type === 'biweek') {
      if (delta > 0) {
        if (d <= 15) {
          date.setDate(16);
        } else {
          date.setMonth(date.getMonth() + 1);
          date.setDate(1);
        }
      } else {
        if (d > 15) {
          date.setDate(1);
        } else {
          date.setMonth(date.getMonth() - 1);
          date.setDate(16);
        }
      }
    } else if (periodFilter.type === 'month') {
      date.setMonth(date.getMonth() + delta);
    }

    setPeriodFilter(prev => ({
      ...prev,
      referenceDate: formatDateISO(date),
      selectedDays: []
    }));
  };

  // Filtrado de horarios según periodo y selección de días específicos
  const filteredEntries = useMemo(() => {
    const { startDate, endDate } = currentPeriodInfo;
    const selected = periodFilter.selectedDays || [];

    return entries.filter(e => {
      // Rango base
      if (e.date < startDate || e.date > endDate) return false;
      // Si el usuario marcó días específicos dentro del periodo, filtrar por ellos
      if (selected.length > 0 && !selected.includes(e.date)) return false;
      return true;
    });
  }, [entries, currentPeriodInfo, periodFilter.selectedDays]);

  // Resumen financiero del periodo actual filtrado
  const stats = useMemo(() => {
    let totalMinutes = 0;
    let totalEarnings = 0;
    let openCount = 0;
    let openEarnings = 0;
    let closedCount = 0;
    let closedEarnings = 0;

    for (const entry of filteredEntries) {
      totalMinutes += entry.durationMinutes;
      totalEarnings += entry.earnings;
      if (entry.status === 'open') {
        openCount++;
        openEarnings += entry.earnings;
      } else {
        closedCount++;
        closedEarnings += entry.earnings;
      }
    }

    return {
      totalMinutes,
      totalHoursDecimal: minutesToDecimalHours(totalMinutes),
      totalEarnings: Number(totalEarnings.toFixed(2)),
      openCount,
      openEarnings: Number(openEarnings.toFixed(2)),
      closedCount,
      closedEarnings: Number(closedEarnings.toFixed(2)),
    };
  }, [filteredEntries]);

  // 5. Cierre masivo de horarios abiertos en el periodo actual
  const handleClosePeriodOpenEntries = async () => {
    const openIds = filteredEntries.filter(e => e.status === 'open').map(e => e.id);
    if (openIds.length === 0) {
      alert('No hay horarios abiertos en este periodo para cerrar.');
      return;
    }

    await activeRepo.closeEntries(openIds);
    const reloaded = await activeRepo.getEntries();
    setEntries(reloaded);
    setShowCloseConfirmModal(false);
  };

  // Cierre individual de un horario
  const handleCloseSingleEntry = async (entry: TimeEntry) => {
    if (confirm(`¿Cerrar el horario del ${formatDisplayDate(entry.date)}? Una vez cerrado no podrá modificarse (aunque sí podrá eliminarse si lo requieres).`)) {
      await activeRepo.closeEntries([entry.id]);
      const reloaded = await activeRepo.getEntries();
      setEntries(reloaded);
    }
  };

  // Alternar selección de un día específico
  const toggleSelectDay = (day: string) => {
    setPeriodFilter(prev => {
      const current = prev.selectedDays || [];
      if (current.includes(day)) {
        return { ...prev, selectedDays: current.filter(d => d !== day) };
      } else {
        return { ...prev, selectedDays: [...current, day] };
      }
    });
  };

  // Exportar respaldo JSON
  const handleExportBackup = async () => {
    const jsonStr = await activeRepo.exportBackup();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Respaldo_MiJornada_${todayStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Importar respaldo JSON
  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      const success = await activeRepo.importBackup(content);
      if (success) {
        alert('Respaldo restaurado con éxito.');
        const reloaded = await activeRepo.getEntries();
        setEntries(reloaded);
        const st = await activeRepo.getSettings();
        setSettings(st);
      } else {
        alert('Archivo de respaldo no válido.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] transition-colors duration-200">
      {/* Header Superior Compacto */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-color)] bg-[var(--bg-card)]/90 backdrop-blur-md px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-lg font-bold tracking-tight truncate">MiJornada</h1>
            {cloudUser ? (
              <button
                onClick={() => setShowSettingsModal(true)}
                className="inline-flex items-center gap-1.5 text-sm px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold border border-[var(--accent-border)] truncate max-w-[150px] sm:max-w-none"
                title={`Conectado en la nube como @${cloudUser.username}`}
              >
                <Cloud className="w-4 h-4 shrink-0" />
                <span className="truncate">@{cloudUser.username}</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  setAuthError('');
                  setShowAuthModal(true);
                }}
                className="inline-flex items-center gap-1.5 text-sm px-3 py-1 rounded-full bg-[var(--bg-main)] hover:border-[var(--accent)] border border-[var(--border-color)] text-[var(--text-main)] font-medium transition-colors"
                title="No has iniciado sesión (guardado solo local). Toca para iniciar sesión o registrarte."
              >
                <User className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                <span>Iniciar sesión</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Botón Tarifa Global */}
            <button
              onClick={() => {
                setTempRate(String(settings.globalHourlyRate));
                setTempCurrency(settings.currencySymbol || '$');
                setShowRateModal(true);
              }}
              className="flex items-center gap-1 text-xs sm:text-sm px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] hover:border-[var(--accent)] transition-colors font-medium tabular-nums"
              title="Configurar tarifa global por hora"
            >
              <span className="font-bold text-[var(--accent-text)]">{settings.currencySymbol}</span>
              <span>{settings.globalHourlyRate.toFixed(2)}/h</span>
            </button>

            {/* Selector de Tema */}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 transition-colors"
              title="Cambiar tema claro/oscuro"
            >
              {settings.theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
            </button>

            {/* Botón de Configuraciones (Engranaje) */}
            <button
              onClick={() => setShowSettingsModal(true)}
              className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 transition-colors text-[var(--text-main)]"
              title="Configuraciones (Cuenta, Moneda, Color, Accesibilidad, Respaldos)"
            >
              <Settings className="w-4 h-4" />
            </button>

            <input 
              ref={fileInputRef} 
              type="file" 
              accept=".json" 
              className="hidden" 
              onChange={handleImportBackup} 
            />
          </div>
        </div>
      </header>

      {/* Banner discreto de estado Offline / Sincronización pendiente */}
      {cloudUser && (!isOnline || pendingSyncCount > 0) && (
        <div className="bg-amber-500/10 border-b border-amber-500/25 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                {!isOnline
                  ? `Sin conexión · Tus cambios se guardan en el dispositivo${
                      pendingSyncCount > 0 ? ` (${pendingSyncCount} pendiente${pendingSyncCount > 1 ? 's' : ''})` : ''
                    }`
                  : `${pendingSyncCount} cambio(s) pendiente(s) por subir a la nube`}
              </span>
            </div>
            {isOnline && pendingSyncCount > 0 && (
              <button
                onClick={handleManualSync}
                disabled={syncingNow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium transition-colors shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>{syncingNow ? 'Subiendo...' : 'Sincronizar'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {/* SECCIÓN 1: Fichaje Rápido (Iniciar / Finalizar) & Agregar Manual */}
        <section className="bg-[var(--bg-card)] rounded-2xl p-5 border border-[var(--border-color)] shadow-xs">
          {!activeShift ? (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-[var(--text-muted)]">Turno actual</h2>
                <p className="text-base font-semibold">Listo para iniciar jornada</p>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={handleStartShift}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-5 py-2.5 rounded-xl font-medium text-sm transition-colors shadow-sm"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Iniciar Horario</span>
                </button>

                <button
                  onClick={openCreateModal}
                  className="flex items-center justify-center gap-1.5 border border-[var(--border-color)] hover:bg-[var(--bg-main)] px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span className="hidden sm:inline">Agregar manual</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-[var(--accent)]/5 dark:bg-[var(--accent-soft)] -m-2 p-4 rounded-xl border border-emerald-500/20">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3.5 w-3.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-[var(--accent)]"></span>
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">Turno en progreso</h2>
                    <span className="text-xs text-[var(--text-muted)]">
                      (Entrada: {formatTimeHM(new Date(activeShift.startTime))})
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Tiempo aprox: <strong className="text-[var(--text-main)] tabular-nums">{formatDurationReadable(elapsedMinutes)}</strong>
                    {' '}· Tarifa: {settings.currencySymbol}{activeShift.hourlyRate.toFixed(2)}/h
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={handleEndShift}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 text-white px-5 py-2.5 rounded-xl font-medium text-sm transition-colors shadow-sm"
                >
                  <Square className="w-4 h-4 fill-white" />
                  <span>Finalizar Horario</span>
                </button>

                <button
                  onClick={handleCancelShift}
                  className="p-2.5 text-xs text-rose-500 hover:bg-rose-500/10 rounded-xl transition-colors"
                  title="Descartar este turno"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* SECCIÓN 2: Selector de Periodo y Días */}
        <section className="space-y-3">
          {/* Tabs de tipo de periodo */}
          <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1">
            <div className="flex items-center bg-[var(--bg-card)] p-1 rounded-xl border border-[var(--border-color)]">
              {(['day', 'week', 'biweek', 'month'] as PeriodType[]).map((type) => {
                const labels: Record<PeriodType, string> = {
                  day: 'Día',
                  week: 'Semana',
                  biweek: 'Quincena',
                  month: 'Mes',
                  custom: 'Libre'
                };
                const isActive = periodFilter.type === type;
                return (
                  <button
                    key={type}
                    onClick={() => setPeriodFilter(prev => ({ ...prev, type, selectedDays: [] }))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                      isActive 
                        ? 'bg-[var(--accent)] text-white shadow-xs' 
                        : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    {labels[type]}
                  </button>
                );
              })}
            </div>

            {/* Navegación < > y Reset a Hoy */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => navigatePeriod(-1)}
                className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--border-color)]/40 transition-colors"
                title="Periodo anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setPeriodFilter(prev => ({ ...prev, referenceDate: todayStr, selectedDays: [] }))}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] text-xs font-medium hover:bg-[var(--border-color)]/40 transition-colors"
              >
                Hoy
              </button>
              <button
                onClick={() => navigatePeriod(1)}
                className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--border-color)]/40 transition-colors"
                title="Periodo siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Etiqueta del periodo seleccionado con botón de Calendario para cambiar fecha */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button 
                onClick={() => datePickerRef.current?.showPicker?.() || datePickerRef.current?.focus()}
                className="flex items-center gap-1.5 hover:text-emerald-600 dark:hover:text-emerald-400 p-1 -m-1 rounded-lg transition-colors group"
                title="Desplegar calendario para elegir fecha"
              >
                <Calendar className="w-4 h-4 text-[var(--accent-text)] group-hover:scale-110 transition-transform" />
                <span className="text-sm font-semibold tracking-tight">{currentPeriodInfo.label}</span>
              </button>
              {/* Input de fecha oculto pero accesible para activar el selector nativo */}
              <input
                ref={datePickerRef}
                type="date"
                value={periodFilter.referenceDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setPeriodFilter(prev => ({
                      ...prev,
                      referenceDate: e.target.value,
                      selectedDays: []
                    }));
                  }
                }}
                className="sr-only"
              />
            </div>

            {/* Días marcados (si hay filtro activo de días específicos) */}
            {periodFilter.selectedDays && periodFilter.selectedDays.length > 0 && (
              <button
                onClick={() => setPeriodFilter(prev => ({ ...prev, selectedDays: [] }))}
                className="text-xs text-rose-500 hover:underline"
              >
                Limpiar filtro de días ({periodFilter.selectedDays.length} activos)
              </button>
            )}
          </div>

          {/* Carrusel de días del periodo para selección táctil */}
          {currentPeriodInfo.allDays.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 pt-0.5 scrollbar-thin">
              {currentPeriodInfo.allDays.map(dayStr => {
                const isSelected = periodFilter.selectedDays?.includes(dayStr);
                const isToday = dayStr === todayStr;
                const [y, m, d] = dayStr.split('-').map(Number);
                const dayDate = new Date(y, m - 1, d);
                const dayName = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'][dayDate.getDay()];
                
                // Saber si este día tiene horarios registrados
                const dayEntries = entries.filter(e => e.date === dayStr);
                const hasOpen = dayEntries.some(e => e.status === 'open');
                const hasClosed = dayEntries.some(e => e.status === 'closed');

                return (
                  <button
                    key={dayStr}
                    onClick={() => toggleSelectDay(dayStr)}
                    className={`flex flex-col items-center justify-center min-w-[44px] py-1.5 px-2 rounded-xl text-xs transition-all border ${
                      isSelected
                        ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                        : isToday
                        ? 'bg-[var(--bg-card)] border-emerald-500 font-bold'
                        : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-muted)] hover:border-[var(--text-muted)]'
                    }`}
                  >
                    <span className="text-[10px] uppercase font-semibold">{dayName}</span>
                    <span className="text-sm font-medium tabular-nums">{d}</span>
                    <div className="flex gap-0.5 mt-0.5 h-1">
                      {hasClosed && <span className="w-1 h-1 rounded-full bg-slate-400"></span>}
                      {hasOpen && <span className="w-1 h-1 rounded-full bg-[var(--accent)]"></span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* SECCIÓN 3: Tarjetas de Resumen Financiero */}
        <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-[var(--bg-card)] p-4 rounded-2xl border border-[var(--border-color)]">
            <span className="text-xs font-medium text-[var(--text-muted)]">Ganancia Total</span>
            <div className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--accent-text)] mt-1 tabular-nums">
              {settings.currencySymbol}{stats.totalEarnings.toFixed(2)}
            </div>
            <span className="text-[11px] text-[var(--text-muted)] mt-0.5 block">
              {filteredEntries.length} {filteredEntries.length === 1 ? 'horario' : 'horarios'}
            </span>
          </div>

          <div className="bg-[var(--bg-card)] p-4 rounded-2xl border border-[var(--border-color)]">
            <span className="text-xs font-medium text-[var(--text-muted)]">Horas Trabajadas</span>
            <div className="text-xl sm:text-2xl font-bold tracking-tight mt-1 tabular-nums">
              {formatDurationReadable(stats.totalMinutes)}
            </div>
            <span className="text-[11px] text-[var(--text-muted)] mt-0.5 block tabular-nums">
              {stats.totalHoursDecimal.toFixed(2)} h (decimal)
            </span>
          </div>

          <div className="col-span-2 sm:col-span-1 bg-[var(--bg-card)] p-4 rounded-2xl border border-[var(--border-color)] flex flex-col justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Estado de Horarios</span>
            <div className="flex items-center justify-between text-xs mt-2">
              <span className="flex items-center gap-1.5 text-[var(--accent-text)]">
                <span className="w-2 h-2 rounded-full bg-[var(--accent)]"></span>
                Abiertos: <strong>{stats.openCount}</strong> ({settings.currencySymbol}{stats.openEarnings})
              </span>
            </div>
            <div className="flex items-center justify-between text-xs mt-1">
              <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <Lock className="w-3 h-3" />
                Cerrados: <strong>{stats.closedCount}</strong> ({settings.currencySymbol}{stats.closedEarnings})
              </span>
            </div>
          </div>
        </section>

        {/* SECCIÓN 4: Acciones de Lote (Exportar Excel & Cerrar Periodo) */}
        <section className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="text-sm font-semibold">
            Historial de Horarios ({filteredEntries.length})
          </div>

          <div className="flex items-center gap-2">
            {stats.openCount > 0 && (
              <button
                onClick={() => setShowCloseConfirmModal(true)}
                className="flex items-center gap-1.5 text-xs bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 px-3 py-1.5 rounded-lg font-medium transition-colors"
                title="Cerrar todos los horarios abiertos de este periodo"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Cerrar {stats.openCount} abiertos</span>
              </button>
            )}

            <button
              onClick={() => exportEntriesToExcel(filteredEntries, currentPeriodInfo.label, settings.currencySymbol)}
              className="flex items-center gap-1.5 text-xs bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-3 py-1.5 rounded-lg font-medium transition-colors shadow-xs"
              title="Descargar reporte en formato Excel .xlsx"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Exportar Excel</span>
            </button>
          </div>
        </section>

        {/* SECCIÓN 5: Lista de Horarios */}
        <section className="space-y-2.5">
          {filteredEntries.length === 0 ? (
            <div className="text-center py-12 border border-dashed border-[var(--border-color)] rounded-2xl">
              <p className="text-sm text-[var(--text-muted)]">No hay horarios registrados en este periodo.</p>
              <button
                onClick={openCreateModal}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)] hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Registrar horario manualmente
              </button>
            </div>
          ) : (
            filteredEntries.map(entry => {
              const isClosed = entry.status === 'closed';

              return (
                <div
                  key={entry.id}
                  className={`bg-[var(--bg-card)] rounded-xl p-3.5 border transition-all ${
                    isClosed 
                      ? 'border-[var(--border-color)]/60 opacity-90' 
                      : 'border-[var(--accent-border)] shadow-xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          {formatDisplayDate(entry.date)}
                        </span>
                        {isClosed ? (
                          <span className="flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-500/10 text-slate-500 dark:text-slate-400">
                            <Lock className="w-2.5 h-2.5" /> Cerrado
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            Abierto
                          </span>
                        )}
                        {entry.customRate && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                            Tarifa esp.
                          </span>
                        )}
                      </div>

                      <div className="flex items-baseline gap-2">
                        <span className="text-base font-semibold tabular-nums">
                          {entry.startTime} – {entry.endTime}
                        </span>
                        {entry.crossesMidnight && (
                          <span className="text-[11px] text-amber-500 font-medium">(+1 día)</span>
                        )}
                        <span className="text-xs text-[var(--text-muted)] font-medium">
                          ({formatDurationReadable(entry.durationMinutes)})
                        </span>
                      </div>

                      {entry.note && (
                        <p className="text-xs text-[var(--text-muted)] italic">
                          "{entry.note}"
                        </p>
                      )}
                    </div>

                    {/* Ganancia y Acciones */}
                    <div className="text-right flex flex-col items-end gap-1.5">
                      <div className="text-base font-bold text-[var(--accent-text)] tabular-nums">
                        {settings.currencySymbol}{entry.earnings.toFixed(2)}
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                        {settings.currencySymbol}{entry.hourlyRate.toFixed(2)}/h
                      </span>

                      {/* Botones de acción */}
                      <div className="flex items-center gap-1 mt-1">
                        {!isClosed && (
                          <>
                            <button
                              onClick={() => handleCloseSingleEntry(entry)}
                              className="p-1 rounded-md text-[var(--text-muted)] hover:text-amber-600 hover:bg-amber-500/10 transition-colors"
                              title="Cerrar horario"
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEditModal(entry)}
                              className="p-1 rounded-md text-[var(--text-muted)] hover:text-emerald-600 hover:bg-[var(--accent-soft)] transition-colors"
                              title="Editar horario"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {/* El borrado se permite tanto para abiertos como para cerrados */}
                        <button
                          onClick={() => handleDeleteEntry(entry)}
                          className="p-1 rounded-md text-[var(--text-muted)] hover:text-rose-600 hover:bg-rose-500/10 transition-colors"
                          title={isClosed ? "Eliminar horario cerrado" : "Eliminar horario"}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </section>
      </main>

      {/* MODAL 1: Formulario Agregar / Editar Horario Manual */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-md w-full p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <h3 className="font-semibold text-base">
                {editingEntry ? 'Editar Horario' : 'Agregar Horario Manual'}
              </h3>
              <button 
                onClick={() => setShowManualModal(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:bg-[var(--border-color)]/40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualEntry} className="space-y-4 pt-4">
              {formError && (
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Fecha</label>
                <input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm font-medium"
                />
              </div>

              {/* Selección de horas con desplegables en saltos de 30 min y opción de ajuste exacto */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Hora Entrada</label>
                  <select
                    value={TIME_OPTIONS.includes(formStartTime) ? formStartTime : ''}
                    onChange={(e) => {
                      if (e.target.value) setFormStartTime(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm font-medium mb-1.5"
                  >
                    {!TIME_OPTIONS.includes(formStartTime) && (
                      <option value="">{formStartTime} (Personalizada)</option>
                    )}
                    {TIME_OPTIONS.map(time => (
                      <option key={`start-${time}`} value={time}>
                        {time}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={formStartTime}
                    onChange={(e) => setFormStartTime(e.target.value)}
                    required
                    className="w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)]"
                    title="Ajustar hora exacta"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Hora Salida</label>
                  <select
                    value={TIME_OPTIONS.includes(formEndTime) ? formEndTime : ''}
                    onChange={(e) => {
                      if (e.target.value) setFormEndTime(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm font-medium mb-1.5"
                  >
                    {!TIME_OPTIONS.includes(formEndTime) && (
                      <option value="">{formEndTime} (Personalizada)</option>
                    )}
                    {TIME_OPTIONS.map(time => (
                      <option key={`end-${time}`} value={time}>
                        {time}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={formEndTime}
                    onChange={(e) => setFormEndTime(e.target.value)}
                    required
                    className="w-full px-2.5 py-1 text-xs rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)]"
                    title="Ajustar hora exacta"
                  />
                </div>
              </div>

              {/* Vista previa de duración */}
              <div className="text-xs text-[var(--text-muted)] bg-[var(--bg-main)] p-2.5 rounded-xl flex items-center justify-between">
                <span>Duración estimada:</span>
                <span className="font-semibold text-[var(--text-main)] tabular-nums">
                  {formatDurationReadable(calculateDuration(formStartTime, formEndTime).durationMinutes)}
                  {calculateDuration(formStartTime, formEndTime).crossesMidnight && ' (+1 día nocturno)'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                    Tarifa por Hora ({settings.currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    value={formRate}
                    onChange={(e) => setFormRate(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm font-medium tabular-nums"
                  />
                </div>

                {!editingEntry && (
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Estado inicial</label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as 'open' | 'closed')}
                      className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm font-medium"
                    >
                      <option value="open">Abierto (Editable)</option>
                      <option value="closed">Cerrado (Inmutable)</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                  Nota / Proyecto (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Soporte cliente, Desarrollo módulo..."
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="flex-1 px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-medium hover:bg-[var(--border-color)]/30"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium transition-colors"
                >
                  {editingEntry ? 'Guardar Cambios' : 'Agregar Horario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Configurar Tarifa Global y Moneda */}
      {showRateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-sm w-full p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <h3 className="font-semibold text-base mb-1">Moneda y Tarifa Global</h3>
            <p className="text-xs text-[var(--text-muted)] mb-4">
              Configura el símbolo de moneda (Colones o Dólares) y el valor por defecto por hora.
            </p>

            {/* Selector de Moneda: Colones (₡) o Dólares ($) */}
            <div className="mb-4">
              <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
                Símbolo de Moneda
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTempCurrency('₡')}
                  className={`py-2 px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    tempCurrency === '₡'
                      ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                      : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30'
                  }`}
                >
                  <span className="text-base font-bold">₡</span>
                  <span>Colones (CRC)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTempCurrency('$')}
                  className={`py-2 px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5 transition-all ${
                    tempCurrency === '$'
                      ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                      : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30'
                  }`}
                >
                  <span className="text-base font-bold">$</span>
                  <span>Dólares (USD)</span>
                </button>
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                Valor por hora ({tempCurrency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.1"
                value={tempRate}
                onChange={(e) => setTempRate(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-lg font-bold tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <button
                onClick={() => handleUpdateGlobalRate(false)}
                className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 text-xs font-medium transition-colors text-left flex items-center justify-between"
              >
                <span>Solo aplicar a horarios futuros</span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
              </button>

              <button
                onClick={() => handleUpdateGlobalRate(true)}
                className="w-full py-2.5 px-4 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition-colors text-left flex items-center justify-between shadow-xs"
              >
                <div>
                  <span className="block font-semibold">Aplicar a futuros Y actualizar abiertos</span>
                  <span className="text-[10px] text-emerald-100">Recalcula todos los horarios abiertos actuales</span>
                </div>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <button
              onClick={() => setShowRateModal(false)}
              className="mt-3 w-full py-2 text-xs text-[var(--text-muted)] hover:underline"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* MODAL 3: Confirmación de Cierre Masivo */}
      {showCloseConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-sm w-full p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="w-10 h-10 rounded-full bg-amber-500/10 text-amber-600 flex items-center justify-center mb-3">
              <Lock className="w-5 h-5" />
            </div>

            <h3 className="font-semibold text-base mb-1">Cerrar Horarios del Periodo</h3>
            <p className="text-xs text-[var(--text-muted)] mb-4">
              Se cerrarán <strong>{stats.openCount}</strong> horarios abiertos en <em>{currentPeriodInfo.label}</em>. 
              Una vez cerrados, no podrán editarse (aunque sí eliminarse si lo necesitas).
            </p>

            <div className="flex gap-2">
              <button
                onClick={() => setShowCloseConfirmModal(false)}
                className="flex-1 px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium hover:bg-[var(--border-color)]/30"
              >
                Cancelar
              </button>
              <button
                onClick={handleClosePeriodOpenEntries}
                className="flex-1 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium transition-colors shadow-xs"
              >
                Confirmar Cierre
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Autenticación Nube (Supabase) */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-sm w-full p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-blue-500" />
                <h3 className="font-semibold text-base">
                  {authMode === 'login' ? 'Iniciar Sesión (Nube)' : 'Crear Cuenta (Nube)'}
                </h3>
              </div>
              <button
                onClick={() => setShowAuthModal(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:bg-[var(--border-color)]/40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isSupabaseConfigured ? (
              <div className="pt-4 space-y-3">
                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Falta configurar las variables <code>VITE_SUPABASE_URL</code> y{' '}
                    <code>VITE_SUPABASE_ANON_KEY</code> en tu entorno local o en Vercel. Mientras tanto puedes seguir usando el modo local.
                  </span>
                </div>
                <button
                  onClick={() => setShowAuthModal(false)}
                  className="w-full py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium"
                >
                  Entendido
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuthSubmit} className="space-y-3.5 pt-4">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setAuthError('');
                    }}
                    className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      authMode === 'login'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Iniciar Sesión
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setAuthError('');
                    }}
                    className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      authMode === 'register'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    Registrarse
                  </button>
                </div>

                {authError && (
                  <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </div>
                )}

                {authMode === 'login' ? (
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      Usuario o Correo
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-2.5" />
                      <input
                        type="text"
                        required
                        placeholder="Ej. rafael o correo@ejemplo.com"
                        value={authIdentifier}
                        onChange={(e) => setAuthIdentifier(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm"
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Nombre de Usuario
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        placeholder="Ej. rafael"
                        value={authUsername}
                        onChange={(e) => setAuthUsername(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Correo (opcional)
                      </label>
                      <input
                        type="email"
                        placeholder="Si lo dejas vacío entras con tu usuario"
                        value={authEmail}
                        onChange={(e) => setAuthEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                    Contraseña
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="Mínimo 6 caracteres"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors shadow-xs"
                >
                  {authSubmitting
                    ? 'Conectando...'
                    : authMode === 'login'
                    ? 'Entrar a la Nube'
                    : 'Crear Cuenta y Conectar'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL 5: Sincronización de Datos Locales al Iniciar Sesión */}
      {pendingMigration && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-md w-full p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="w-10 h-10 rounded-full bg-blue-500/10 text-blue-600 flex items-center justify-center mb-3">
              <Cloud className="w-5 h-5" />
            </div>

            <h3 className="font-semibold text-base mb-1">Sincronizar Horarios Locales</h3>
            <p className="text-xs text-[var(--text-muted)] mb-3">
              Conectado como <strong>@{pendingMigration.user.username}</strong>. Tienes{' '}
              <strong>{pendingMigration.nonConflicting.length + pendingMigration.conflicting.length}</strong>{' '}
              horario(s) guardado(s) localmente en este dispositivo.
            </p>

            {pendingMigration.conflicting.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 text-xs mb-3">
                Se detectaron <strong>{pendingMigration.conflicting.length}</strong> horario(s) locales que chocan
                en fecha y hora con registros que ya tienes en la nube. Si eliges subirlos, solo se subirán los{' '}
                <strong>{pendingMigration.nonConflicting.length}</strong> sin choque.
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                disabled={migrating}
                onClick={() => handleConfirmMigration(true)}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium transition-colors text-left flex items-center justify-between shadow-xs"
              >
                <div>
                  <span className="block font-semibold">
                    Subir horarios locales a la nube ({pendingMigration.nonConflicting.length} sin choque)
                  </span>
                  <span className="text-[10px] text-blue-100">
                    Se combinarán con tu cuenta y se activará el guardado automático
                  </span>
                </div>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              </button>

              <button
                disabled={migrating}
                onClick={() => handleConfirmMigration(false)}
                className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 text-xs font-medium transition-colors text-left"
              >
                <span className="block font-semibold">Empezar solo con la nube</span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  Ignora los datos locales de este dispositivo y carga solo los de tu cuenta
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Configuraciones Generales */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[var(--bg-card)] rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 border border-[var(--border-color)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <Settings className="w-5 h-5 text-[var(--accent-text)]" />
                <h3 className="font-semibold text-base">Configuración</h3>
              </div>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--border-color)]/40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-5 pt-4">
              {/* 1. Cuenta en la Nube */}
              <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Cuenta y Sincronización
                  </span>
                  {cloudUser ? (
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold">
                      <Cloud className="w-3.5 h-3.5" /> En línea
                    </span>
                  ) : (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-slate-500/15 text-[var(--text-muted)] font-medium">
                      Sin sesión (Local)
                    </span>
                  )}
                </div>

                {cloudUser ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                        <User className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">@{cloudUser.username}</p>
                        <p className="text-xs text-[var(--text-muted)] truncate">{cloudUser.email}</p>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setShowSettingsModal(false);
                        handleLogout();
                      }}
                      className="w-full py-2.5 px-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Cerrar sesión</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs text-[var(--text-muted)]">
                      Inicia sesión o regístrate para respaldar tus horas en la nube y usarlas desde cualquier dispositivo.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => {
                          setShowSettingsModal(false);
                          setAuthMode('login');
                          setAuthError('');
                          setShowAuthModal(true);
                        }}
                        className="py-2.5 px-3 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                      >
                        <User className="w-4 h-4" />
                        <span>Iniciar sesión</span>
                      </button>
                      <button
                        onClick={() => {
                          setShowSettingsModal(false);
                          setAuthMode('register');
                          setAuthError('');
                          setShowAuthModal(true);
                        }}
                        className="py-2.5 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Cloud className="w-4 h-4 text-[var(--accent-text)]" />
                        <span>Registrarse</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Moneda */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  Moneda
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleChangeCurrencyOnly('₡')}
                    className={`py-2.5 px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5 transition-all ${
                      settings.currencySymbol === '₡'
                        ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                        : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30'
                    }`}
                  >
                    <span className="text-base font-bold">₡</span>
                    <span>Colones</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeCurrencyOnly('$')}
                    className={`py-2.5 px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5 transition-all ${
                      settings.currencySymbol === '$'
                        ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                        : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30'
                    }`}
                  >
                    <span className="text-base font-bold">$</span>
                    <span>Dólares</span>
                  </button>
                </div>
              </div>

              {/* 3. Color representativo */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  <Palette className="w-3.5 h-3.5" />
                  <span>Color de la aplicación</span>
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {ACCENT_OPTIONS.map((opt) => {
                    const selected = accentColor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAccentColor(opt.id)}
                        className={`flex flex-col items-center gap-1.5 py-2 px-1 rounded-xl border text-xs font-medium transition-all ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                            : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30 text-[var(--text-muted)]'
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full border border-black/10 shadow-xs"
                          style={{ backgroundColor: opt.swatch }}
                        />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Accesibilidad (Tamaño de texto e íconos) */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  <Type className="w-3.5 h-3.5" />
                  <span>Accesibilidad · Tamaño de texto e íconos</span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {SCALE_OPTIONS.map((opt) => {
                    const selected = uiScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setUiScale(opt.id)}
                        className={`py-2 px-2 rounded-xl border text-center transition-all ${
                          selected
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                            : 'border-[var(--border-color)] hover:bg-[var(--border-color)]/30'
                        }`}
                      >
                        <span className="block text-xs font-semibold">{opt.label}</span>
                        <span className={`block text-[10px] ${selected ? 'text-white/80' : 'text-[var(--text-muted)]'}`}>
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5. Respaldo JSON */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  Respaldo de datos (JSON)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="py-2.5 px-3 rounded-xl border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Exportar JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-2.5 px-3 rounded-xl border border-[var(--border-color)] hover:bg-[var(--border-color)]/30 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Importar JSON</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
