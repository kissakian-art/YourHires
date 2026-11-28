/**
 * Announcements from the platform (maintenance, new features, price changes),
 * shown at the top of the business app while they run. Each can be dismissed on
 * this computer; a critical one cannot.
 */
import { useEffect, useState } from 'react';
import { Info, AlertTriangle, AlertOctagon, X } from 'lucide-react';

interface Announcement { id: number; title: string; body: string; level: 'INFO' | 'WARNING' | 'CRITICAL'; endsAt: string }

const KEY = 'yourhires_dismissed_announcements';
const STYLE = {
  INFO: { cls: 'bg-blue-500/10 border-blue-500/25 text-blue-800 dark:text-blue-300', Icon: Info },
  WARNING: { cls: 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-300', Icon: AlertTriangle },
  CRITICAL: { cls: 'bg-red-500/10 border-red-500/30 text-red-800 dark:text-red-300', Icon: AlertOctagon },
};

export default function AnnouncementBar({ apiUrl }: { apiUrl: string }) {
  const [list, setList] = useState<Announcement[]>([]);
  const [dismissed, setDismissed] = useState<number[]>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
  });

  useEffect(() => {
    let live = true;
    const load = () => fetch(`${apiUrl}/api/announcements/active`)
      .then(r => (r.ok ? r.json() : []))
      .then(d => { if (live && Array.isArray(d)) setList(d); })
      .catch(() => { /* an announcement is never worth an error */ });
    load();
    // Picks up a new one during a long working day.
    const t = setInterval(load, 15 * 60_000);
    return () => { live = false; clearInterval(t); };
  }, [apiUrl]);

  const dismiss = (id: number) => {
    const next = [...dismissed, id].slice(-50);
    setDismissed(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };

  const shown = list.filter(a => a.level === 'CRITICAL' || !dismissed.includes(a.id));
  if (!shown.length) return null;
  return (
    <div className="shrink-0 space-y-2">
      {shown.map(a => {
        const { cls, Icon } = STYLE[a.level] || STYLE.INFO;
        return (
          <div key={a.id} className={`flex items-start gap-3 border rounded-xl px-4 py-2.5 ${cls}`}>
            <Icon size={15} className="mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-black">{a.title}</p>
              <p className="text-xs whitespace-pre-wrap opacity-90">{a.body}</p>
            </div>
            {a.level !== 'CRITICAL' && (
              <button onClick={() => dismiss(a.id)} className="opacity-60 hover:opacity-100 cursor-pointer" aria-label="Dismiss announcement"><X size={14} /></button>
            )}
          </div>
        );
      })}
    </div>
  );
}
