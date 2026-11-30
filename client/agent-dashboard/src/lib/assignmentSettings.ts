import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';
import { API_URL } from './config';

/** Settings › Inbox › Assignments, as every teammate's dashboard needs it (presence, away reasons, automatic away). */
export type AssignmentSettings = {
  defaultAssignee: { type: 'auto' | 'team' | 'agent' | 'none'; id?: string };
  selfAssignOnReply: boolean;
  showPresence: boolean;
  awayReasons: string[];
  awayReasonRequired: boolean;
  autoAway: { enabled: boolean; minutes: number; reassign: boolean };
  assignmentLimit: number | null;
  reassign: { appliesTo: 'all' | 'conversations' | 'tickets'; onUnsnooze: { atCapacity: boolean; away: boolean; awayMode: 'away' | 'away_reassigning' } };
  defaultAwayReasons: string[];
};

let cache: AssignmentSettings | null = null;
let inflight: Promise<AssignmentSettings | null> | null = null;
const listeners = new Set<(s: AssignmentSettings | null) => void>();

export function refreshAssignmentSettings(next?: AssignmentSettings): Promise<AssignmentSettings | null> {
  if (next) { cache = next; listeners.forEach(l => l(next)); return Promise.resolve(next); }
  const token = useStore.getState().token;
  if (!token) return Promise.resolve(null);
  inflight = fetch(`${API_URL}/api/assignment`, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => (r.ok ? r.json() : null)).catch(() => null)
    .then(s => { if (s) { cache = s; listeners.forEach(l => l(s)); } inflight = null; return s; });
  return inflight;
}

export function useAssignmentSettings(): AssignmentSettings | null {
  const [s, setS] = useState<AssignmentSettings | null>(cache);
  useEffect(() => {
    listeners.add(setS);
    if (!cache && !inflight) refreshAssignmentSettings();
    return () => { listeners.delete(setS); };
  }, []);
  return s;
}
