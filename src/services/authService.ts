import { supabase } from '../lib/supabase';

export interface AuthUserSummary {
  id: string;
  username: string;
  email: string;
}

export async function signUpWithUsername(
  usernameInput: string,
  emailInput: string,
  password: string
): Promise<AuthUserSummary> {
  if (!supabase) throw new Error('Supabase no está configurado.');

  const username = usernameInput.trim().toLowerCase().replace(/\s+/g, '');
  if (username.length < 3) {
    throw new Error('El usuario debe tener al menos 3 caracteres.');
  }
  if (!/^[a-z0-9._-]+$/.test(username)) {
    throw new Error('El usuario solo puede contener letras, números, puntos o guiones.');
  }

  // Verificar si el usuario ya existe en mj_profiles
  const { data: existingEmail } = await supabase.rpc('mj_resolve_login_email', {
    p_identifier: username,
  });
  if (existingEmail) {
    throw new Error('Ese nombre de usuario ya está en uso.');
  }

  // Si el usuario no ingresó correo, se genera uno interno válido para Supabase Auth
  const cleanEmail = emailInput.trim().toLowerCase() || `${username}@mijornada.app`;

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: { username },
    },
  });

  if (error) throw error;
  if (!data.user) throw new Error('No se pudo crear la cuenta.');

  if (!data.session) {
    throw new Error(
      'Cuenta creada, pero Supabase requiere confirmación de correo. Desactiva "Confirm email" en Authentication -> Providers -> Email en tu panel de Supabase.'
    );
  }

  return {
    id: data.user.id,
    username,
    email: cleanEmail,
  };
}

export async function signInWithIdentifier(
  identifierInput: string,
  password: string
): Promise<AuthUserSummary> {
  if (!supabase) throw new Error('Supabase no está configurado.');

  const identifier = identifierInput.trim().toLowerCase();
  if (!identifier) {
    throw new Error('Ingresa tu usuario o correo.');
  }

  // Resolver correo a partir de username o email
  const { data: resolvedEmail } = await supabase.rpc('mj_resolve_login_email', {
    p_identifier: identifier,
  });

  const emailToUse = (resolvedEmail as string | null) || (identifier.includes('@') ? identifier : null);
  if (!emailToUse) {
    throw new Error('Usuario no encontrado.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: emailToUse,
    password,
  });

  if (error) {
    if (error.message.includes('Invalid login credentials')) {
      throw new Error('Usuario/correo o contraseña incorrectos.');
    }
    throw error;
  }

  if (!data.user) throw new Error('No se pudo iniciar sesión.');

  const profile = await fetchUserProfile(data.user.id);
  return (
    profile || {
      id: data.user.id,
      username: (data.user.user_metadata?.username as string) || identifier.split('@')[0],
      email: data.user.email || emailToUse,
    }
  );
}

export async function fetchUserProfile(userId: string): Promise<AuthUserSummary | null> {
  if (!supabase) return null;
  const { data } = await supabase
    .from('mj_profiles')
    .select('id, username, email')
    .eq('id', userId)
    .maybeSingle();

  return data ? { id: data.id, username: data.username, email: data.email } : null;
}

export async function signOutCloud(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}
