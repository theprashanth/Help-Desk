import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';
import { Brand } from '../../../../shared/src/types';
import { API_URL } from './config';

/*
 * Settings › Brands, shared by the inbox (brand inboxes, the brand chip on a conversation) and Settings.
 * Refreshed when an admin changes them, here or in another browser (brands:changed socket event).
 */
let cache: Brand[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<(b: Brand[]) => void>();

function load(force = false) {
  const token = useStore.getState().token;
  if (!token) return;
  if (cache && !force) { listeners.forEach(l => l(cache!)); return; }
  if (loading && !force) return;
  loading = fetch(`${API_URL}/api/brands`, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => (r.ok ? r.json() : null))
    .then((d: Brand[] | null) => { if (d) { cache = d; listeners.forEach(l => l(d)); } })
    .catch(() => {})
    .finally(() => { loading = null; });
}

export function refreshBrands() { load(true); }

export function useBrands(): Brand[] {
  const [brands, setBrands] = useState<Brand[]>(cache || []);
  useEffect(() => {
    listeners.add(setBrands);
    load();
    return () => { listeners.delete(setBrands); };
  }, []);
  return brands;
}

/** A brand's name from the loaded list (for places that aren't React components). */
export const brandNameOf = (id: string) => cache?.find(b => b.id === id)?.name;
