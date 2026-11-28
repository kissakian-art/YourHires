import { useState } from 'react';

export type ItemCategory = { id: number; name: string; items?: number; assets?: number };

/**
 * Picks one of the business's own categories, or adds a new one on the spot
 * ("+ New category…") so nobody has to leave the form to go to Settings.
 */
export default function CategorySelect({
  apiUrl, companyId, categories, value, onChange, onCreated, className = '',
}: {
  apiUrl: string;
  companyId: number;
  categories: ItemCategory[];
  value: string;
  onChange: (name: string) => void;
  onCreated: (category: ItemCategory) => void;
  className?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const field = `w-full bg-neo shadow-neo-inset-sm border-none p-3 rounded-xl text-sm text-slate-800 dark:text-slate-200 focus:outline-none ${className}`;

  const add = async () => {
    const clean = name.trim();
    if (!clean) { setError('Type a name.'); return; }
    setSaving(true); setError('');
    try {
      const res = await fetch(`${apiUrl}/api/item-categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
        body: JSON.stringify({ name: clean }),
      });
      const body = await res.json().catch(() => ({}));
      // Already there (perhaps typed in another case): just pick it.
      const cat: ItemCategory | undefined = res.ok ? body : res.status === 409 ? body.category : undefined;
      if (!cat) { setError(body.error || 'Could not add the category.'); return; }
      if (res.ok) onCreated(cat);
      onChange(cat.name);
      setAdding(false); setName('');
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  if (adding) {
    return (
      <div className="space-y-1">
        <div className="flex gap-2">
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); add(); }
              if (e.key === 'Escape') { setAdding(false); setName(''); setError(''); }
            }}
            placeholder="E.g. Plates & Cutlery"
            maxLength={100}
            className={field}
          />
          <button
            type="button"
            onClick={add}
            disabled={saving}
            className="shrink-0 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-bold text-xs px-3 rounded-xl active-shrink cursor-pointer"
          >
            {saving ? 'Adding…' : 'Add'}
          </button>
          <button
            type="button"
            onClick={() => { setAdding(false); setName(''); setError(''); }}
            className="shrink-0 px-3 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-slate-500 active-shrink cursor-pointer"
          >
            Cancel
          </button>
        </div>
        {error && <p className="text-[12px] text-red-500">{error}</p>}
      </div>
    );
  }

  return (
    <select
      value={value}
      onChange={e => {
        if (e.target.value === '__new__') { setAdding(true); return; }
        onChange(e.target.value);
      }}
      className={field}
    >
      <option value="" disabled>{categories.length ? 'Choose a category' : 'No categories yet'}</option>
      {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
      {/* An item saved before the list existed may carry a name that isn't on it. */}
      {value && !categories.some(c => c.name.toLowerCase() === value.toLowerCase()) && <option value={value}>{value}</option>}
      <option value="__new__">+ New category…</option>
    </select>
  );
}

