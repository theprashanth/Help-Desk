import { useEffect, useState } from 'react';
import { X, Search } from 'lucide-react';

type Gif = { id: string; title: string; preview: string; url: string };

/**
 * Messenger composer › GIF: search GIPHY through the help desk (GET /api/messenger/gifs) and pick one.
 * Shown only when Settings › Security › Attachments › GIFs is on and the server has a GIPHY key.
 */
export function MessengerGifPicker({ api, t, onPick, onClose }: {
  api: (path: string, init?: RequestInit) => Promise<Response>;
  t: (key: any) => string;
  onPick: (g: { url: string; title: string }) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await api(`/api/messenger/gifs?q=${encodeURIComponent(q.trim())}`);
        const d = r.ok ? await r.json() : { gifs: [] };
        if (live) setGifs(Array.isArray(d.gifs) ? d.gifs : []);
      } catch { if (live) setGifs([]); }
      if (live) setBusy(false);
    }, q ? 350 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [q, api]);

  return (
    <div className="mb-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-lg overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-800">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchGifs')} aria-label={t('searchGifs')}
          className="flex-1 min-w-0 bg-transparent text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none" />
        <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"><X className="w-4 h-4" /></button>
      </div>
      <div className="h-56 overflow-y-auto p-2">
        {!busy && gifs.length === 0 && <p className="py-6 text-center text-xs text-slate-400">{t('noGifs')}</p>}
        <div className="columns-3 gap-1.5">
          {gifs.map(g => (
            <button key={g.id} onClick={() => onPick({ url: g.url, title: g.title })} title={g.title} className="mb-1.5 block w-full rounded-lg overflow-hidden hover:opacity-80">
              <img src={g.preview} alt={g.title} loading="lazy" className="w-full block" />
            </button>
          ))}
        </div>
      </div>
      <p className="px-3 pb-1.5 text-[10px] text-slate-400 text-right">Powered by GIPHY</p>
    </div>
  );
}
