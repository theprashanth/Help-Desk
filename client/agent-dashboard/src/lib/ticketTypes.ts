import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';
import { TicketTypeDef } from '../../../../shared/src/types';
import { API_URL } from './config';

/*
 * Settings › Ticket types, shared by every component that shows them (refreshed when Settings changes them,
 * here or in another teammate's browser via the ticketTypes:changed socket event).
 */
let cache: TicketTypeDef[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<(t: TicketTypeDef[]) => void>();

function load(force = false) {
  const token = useStore.getState().token;
  if (!token) return;
  if (cache && !force) { listeners.forEach(l => l(cache!)); return; }
  if (loading && !force) return;
  loading = fetch(`${API_URL}/api/ticket-types`, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => (r.ok ? r.json() : null))
    .then((d: TicketTypeDef[] | null) => { if (d) { cache = d; listeners.forEach(l => l(d)); } })
    .catch(() => {})
    .finally(() => { loading = null; });
}

export function refreshTicketTypes() { load(true); }

/** Every ticket type (archived ones included, so older tickets still show theirs). */
export function useTicketTypes(): TicketTypeDef[] {
  const [types, setTypes] = useState<TicketTypeDef[]>(cache || []);
  useEffect(() => {
    listeners.add(setTypes);
    load();
    return () => { listeners.delete(setTypes); };
  }, []);
  return types;
}

/** "🐞 Bug report" */
export const typeLabel = (t: TicketTypeDef) => `${t.emoji ? `${t.emoji} ` : ''}${t.name}`;
