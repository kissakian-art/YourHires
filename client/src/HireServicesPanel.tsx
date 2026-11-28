/**
 * Hire services: what hiring is registered and billed as at URA.
 *
 * Hiring out is a service at URA. The chair stays a chair in the store (an item
 * with stock); URA is told about "Plastic chair hire". Many items or assets can
 * bill under one service, so five generators are one "Generator hire" at URA.
 * On a fiscal invoice the quantity is how many were hired and the unit price
 * covers the whole hire (daily rate x days).
 */
import { useEffect, useState } from 'react';
import { Plus, X, CheckCircle2, CircleDashed, Pencil, Trash2 } from 'lucide-react';
import SearchableUnitSelect from './SearchableUnitSelect';
import CommodityField from './CommodityField';
import type { TaxRate } from './efris-types';

interface Service {
  id: number; name: string; sku?: string | null; dailyRate: number | string;
  unitOfMeasureId?: number | null; taxRateId?: number | null; commodityCode?: string | null;
  efrisRegisteredAt?: string | null; efrisItemCode?: string | null;
  unitOfMeasure?: { id: number; name: string; abbreviation: string } | null;
  taxRate?: { id: number; name: string; rate: number | string } | null;
  items: { id: number; name: string }[];
  assets: { id: number; name: string; serialNumber?: string | null }[];
}
interface Props {
  apiUrl: string;
  companyId: number;
  currency: string;
  taxRates: TaxRate[];
  units: any[];
  items: { id: number; name: string; hireServiceId?: number | null }[];
  assets: { id: number; name: string; serialNumber?: string | null; hireServiceId?: number | null }[];
  efrisReady: boolean;
  onChanged: () => void | Promise<void>;
}

const input = 'w-full bg-neo shadow-neo-inset-sm border-none p-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none';
const label = 'text-[12px] uppercase font-bold text-slate-500 block';

