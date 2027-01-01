import React, { useState } from 'react';
import { webLink } from '../services/sharing';
import { FiClipboard, FiExternalLink, FiMessageSquare, FiSend, FiCopy, FiCheck, FiX, FiChevronDown, FiChevronUp } from 'react-icons/fi';

async function copyText(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export default function TextShare({ sharedText, onImport, messages, onSendText, onDismissMessage }) {
  const [draft, setDraft] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const field = React.useRef(null);
  React.useEffect(() => { if (messages.length) setIsOpen(true); }, [messages.length]);
  React.useEffect(() => {
    if (sharedText) {
      setDraft(sharedText);
      setIsOpen(true);
      onImport();
    }
  }, [sharedText, onImport]);
  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      setDraft(text);
      setNotice(text ? '' : 'Your clipboard is empty.');
    } catch {
      setNotice('Paste directly into the text box.');
    }
    field.current?.focus();
  }
  const [copiedId, setCopiedId] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (new TextEncoder().encode(trimmed).length > 10000) {
      setNotice('This note is too long. Send it as a text file instead.');
      return;
    }
    if (!onSendText(trimmed)) return;
    setNotice('');
    setDraft('');
  };

  const handleCopy = async (msg) => {
    const ok = await copyText(msg.text);
    setNotice(ok ? '' : 'Select the message and copy it manually.');
    if (ok) {
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
    }
  };

  const hasMessages = messages && messages.length > 0;
  const expanded = isOpen;

  return (
    <div className="w-full max-w-2xl mx-auto bg-[#121824]/95 sm:bg-[#121824]/90 sm:backdrop-blur-md border border-slate-800/80 rounded-2xl shadow-xl overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setIsOpen((v) => !v)}
        className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-slate-300 hover:bg-slate-800/40 transition-colors"
      >
        <span className="flex items-center space-x-2">
          <FiMessageSquare className="w-3.5 h-3.5 text-sky-400" />
          <span>Text & Links</span>
          {hasMessages && (
            <span className="px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-400 text-[10px] font-mono">
              {messages.length}
            </span>
          )}
        </span>
        {expanded ? (
          <FiChevronUp className="w-3.5 h-3.5 text-slate-500" />
        ) : (
          <FiChevronDown className="w-3.5 h-3.5 text-slate-500" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-3.5 pt-1 space-y-2.5 border-t border-slate-800/60">
          {hasMessages && (
            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 custom-scrollbar">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex items-start justify-between gap-2 p-2.5 rounded-xl border text-xs ${
                    msg.direction === 'outgoing'
                      ? 'bg-sky-500/10 border-sky-500/20 text-slate-200'
                      : 'bg-[#0b0f17] border-slate-800 text-slate-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <small className="text-slate-400">{msg.direction === 'incoming' ? 'Received' : 'You'}</small>
                    <p className="whitespace-pre-wrap break-all leading-relaxed">{msg.text}</p>
                    {webLink(msg.text) && <a href={webLink(msg.text)} rel="noopener noreferrer" target="_blank" className="inline-flex items-center gap-2 text-sky-400"><FiExternalLink/>Open link</a>}
                  </div>
                  <div className="flex items-center space-x-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopy(msg)}
                      aria-label="Copy message"
                      className="p-1 text-slate-400 hover:text-emerald-400 transition-colors"
                      title="Copy"
                    >
                      {copiedId === msg.id ? (
                        <FiCheck className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <FiCopy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissMessage(msg.id)}
                      aria-label="Dismiss message"
                      className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                      title="Dismiss"
                    >
                      <FiX className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {notice && <p role="status" className="text-xs text-slate-400">{notice}</p>}
          <form onSubmit={handleSubmit} className="flex items-center space-x-2">
            <button type="button" title="Paste clipboard" aria-label="Paste clipboard" className="icon-btn shrink-0" onClick={paste}><FiClipboard/></button>
            <textarea ref={field} rows={2} onKeyDown={e => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSubmit(e);
            }}
              value={draft}
              onChange={(e) => {setDraft(e.target.value);setNotice('');}}
              placeholder="Paste a link or note to send…"
              aria-label="Text or link to send"
              className="flex-1 min-w-0 bg-[#0b0f17] border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label="Send text"
              className="px-3 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white rounded-xl text-xs font-medium flex items-center space-x-1 transition-all active:scale-95 shrink-0"
            >
              <FiSend className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
