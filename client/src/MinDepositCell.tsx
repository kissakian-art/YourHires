/**
 * The least deposit staff may take for one unit of an item or asset. Only an
 * administrator can change it; everyone else just sees it.
 */
import { useState } from 'react';

export default function MinDepositCell({ apiUrl, companyId, path, value, editable, onSaved }: {
  apiUrl: string;
  companyId: number;
  /** e.g. "items/4" or "serialized-assets/7" */
  path: string;
  value: number;
  editable: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const shown = value > 0 ? value.toLocaleString() : 'None';

  if (!editable) return <span className="font-mono text-slate-500">{shown}</span>;

  const save = async () => {
    if (draft === null || saving) return;
    const next = draft.trim() === '' ? 0 : Number(draft);
    if (next === value) { setDraft(null); return; }
    setSaving(true);
    try {
      const res = await fetch(`${apiUrl}/api/${path}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
        body: JSON.stringify({ minDeposit: next }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the minimum deposit.');
      await onSaved();
      setDraft(null);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (draft === null) {
    return (
      <button type="button" onClick={() => setDraft(value > 0 ? String(value) : '')} title="Change the minimum deposit"
        className="font-mono text-slate-600 dark:text-slate-300 underline decoration-dotted underline-offset-4 hover:text-orange-600 cursor-pointer">
        {shown}
      </button>
    );
  }
  return (
    <input
      autoFocus
      type="number"
      min={0}
      aria-label="Minimum deposit"
      value={draft}
      disabled={saving}
      onChange={e => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setDraft(null); }}
      className="w-28 bg-neo shadow-neo-inset-sm border-none p-1.5 rounded-lg text-xs text-right font-mono focus:outline-none"
    />
  );
}
