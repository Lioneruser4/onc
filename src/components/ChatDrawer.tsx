import { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';

export interface ChatMsgItem {
  id: string;
  senderId: string;
  senderName: string;
  clanName: string;
  text: string;
  system?: boolean;
  ts: number;
}

interface ChatDrawerProps {
  messages: ChatMsgItem[];
  onSend: (text: string) => void;
  onClose: () => void;
}

export function ChatDrawer({ messages, onSend, onClose }: ChatDrawerProps) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    onSend(clean);
    setText('');
  };

  return (
    <div className="fixed left-3 bottom-20 z-30 w-[calc(100%-24px)] max-w-sm mc-panel rounded-xl p-3 text-white flex flex-col gap-2">
      <div className="flex items-center justify-between border-b border-white/15 pb-1.5">
        <span className="font-pixel text-[11px] text-yellow-300">Ümumi Çat</span>
        <button type="button" onClick={onClose} className="text-white/70 hover:text-white cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-44 min-h-24 overflow-y-auto space-y-1.5 text-xs pr-1">
        {messages.length === 0 ? (
          <p className="text-white/45 text-center py-4">Hələ mesaj yoxdur.</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="leading-snug break-words">
              {m.system ? (
                <span className="text-amber-300 font-semibold">{m.text}</span>
              ) : (
                <>
                  {m.clanName && <span className="font-bold text-red-400 mr-1">[{m.clanName.toUpperCase()}]</span>}
                  <span className="font-semibold text-sky-300 mr-1.5">{m.senderName}:</span>
                  <span className="text-white/90">{m.text}</span>
                </>
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="flex gap-1.5">
        <input
          type="text"
          maxLength={220}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Mesaj yaz..."
          autoFocus
          className="flex-1 rounded-lg bg-black/45 border border-white/20 px-2.5 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
        />
        <button
          type="submit"
          className="rounded-lg bg-yellow-400 hover:bg-yellow-300 px-3 py-1.5 text-black cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
