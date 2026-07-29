import { useEffect, useRef, useState } from 'react';
import { Clapperboard, Plus, Send } from 'lucide-react';
import { api } from '@/api';
import { Button, IconButton, Input } from '@/components/atoms';
import { Card } from '@/components/molecules';

type Message = { role: 'user' | 'assistant'; content: string };
const initial: Message[] = [{ role: 'assistant', content: 'Hi — ask for a recommendation, compare films, or explore your indexed knowledge base.' }];

export function ChatPage() {
  const [messages, setMessages] = useState<Message[]>(initial);
  const [input, setInput] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState('Ready');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [messages]);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const prompt = input.trim();
    if (!prompt || streaming) return;
    setInput(''); setMessages((items) => [...items, { role: 'user', content: prompt }, { role: 'assistant', content: '' }]); setStreaming(true);
    try {
      let id = conversationId;
      if (!id) { id = (await api.createConversation(prompt.slice(0, 60))).id; setConversationId(id); }
      await api.streamChat(id, prompt, (eventName, data) => {
        if (eventName === 'status') setStatus(data.stage === 'retrieving' ? 'Searching knowledge…' : 'Thinking…');
        if (eventName === 'sources') setStatus('Writing answer…');
        if (eventName === 'token' && typeof data.token === 'string') {
          const token = data.token;
          setMessages((items) => items.map((item, index) => index === items.length - 1 ? { ...item, content: item.content + token } : item));
        }
        if (eventName === 'error') throw new Error(typeof data.message === 'string' ? data.message : 'Chat failed');
      });
      setStatus('Ready');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Chat failed';
      setMessages((items) => items.map((item, index) => index === items.length - 1 && !item.content ? { ...item, content: `Sorry, I couldn't respond: ${message}` } : item));
      setStatus('Unavailable');
    } finally { setStreaming(false); }
  };

  return <Card className="chat-card" title="MovieChat" subtitle={status} actions={<Button size="sm" variant="ghost" icon={<Plus />} onClick={() => { setMessages(initial); setConversationId(''); }}>New chat</Button>}><div className="chat-messages" ref={list} aria-live="polite">{messages.map((message, index) => <div className={`chat-message chat-message--${message.role}`} key={index}><span>{message.role === 'assistant' ? <Clapperboard /> : 'AD'}</span><p>{message.content || <i className="typing">•••</i>}</p></div>)}</div><form className="chat-composer" onSubmit={send}><Input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Ask about a movie…" maxLength={4000} aria-label="Message" /><IconButton type="submit" aria-label="Send message" disabled={!input.trim() || streaming}><Send /></IconButton></form><small className="chat-disclaimer">Answers are grounded in indexed movie data.</small></Card>;
}
