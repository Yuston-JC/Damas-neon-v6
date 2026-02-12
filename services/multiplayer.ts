
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.7';
import { Room, RoomStatus, UserProfile, ChatMessage } from '../types';

/**
 * CREDENCIAIS DO PROJETO NEON CHECKERS
 * Nota técnica: O erro "Invalid API key" geralmente ocorre quando a chave anonimizada 
 * não pertence ao Supabase ou está mal formatada. Chaves do Supabase sempre começam com 'eyJ'.
 * A chave 'sb_publishable_...' fornecida abaixo será testada.
 */
const SUPABASE_URL = 'https://valvwakqeiogbajbhdyh.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_2uuNd9JiNXumM7ykrd9X1w_WOSl2D4S';

// Inicialização segura do cliente Supabase
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// --- Auth & Profile ---
export const signOutUser = async () => {
  await supabase.auth.signOut();
  localStorage.removeItem('neon_user');
};

export const updatePlayerStats = async (userId: string, type: 'wins' | 'losses' | 'draws') => {
  try {
    const { data: profile } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (profile) {
      const newVal = (profile[type] || 0) + 1;
      await supabase.from('profiles').update({ [type]: newVal }).eq('id', userId);
    }
  } catch (e) {
    console.warn('Erro ao atualizar stats:', e);
  }
};

export const getCurrentUser = (): UserProfile | null => {
  const saved = localStorage.getItem('neon_user');
  if (!saved) return null;
  try {
    return JSON.parse(saved);
  } catch {
    return null;
  }
};

export const signInUser = async (email: string, password: string): Promise<UserProfile | null> => {
  try {
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({ email, password });
    
    if (authError) {
      // Tratamento específico para erro de API Key
      if (authError.message.toLowerCase().includes('api key') || authError.status === 401 || authError.status === 403) {
        throw new Error('CHAVE DE API INVÁLIDA: A chave configurada (sb_publishable_...) não é uma chave válida do Supabase. Certifique-se de usar a chave "anon" "public" que começa com "eyJ" do painel do Supabase (Settings > API).');
      }
      throw authError;
    }
    
    const { data: profile } = await supabase.from('profiles').select('*').eq('id', authData.user.id).single();
    if (profile) localStorage.setItem('neon_user', JSON.stringify(profile));
    return profile;
  } catch (err: any) {
    console.error('Erro no Login:', err.message);
    throw err;
  }
};

export const signUpUser = async (email: string, password: string, name: string, avatar: string): Promise<UserProfile | null> => {
  try {
    const { data: authData, error: authError } = await supabase.auth.signUp({ email, password });
    if (authError) throw authError;
    
    const profile = { id: authData.user!.id, name, avatar, rating: 1200, wins: 0, losses: 0, draws: 0 };
    await supabase.from('profiles').upsert(profile);
    localStorage.setItem('neon_user', JSON.stringify(profile));
    return profile;
  } catch (err: any) {
    console.error('Erro no Cadastro:', err.message);
    throw err;
  }
};

// --- Room Management ---
export const getRooms = async (): Promise<Room[]> => {
  try {
    const { data, error } = await supabase.from('rooms').select('*').order('id', { ascending: false });
    if (error) {
      console.error('Erro na busca de salas:', error.message);
      return [];
    }
    return data || [];
  } catch (e) {
    return [];
  }
};

export const saveRoom = async (room: Room): Promise<void> => {
  try {
    const { error } = await supabase.from('rooms').upsert(room);
    if (error) {
      console.error('Erro ao sincronizar sala:', error.message);
    }
  } catch (e) {
    console.error('Falha crítica de persistência:', e);
  }
};

export const createMockRoom = async (name: string, is_private: boolean, owner_id: string, config: any, user: UserProfile): Promise<Room> => {
  const roomId = Math.random().toString(36).substr(2, 9);
  
  const room: any = {
    id: roomId,
    name,
    is_private,
    owner_id,
    players: [{ ...user, color: 'WHITE', isReady: true, timeLeft: config.timer * 60 }],
    spectators: [],
    status: RoomStatus.WAITING,
    turn: 'WHITE',
    timer: config.timer,
    increment: config.increment,
    theme: config.theme,
    history: [],
    messages: [],
    active_piece_pos: null,
    winner_id: null
  };
  
  const { error } = await supabase.from('rooms').insert(room);
  
  if (error) {
    console.error('Erro ao criar sala no servidor:', error.message);
    throw error;
  }
  
  return room as Room;
};
