-- ============================================================================
-- MiJornada - Esquema de Base de Datos para Supabase (PostgreSQL + RLS)
-- Todas las tablas, índices, funciones y triggers usan el prefijo "mj_"
-- para aislarse de otros proyectos en la misma base de datos.
-- ============================================================================

-- 1. Tabla de perfiles (permite iniciar sesión con nombre de usuario o correo)
CREATE TABLE IF NOT EXISTS public.mj_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text UNIQUE NOT NULL,
  email text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mj_profiles_username_len CHECK (char_length(username) >= 3)
);

-- Índice insensible a mayúsculas para búsquedas rápidas de usuario/correo
CREATE UNIQUE INDEX IF NOT EXISTS idx_mj_profiles_username_lower
  ON public.mj_profiles (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_mj_profiles_email_lower
  ON public.mj_profiles (lower(email));

-- 2. Tabla de configuración por usuario
CREATE TABLE IF NOT EXISTS public.mj_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  global_hourly_rate numeric(12, 2) NOT NULL DEFAULT 10.00,
  currency_symbol text NOT NULL DEFAULT '$',
  theme text NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  payment_mode text NOT NULL DEFAULT 'hourly' CHECK (payment_mode IN ('hourly', 'contract')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Tabla de turno activo en curso (máximo 1 por usuario)
CREATE TABLE IF NOT EXISTS public.mj_active_shifts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  start_time timestamptz NOT NULL,
  hourly_rate numeric(12, 2) NOT NULL,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Tabla principal de horarios trabajados
CREATE TABLE IF NOT EXISTS public.mj_time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date date NOT NULL,
  start_time text NOT NULL,
  end_time text NOT NULL,
  crosses_midnight boolean NOT NULL DEFAULT false,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  hourly_rate numeric(12, 2) NOT NULL CHECK (hourly_rate > 0),
  custom_rate boolean NOT NULL DEFAULT false,
  earnings numeric(12, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mj_time_entries_user_date
  ON public.mj_time_entries (user_id, date DESC, start_time DESC);

-- ============================================================================
-- SEGURIDAD: Row Level Security (RLS)
-- Cada usuario autenticado solo puede ver y modificar sus propios registros.
-- ============================================================================

ALTER TABLE public.mj_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mj_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mj_active_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mj_time_entries ENABLE ROW LEVEL SECURITY;

-- Políticas para mj_profiles
CREATE POLICY "mj_profiles_select_own" ON public.mj_profiles
  FOR SELECT USING (auth.uid() = id);
CREATE POLICY "mj_profiles_insert_own" ON public.mj_profiles
  FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY "mj_profiles_update_own" ON public.mj_profiles
  FOR UPDATE USING (auth.uid() = id);

-- Políticas para mj_settings
CREATE POLICY "mj_settings_all_own" ON public.mj_settings
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Políticas para mj_active_shifts
CREATE POLICY "mj_active_shifts_all_own" ON public.mj_active_shifts
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Políticas para mj_time_entries
CREATE POLICY "mj_time_entries_all_own" ON public.mj_time_entries
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- FUNCIONES Y TRIGGERS
-- ============================================================================

-- Trigger automático: al crearse un usuario en auth.users, crea su perfil y settings
CREATE OR REPLACE FUNCTION public.mj_handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_username text;
BEGIN
  v_username := COALESCE(
    NULLIF(trim(new.raw_user_meta_data->>'username'), ''),
    split_part(new.email, '@', 1)
  );

  INSERT INTO public.mj_profiles (id, username, email)
  VALUES (new.id, lower(v_username), lower(new.email))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.mj_settings (user_id)
  VALUES (new.id)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_mj_auth_user_created ON auth.users;
CREATE TRIGGER on_mj_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.mj_handle_new_user();

-- RPC segura para resolver el correo a partir de un nombre de usuario o correo al iniciar sesión
CREATE OR REPLACE FUNCTION public.mj_resolve_login_email(p_identifier text)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT email
  FROM public.mj_profiles
  WHERE lower(username) = lower(trim(p_identifier))
     OR lower(email) = lower(trim(p_identifier))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.mj_resolve_login_email(text) TO anon, authenticated;