export default function HireServicesPanel({ apiUrl, companyId, currency, taxRates, units, items, assets, efrisReady, onChanged }: Props) {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Service | 'new' | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const headers = { 'Content-Type': 'application/json', 'x-company-id': String(companyId) };

  const load = async () => {
    try {
      const res = await fetch(`${apiUrl}/api/hire-services`, { headers, cache: 'no-store' });
      if (res.ok) setServices(await res.json());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [companyId]);

  const register = async (s: Service) => {
    setBusy(s.id); setMessage(null);
    try {
      const res = await fetch(`${apiUrl}/api/efris/register/service/${s.id}`, { method: 'POST', headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed.');
      setMessage({ kind: 'ok', text: data.message });
      await load(); await onChanged();
    } catch (e: any) {
      setMessage({ kind: 'error', text: e.message });
    } finally { setBusy(null); }
  };

  const remove = async (s: Service) => {
    if (!confirm(`Delete "${s.name}"?`)) return;
    setMessage(null);
    const res = await fetch(`${apiUrl}/api/hire-services/${s.id}`, { method: 'DELETE', headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setMessage({ kind: 'error', text: data.error || 'Could not delete.' });
    await load(); await onChanged();
  };

  const unlinkedCount = items.filter(i => !i.hireServiceId).length + assets.filter(a => !a.hireServiceId).length;

  return (
    <div className="bg-neo shadow-neo-outset border border-slate-200/5 p-5 rounded-2xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/10 pb-3">
        <div className="max-w-2xl">
          <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase">Hire services (URA)</h3>
          <p className="text-[12px] text-slate-500 mt-1 leading-relaxed">
            Hiring out is a <strong>service</strong> at URA. Your chairs and generators stay in stock here; URA is told
            about the service, e.g. <em>Plastic chair hire</em>. Hiring 10 chairs for 10 days at {currency} 10,000 a day goes to URA as
            10 x <em>Plastic chair hire</em> at {currency} 100,000 each.
          </p>
        </div>
        <button onClick={() => setEditing('new')} className="bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-1.5 active-shrink cursor-pointer">
          <Plus size={14} /> New hire service
        </button>
      </div>

      {unlinkedCount > 0 && services.length > 0 && (
        <p className="text-[12px] text-amber-600 dark:text-amber-400">
          {unlinkedCount} item{unlinkedCount === 1 ? '' : 's'} or asset{unlinkedCount === 1 ? '' : 's'} not billed under a hire service yet. Open a service to choose what it covers.
        </p>
      )}

      {message && (
        <p role="alert" className={`text-[12px] rounded-lg px-3 py-2 ${message.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>{message.text}</p>
      )}

      {loading ? <p className="text-xs text-slate-400">Loading…</p> : services.length === 0 ? (
        <div className="text-center py-8 space-y-2">
          <p className="text-xs text-slate-500">No hire services yet.</p>
          <p className="text-[12px] text-slate-400">Create one for each kind of thing you hire out, e.g. "Plastic chair hire", "Tent hire", "Generator hire".</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200/10 text-[12px] text-slate-500 uppercase font-black bg-slate-200/5">
                <th className="p-2">Service (name at URA)</th>
                <th className="p-2 text-right">Daily rate</th>
                <th className="p-2">Covers</th>
                <th className="p-2 text-center">URA</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/10">
              {services.map(s => {
                const covers = [...s.items.map(i => i.name), ...s.assets.map(a => a.serialNumber ? `${a.name} (${a.serialNumber})` : a.name)];
                return (
                  <tr key={s.id} className="align-top hover:bg-slate-200/5">
                    <td className="p-2">
                      <p className="font-bold text-slate-800 dark:text-slate-200">{s.name}</p>
                      <p className="text-[11px] text-slate-400 font-mono">{s.efrisItemCode || s.sku || `SRV-${s.id}`}{s.commodityCode ? ` · ${s.commodityCode}` : ' · no commodity code'}</p>
                    </td>
                    <td className="p-2 text-right font-mono whitespace-nowrap">{currency} {Number(s.dailyRate).toLocaleString()}{s.unitOfMeasure ? <span className="block text-[11px] text-slate-400">per {s.unitOfMeasure.name.toLowerCase()}</span> : null}</td>
                    <td className="p-2 text-slate-500 max-w-[260px]">
                      {covers.length ? <span className="line-clamp-2" title={covers.join(', ')}>{covers.join(', ')}</span> : <span className="text-amber-600 dark:text-amber-400">Nothing yet</span>}
                    </td>
                    <td className="p-2 text-center whitespace-nowrap">
                      {s.efrisRegisteredAt
                        ? <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={11} /> Registered</span>
                        : <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400"><CircleDashed size={11} /> Not yet</span>}
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {efrisReady && (
                          <button onClick={() => register(s)} disabled={busy === s.id}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg active-shrink cursor-pointer whitespace-nowrap disabled:opacity-50 ${s.efrisRegisteredAt ? 'bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-orange-600 dark:text-orange-400' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}>
                            {busy === s.id ? 'Sending…' : s.efrisRegisteredAt ? 'Update at URA' : 'Register with URA'}
                          </button>
                        )}
                        <button onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`} className="p-1.5 rounded-lg bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm text-slate-500 hover:text-orange-600 active-shrink"><Pencil size={12} /></button>
                        <button onClick={() => remove(s)} aria-label={`Delete ${s.name}`} className="p-1.5 rounded-lg bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm text-slate-500 hover:text-red-500 active-shrink"><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <ServiceEditor
          apiUrl={apiUrl} headers={headers} currency={currency} taxRates={taxRates} units={units}
          items={items} assets={assets} companyId={companyId}
          service={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (text) => { setEditing(null); setMessage({ kind: 'ok', text }); await load(); await onChanged(); }}
        />
      )}
    </div>
  );
}

function ServiceEditor({ apiUrl, headers, currency, taxRates, units, items, assets, companyId, service, onClose, onSaved }: {
  apiUrl: string; headers: Record<string, string>; currency: string; taxRates: TaxRate[]; units: any[];
  items: Props['items']; assets: Props['assets']; companyId: number;
  service: Service | null; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [f, setF] = useState({
    name: service?.name || '',
    sku: service?.sku || '',
    dailyRate: service ? String(Number(service.dailyRate)) : '',
    unitOfMeasureId: (service?.unitOfMeasureId ?? '') as number | '',
    taxRateId: (service?.taxRateId ?? '') as number | '',
    commodityCode: service?.commodityCode || '',
  });
  const [itemIds, setItemIds] = useState<number[]>(service?.items.map(i => i.id) || []);
  const [assetIds, setAssetIds] = useState<number[]>(service?.assets.map(a => a.id) || []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const toggle = (list: number[], set: (v: number[]) => void, id: number) => set(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  const otherService = (sid?: number | null) => !!sid && sid !== service?.id;

  const save = async () => {
    setError('');
    if (!f.name.trim()) return setError('Give the service a name, e.g. "Plastic chair hire".');
    setSaving(true);
    try {
      const body = { ...f, unitOfMeasureId: f.unitOfMeasureId === '' ? null : f.unitOfMeasureId, taxRateId: f.taxRateId === '' ? null : f.taxRateId };
      const res = await fetch(service ? `${apiUrl}/api/hire-services/${service.id}` : `${apiUrl}/api/hire-services`, {
        method: service ? 'PATCH' : 'POST', headers, body: JSON.stringify(body),
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved.error || 'Could not save.');
      const links = await fetch(`${apiUrl}/api/hire-services/${saved.id}/links`, { method: 'PUT', headers, body: JSON.stringify({ itemIds, assetIds }) });
      if (!links.ok) throw new Error((await links.json().catch(() => ({}))).error || 'Saved, but the items it covers were not.');
      onSaved(`"${saved.name}" saved. It covers ${itemIds.length + assetIds.length} item${itemIds.length + assetIds.length === 1 ? '' : 's'}.`);
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-neo shadow-neo-outset rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200/10 shrink-0">
          <div>
            <h3 className="text-sm font-black text-slate-800 dark:text-white">{service ? `Edit ${service.name}` : 'New hire service'}</h3>
            <p className="text-xs text-slate-500 mt-0.5">What URA is told you are selling: the hire, not the item.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-xl bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm text-slate-500 active-shrink"><X size={14} /></button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1 sm:col-span-2">
              <label className={label}>Name at URA <span className="text-orange-600">*</span></label>
              <input className={input} value={f.name} onChange={e => setF(s => ({ ...s, name: e.target.value }))} placeholder="E.g. Plastic chair hire" />
              <p className="text-[11px] text-slate-400">Printed on fiscal invoices exactly as written.</p>
            </div>
            <div className="space-y-1">
              <label className={label}>Code</label>
              <input className={`${input} font-mono`} value={f.sku} disabled={!!service?.efrisRegisteredAt} onChange={e => setF(s => ({ ...s, sku: e.target.value }))} placeholder={service ? `SRV-${service.id}` : 'Leave blank for SRV-…'} />
              <p className="text-[11px] text-slate-400">{service?.efrisRegisteredAt ? 'Fixed once registered with URA.' : 'URA identifies the service by this.'}</p>
            </div>
            <div className="space-y-1">
              <label className={label}>Usual daily rate ({currency})</label>
              <input className={`${input} font-mono`} type="number" min="0" value={f.dailyRate} onChange={e => setF(s => ({ ...s, dailyRate: e.target.value }))} placeholder="E.g. 10000" />
              <p className="text-[11px] text-slate-400">Told to URA on registration; each invoice carries its own price.</p>
            </div>
            <div className="space-y-1">
              <label className={label}>Unit</label>
              <SearchableUnitSelect options={units} value={f.unitOfMeasureId} onChange={v => setF(s => ({ ...s, unitOfMeasureId: v }))} placeholder="E.g. Piece" />
              <p className="text-[11px] text-slate-400">What the quantity counts: pieces (chairs), units (generators).</p>
            </div>
            <div className="space-y-1">
              <label className={label}>Tax rate</label>
              <select className={input} value={f.taxRateId} onChange={e => setF(s => ({ ...s, taxRateId: e.target.value === '' ? '' : Number(e.target.value) }))}>
                <option value="">Use the business default</option>
                {taxRates.filter(r => r.isActive).map(r => <option key={r.id} value={r.id}>{r.name} — {(Number(r.rate) * 100).toFixed(0)}%</option>)}
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className={label}>URA commodity code (a service code)</label>
              <CommodityField apiUrl={apiUrl} companyId={companyId} value={f.commodityCode} onChange={code => setF(s => ({ ...s, commodityCode: code }))} expectService />
            </div>
          </div>

          <div className="space-y-2">
            <p className={label}>Billed under this service</p>
            <p className="text-[11px] text-slate-400">Tick everything that is hired out as "{f.name || 'this service'}". Ticking one already under another service moves it here.</p>
            <div className="max-h-56 overflow-y-auto bg-neo shadow-neo-inset-sm rounded-xl divide-y divide-slate-200/10">
              {items.length + assets.length === 0 && <p className="p-3 text-[12px] text-slate-400 text-center">No items or assets yet.</p>}
              {items.map(i => (
                <label key={`i${i.id}`} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-200/5">
                  <input type="checkbox" className="accent-orange-600" checked={itemIds.includes(i.id)} onChange={() => toggle(itemIds, setItemIds, i.id)} />
                  <span className="text-xs text-slate-700 dark:text-slate-300 flex-1">{i.name}</span>
                  <span className="text-[10px] uppercase font-bold text-slate-400">Bulk item{otherService(i.hireServiceId) && !itemIds.includes(i.id) ? ' · other service' : ''}</span>
                </label>
              ))}
              {assets.map(a => (
                <label key={`a${a.id}`} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-200/5">
                  <input type="checkbox" className="accent-orange-600" checked={assetIds.includes(a.id)} onChange={() => toggle(assetIds, setAssetIds, a.id)} />
                  <span className="text-xs text-slate-700 dark:text-slate-300 flex-1">{a.name}{a.serialNumber ? <span className="text-slate-400 font-mono"> · {a.serialNumber}</span> : null}</span>
                  <span className="text-[10px] uppercase font-bold text-slate-400">Asset{otherService(a.hireServiceId) && !assetIds.includes(a.id) ? ' · other service' : ''}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200/10 shrink-0 space-y-3">
          {error && <p role="alert" className="text-xs text-red-600 bg-red-500/10 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-3">
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-slate-600 dark:text-slate-400 active-shrink cursor-pointer">Cancel</button>
            <button onClick={save} disabled={saving} className="bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-bold text-xs px-5 py-2 rounded-xl shadow-lg active-shrink cursor-pointer">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
