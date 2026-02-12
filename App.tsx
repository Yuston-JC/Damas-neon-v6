
import React, { useState, useEffect, useRef } from 'react';
import { Room, RoomStatus, UserProfile, Move, ChatMessage } from './types';
import { getRooms, createMockRoom, getCurrentUser, saveRoom, signOutUser, supabase, updatePlayerStats } from './services/multiplayer';
import { MatchScreen } from './components/MatchScreen';
import { TestArenaScreen } from './components/TestArenaScreen';
import { LoginScreen } from './components/LoginScreen';
import { Button } from './components/Button';
import { applyMove, createInitialBoard, checkWinner } from './services/gameLogic';

type View = 'LOGIN' | 'LOBBY' | 'GAME' | 'RANKING' | 'PROFILE' | 'CREATE_ROOM' | 'TEST_ARENA';

export default function App() {
  const [view, setView] = useState<View>('LOGIN');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [showExitModal, setShowExitModal] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'error'>('connecting');
  
  const activeRoomRef = useRef<Room | null>(null);
  activeRoomRef.current = activeRoom;

  const fetchRooms = async () => {
    setIsRefreshing(true);
    const data = await getRooms();
    setRooms(data);
    setIsRefreshing(false);
  };

  useEffect(() => {
    const initialize = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const localUser = getCurrentUser();
        if (localUser) {
          setUser(localUser);
          setView('LOBBY');
        } else {
          // Fallback caso não tenha no localstorage
          const { data: profile } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
          if (profile) {
            setUser(profile);
            setView('LOBBY');
          }
        }
      }
      setIsInitializing(false);
    };
    initialize();
    fetchRooms();

    const channel = supabase
      .channel('public:rooms')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          const newRoom = payload.new as Room;
          setRooms(prev => [newRoom, ...prev.filter(r => r.id !== newRoom.id)]);
        } else if (payload.eventType === 'UPDATE') {
          const updated = payload.new as Room;
          setRooms(prev => prev.map(r => r.id === updated.id ? updated : r));
          if (activeRoomRef.current?.id === updated.id) setActiveRoom(updated);
        } else if (payload.eventType === 'DELETE') {
          setRooms(prev => prev.filter(r => r.id !== payload.old.id));
          if (activeRoomRef.current?.id === payload.old.id) {
            setActiveRoom(null);
            setView('LOBBY');
          }
        }
      })
      .subscribe((status) => {
        setConnectionStatus(status === 'SUBSCRIBED' ? 'connected' : 'connecting');
      });

    return () => { supabase.removeChannel(channel); };
  }, []);

  const handleCreateRoom = async (name: string, is_private: boolean, config: any) => {
    if (!user) return;
    try {
      const newRoom = await createMockRoom(name, is_private, user.id, config, user);
      setActiveRoom(newRoom);
      setView('GAME');
    } catch (err: any) {
      console.error('Erro ao criar sala:', err);
      const errorMsg = err.message || 'Erro desconhecido';
      alert(`Ocorreu um problema ao criar a sala no servidor.\n\nMotivo: ${errorMsg}\n\nAção sugerida: Verifique se você adicionou as colunas 'messages', 'active_piece_pos' e 'winner_id' na tabela 'rooms' no Supabase.`);
    }
  };

  const joinRoom = async (room: Room) => {
    if (!user) return;
    const isMember = room.players.some(p => p.id === user.id) || room.spectators.some(p => p.id === user.id);
    if (!isMember) {
      const updatedRoom = { ...room };
      if (updatedRoom.players.length < 2) {
        updatedRoom.players.push({
          ...user,
          color: updatedRoom.players.length === 0 ? 'WHITE' : (updatedRoom.players[0].color === 'WHITE' ? 'RED' : 'WHITE'),
          isReady: true,
          timeLeft: room.timer * 60
        });
      } else {
        updatedRoom.spectators.push({ ...user, isReady: false, timeLeft: 0 });
      }
      await saveRoom(updatedRoom);
    }
    setActiveRoom(room);
    setView('GAME');
  };

  const handleMove = async (move: Move) => {
    if (!activeRoom || !user) return;
    let currentBoard = createInitialBoard();
    activeRoom.history.forEach(m => { currentBoard = applyMove(currentBoard, m).newBoard; });
    const { newBoard } = applyMove(currentBoard, move);
    const newTurn = activeRoom.turn === 'WHITE' ? 'RED' : 'WHITE';
    const winColor = checkWinner(newBoard, newTurn);
    
    const updated: Room = {
      ...activeRoom,
      history: [...activeRoom.history, move],
      turn: newTurn,
      active_piece_pos: null,
      status: winColor ? RoomStatus.FINISHED : RoomStatus.PLAYING,
      winner_id: winColor ? activeRoom.players.find(p => p.color === winColor)?.id : undefined
    };

    if (winColor) {
      const winner = activeRoom.players.find(p => p.color === winColor);
      const loser = activeRoom.players.find(p => p.color !== winColor);
      if (winner) updatePlayerStats(winner.id, 'wins');
      if (loser) updatePlayerStats(loser.id, 'losses');
    }

    setActiveRoom(updated);
    await saveRoom(updated);
  };

  const handleSendMessage = async (text: string) => {
    if (!activeRoom || !user) return;
    const msg: ChatMessage = { id: Date.now().toString(), senderId: user.id, senderName: user.name, text, timestamp: Date.now() };
    const updated = { ...activeRoom, messages: [...(activeRoom.messages || []), msg] };
    setActiveRoom(updated);
    await saveRoom(updated);
  };

  const handleLeaveRoom = async () => {
    if (!activeRoom || !user) return;
    if (activeRoom.status === RoomStatus.PLAYING && activeRoom.players.some(p => p.id === user.id)) {
      setShowExitModal(true);
    } else {
      const updated = { 
        ...activeRoom, 
        players: activeRoom.players.filter(p => p.id !== user.id),
        spectators: activeRoom.spectators.filter(p => p.id !== user.id)
      };
      await saveRoom(updated);
      setActiveRoom(null);
      setView('LOBBY');
    }
  };

  if (isInitializing) return <div className="h-screen flex items-center justify-center bg-black text-[#22ff52] font-header uppercase animate-pulse">Iniciando Arena...</div>;

  return (
    <div className="h-screen w-screen flex flex-col bg-black text-white max-w-md mx-auto relative shadow-2xl border-x border-zinc-900 overflow-hidden">
      <div className="flex-1 overflow-hidden">
        {view === 'LOGIN' && <LoginScreen onLogin={(u) => { setUser(u); setView('LOBBY'); }} />}
        {view === 'LOBBY' && user && (
          <div className="p-6 h-full flex flex-col">
            <header className="flex justify-between items-center mb-8">
              <div>
                <h1 className="text-3xl font-header font-bold neon-text tracking-tighter">NEON CHECKERS</h1>
                <div className="flex items-center gap-1.5 mt-[-2px]">
                  <span className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-[#22ff52] animate-pulse' : 'bg-red-500'}`}></span>
                  <span className="text-[10px] text-zinc-500 uppercase tracking-widest">{connectionStatus === 'connected' ? 'Arena Online' : 'Conectando...'}</span>
                </div>
              </div>
              <img src={user.avatar} className="w-10 h-10 rounded-full border-2 border-[#22ff52] cursor-pointer" onClick={() => setView('PROFILE')} />
            </header>
            <div className="grid grid-cols-2 gap-3 mb-6">
              <Button onClick={() => setView('CREATE_ROOM')} className="py-4">Criar Sala</Button>
              <Button variant="secondary" onClick={() => setView('TEST_ARENA')} className="py-4">Treinar Solo</Button>
            </div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-header uppercase text-zinc-500 tracking-widest text-xs">Batalhas Públicas</h3>
              <button onClick={fetchRooms} className={`text-zinc-500 text-xs ${isRefreshing ? 'animate-spin' : ''}`}>🔄</button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 pb-20">
              {rooms.length === 0 ? (
                <div className="h-32 flex flex-col items-center justify-center border-2 border-dashed border-zinc-900 rounded-xl text-zinc-700 uppercase text-[10px] tracking-widest">Nenhuma sala ativa</div>
              ) : (
                rooms.filter(r => !r.is_private).map(room => (
                  <div key={room.id} className="bg-zinc-900 p-4 rounded-xl border border-zinc-800 flex justify-between items-center hover:border-[#22ff52]/40 transition-all">
                    <div>
                      <h4 className="font-bold text-sm">{room.name}</h4>
                      <p className="text-[9px] text-zinc-500 uppercase">{room.status}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-header text-[#22ff52]">{room.players.length}/2</span>
                      <Button variant="secondary" onClick={() => joinRoom(room)} className="!py-1 !px-3 text-[10px]">
                        {room.players.length >= 2 ? 'Espiar' : 'Entrar'}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        {view === 'GAME' && activeRoom && user && (
          <MatchScreen room={activeRoom} currentUser={user} onMove={handleMove} onResign={() => setShowExitModal(true)} onOfferDraw={() => {}} onBack={handleLeaveRoom} onSendMessage={handleSendMessage} />
        )}
        {view === 'TEST_ARENA' && <TestArenaScreen onBack={() => setView('LOBBY')} />}
        {view === 'CREATE_ROOM' && <CreateRoomForm onCancel={() => setView('LOBBY')} onCreate={handleCreateRoom} />}
        {view === 'PROFILE' && user && (
          <div className="p-8 flex flex-col items-center">
            <h2 className="text-xl font-header mb-8 uppercase tracking-widest">Atleta Neon</h2>
            <img src={user.avatar} className="w-24 h-24 rounded-full border-4 border-[#22ff52] mb-4 shadow-[0_0_20px_#22ff5244]" />
            <div className="text-2xl font-bold mb-8 uppercase tracking-widest">{user.name}</div>
            <div className="grid grid-cols-3 gap-4 w-full mb-10">
              <div className="bg-zinc-900 p-4 rounded-xl text-center"><div className="text-[#22ff52] font-bold text-xl">{user.rating}</div><div className="text-[8px] text-zinc-500 uppercase">Elo</div></div>
              <div className="bg-zinc-900 p-4 rounded-xl text-center"><div className="text-blue-400 font-bold text-xl">{user.wins}</div><div className="text-[8px] text-zinc-500 uppercase">Wins</div></div>
              <div className="bg-zinc-900 p-4 rounded-xl text-center"><div className="text-red-400 font-bold text-xl">{user.losses}</div><div className="text-[8px] text-zinc-500 uppercase">Loses</div></div>
            </div>
            <Button variant="danger" className="w-full" onClick={async () => { await signOutUser(); setUser(null); setView('LOGIN'); }}>Sair do Perfil</Button>
            <Button variant="ghost" className="w-full mt-2" onClick={() => setView('LOBBY')}>Voltar</Button>
          </div>
        )}
      </div>
      {!['LOGIN', 'GAME', 'CREATE_ROOM'].includes(view) && (
        <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md h-16 bg-black/90 backdrop-blur border-t border-zinc-800 flex justify-around items-center z-50">
          <NavItem active={view === 'LOBBY'} onClick={() => setView('LOBBY')} icon="🏠" label="Início" />
          <NavItem active={view === 'RANKING'} onClick={() => setView('RANKING')} icon="📊" label="Elite" />
          <NavItem active={view === 'PROFILE'} onClick={() => setView('PROFILE')} icon="👤" label="Conta" />
        </nav>
      )}
      {showExitModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-6">
          <div className="bg-zinc-900 p-6 rounded-2xl border border-red-500/50 w-full max-w-xs text-center shadow-2xl">
            <h3 className="text-lg font-header mb-4 text-[#22ff52]">ABANDONAR ARENA?</h3>
            <p className="text-[10px] text-zinc-500 mb-6 uppercase tracking-widest">Sair agora contará como derrota e reduzirá seu rating.</p>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={() => { setShowExitModal(false); setView('LOBBY'); setActiveRoom(null); }}>Confirmar Saída</Button>
              <Button variant="secondary" onClick={() => setShowExitModal(false)}>Voltar ao Jogo</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const NavItem = ({ active, onClick, icon, label }: any) => (
  <button onClick={onClick} className={`flex flex-col items-center gap-1 px-4 transition-all ${active ? 'text-[#22ff52]' : 'text-zinc-600'}`}>
    <span className="text-xl">{icon}</span>
    <span className="text-[8px] uppercase tracking-widest font-bold">{label}</span>
  </button>
);

const CreateRoomForm = ({ onCancel, onCreate }: any) => {
  const [name, setName] = useState('Batalha Neon');
  const [is_private, setIsPrivate] = useState(false);
  const [timer, setTimer] = useState(10);
  const [increment, setIncrement] = useState(2);

  return (
    <div className="p-6 h-full flex flex-col animate-fade-in bg-black">
      <h2 className="text-xl font-header mb-8 uppercase tracking-widest text-center text-[#22ff52]">Nova Arena de Combate</h2>
      <div className="space-y-6 flex-1">
        <div className="bg-zinc-900 p-4 rounded-xl border border-zinc-800">
          <label className="text-[10px] text-zinc-500 uppercase mb-2 block font-bold">Título do Duelo</label>
          <input className="w-full bg-black border border-zinc-700 rounded-lg p-3 text-sm focus:border-[#22ff52] outline-none text-white font-header tracking-widest" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div className="bg-zinc-900 p-4 rounded-xl border border-zinc-800">
          <label className="text-[10px] text-zinc-500 uppercase mb-2 block font-bold">Cronômetro (Minutos)</label>
          <select className="w-full bg-black border border-zinc-700 rounded-lg p-3 text-sm text-white font-header" value={timer} onChange={e => setTimer(Number(e.target.value))}>
            {[1, 3, 5, 10, 15, 30].map(t => <option key={t} value={t}>{t} Minutos por Jogador</option>)}
          </select>
        </div>
        <button 
          onClick={() => setIsPrivate(!is_private)}
          className={`flex items-center gap-4 p-4 rounded-xl border transition-all ${is_private ? 'border-[#22ff52] bg-[#22ff52]/10' : 'border-zinc-800 bg-zinc-900'}`}
        >
           <div className={`w-5 h-5 rounded border flex items-center justify-center ${is_private ? 'border-[#22ff52] bg-[#22ff52]' : 'border-zinc-700'}`}>
             {is_private && <span className="text-black text-[10px] font-bold">✓</span>}
           </div>
           <span className={`text-[10px] uppercase tracking-widest font-bold ${is_private ? 'text-[#22ff52]' : 'text-zinc-500'}`}>Arena Privada (Apenas Convite)</span>
        </button>
      </div>
      <div className="pb-10 flex flex-col gap-3">
        <Button onClick={() => onCreate(name, is_private, { timer, increment, theme: 'neon' })} className="w-full py-4 text-lg">Habilitar Arena</Button>
        <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
};
