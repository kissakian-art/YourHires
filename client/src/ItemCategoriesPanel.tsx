/**
 * Item & asset categories, defined per business in Settings.
 *
 * Nothing is built in: each business starts from the categories its own items
 * already use and adds whatever it hires out (plates, décor, staging...).
 * Renaming a category renames it on every item and asset in it; one still in
 * use can't be removed.
 */
import { useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, Check, X, Tags } from 'lucide-react';
import type { ItemCategory } from './CategorySelect';

interface Props {
  apiUrl: string;
  companyId: number;
  /** Called after any change, so the forms and lists re-read the categories. */
  onChanged?: () => void;
}

export default function ItemCategoriesPanel({ apiUrl, companyId, onChanged }: Props) {
  const [list, setList] = useState<ItemCategory[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);

  const headers = { 'Content-Type': 'application/json', 'x-company-id': String(companyId) };

  const load = async () => {
    setLoadError(null);
    try {
      const res = await fetch(`${apiUrl}/api/item-categories`, { headers });
      if (res.ok) { setList(await res.json()); return; }
      setLoadError(res.status === 401 ? 'Your session expired while this was loading.' : `Could not load the categories (HTTP ${res.status}).`);
    } catch {
      setLoadError('Could not reach the server.');
    }
  };

  useEffect(() => { load(); }, [companyId]);

  const call = async (path: string, init: RequestInit, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`${apiUrl}${path}`, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong.');
      setMessage({ kind: 'ok', text: okText });
      await load();
      onChanged?.();
      return true;
    } catch (err: any) {
      setMessage({ kind: 'error', text: err.message });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const name = newName.trim();
    if (!name) return;
    if (await call('/api/item-categories', { method: 'POST', body: JSON.stringify({ name }) }, `"${name}" added.`)) setNewName('');
  };

  const rename = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    const old = list?.find(c => c.id === editing.id);
    if (!name || !old) return;
    if (name === old.name) { setEditing(null); return; }
    const used = (old.items || 0) + (old.assets || 0);
    if (await call(`/api/item-categories/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ name }) },
      used ? `Renamed to "${name}" on ${used} item(s) and asset(s).` : `Renamed to "${name}".`)) setEditing(null);
  };

  const remove = async (c: ItemCategory) => {
    if (!window.confirm(`Remove the category "${c.name}"?`)) return;
    await call(`/api/item-categories/${c.id}`, { method: 'DELETE' }, `"${c.name}" removed.`);
  };

  const field = 'bg-neo shadow-neo-inset-sm border-none px-3 py-2.5 rounded-xl text-sm text-slate-800 dark:text-slate-200 focus:outline-none';

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 border-b border-slate-200/10 pb-3">
        <Tags size={16} className="text-orange-500 mt-0.5" />
        <div>
          <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase">Item & Asset Categories</h3>
          <p className="text-[12px] text-slate-500 mt-0.5">
            The categories your bulk items and serialized assets are filed under. Renaming one renames it on everything in it.
            You can also add one straight from the New Item form.
          </p>
        </div>
      </div>

      <div className="flex gap-2">
        <input
          value={newName}
          onChange={e => setNewName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') add(); }}
          placeholder="New category, e.g. Plates & Cutlery"
          maxLength={100}
          className={`${field} flex-1`}
        />
        <button
          onClick={add}
          disabled={busy || !newName.trim()}
          className="flex items-center gap-1.5 bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white font-bold text-xs px-4 rounded-xl active-shrink cursor-pointer"
        >
          <Plus size={14} /> Add
        </button>
      </div>

      {message && (
        <p className={`text-[12px] font-medium ${message.kind === 'ok' ? 'text-emerald-600' : 'text-red-500'}`}>{message.text}</p>
      )}

      {loadError ? (
        <p className="text-xs text-red-500">{loadError}</p>
      ) : list === null ? (
        <p className="text-xs text-slate-400">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-slate-400">No categories yet. Add the kinds of things you hire out.</p>
      ) : (
        <div className="divide-y divide-slate-200/10 rounded-xl bg-neo shadow-neo-inset-sm">
          {list.map(c => {
            const used = (c.items || 0) + (c.assets || 0);
            return (
              <div key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                {editing?.id === c.id ? (
                  <>
                    <input
                      autoFocus
                      value={editing.name}
                      onChange={e => setEditing({ id: c.id, name: e.target.value })}
                      onKeyDown={e => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setEditing(null); }}
                      maxLength={100}
                      className={`${field} flex-1 py-1.5`}
                    />
                    <button onClick={rename} disabled={busy} title="Save" className="p-1.5 text-emerald-600 hover:text-emerald-700 cursor-pointer"><Check size={15} /></button>
                    <button onClick={() => setEditing(null)} title="Cancel" className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"><X size={15} /></button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 text-sm font-semibold text-slate-800 dark:text-slate-200">{c.name}</span>
                    <span className="text-[12px] text-slate-400">
                      {used === 0 ? 'Not used yet' : [c.items ? `${c.items} item${c.items === 1 ? '' : 's'}` : '', c.assets ? `${c.assets} asset${c.assets === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}
                    </span>
                    <button onClick={() => setEditing({ id: c.id, name: c.name })} title="Rename" className="p-1.5 text-slate-400 hover:text-orange-600 cursor-pointer"><Pencil size={14} /></button>
                    <button
                      onClick={() => remove(c)}
                      disabled={busy || used > 0}
                      title={used > 0 ? 'Still in use: move its items to another category first, or rename it' : 'Remove'}
                      className="p-1.5 text-slate-400 hover:text-red-500 disabled:opacity-30 disabled:hover:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
