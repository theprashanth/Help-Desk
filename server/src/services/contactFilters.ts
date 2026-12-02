import { ContactFilter, ContactSegment, CustomAttributeDef } from '../../../shared/src/types';

/*
 * Contacts › segments and "+ Add filter" (Intercom-style). A contact matches a segment when it is in the
 * segment's base (everyone / users / leads) and every filter matches.
 *
 *  - Users: people your app identified (they have your user ID). Leads: everyone else (anonymous visitors).
 *  - Date fields take a number of days: "within" = less than N days ago, "before" = more than N days ago.
 */

export type ContactRow = {
  id: string; name: string; email?: string; phone?: string; externalId?: string; type: 'user' | 'lead';
  companyId?: string; companyName?: string; tags: string[]; country?: string;
  browser?: string; os?: string; platform?: string; timezone?: string; sessions: number;
  device?: string; appVersion?: string; sdkVersion?: string; // mobile SDKs
  firstSeen?: string; lastSeen?: string; lastContacted?: string;
  conversations: number; openConversations: number; blocked?: boolean;
  attributes: Record<string, string | number | boolean>;
};

type Kind = 'text' | 'date' | 'number' | 'bool' | 'tag' | 'company' | 'type' | 'list';
const FIELDS: Record<string, Kind> = {
  name: 'text', email: 'text', phone: 'text', externalId: 'text', country: 'text', browser: 'text', os: 'text', platform: 'text', device: 'text', appVersion: 'text', sdkVersion: 'text',
  firstSeen: 'date', lastSeen: 'date', lastContacted: 'date',
  conversations: 'number', openConversations: 'number', sessions: 'number',
  blocked: 'bool', tag: 'tag', company: 'company', type: 'type',
};
const OPS: Record<Kind, string[]> = {
  text: ['is', 'is_not', 'contains', 'not_contains', 'starts_with', 'known', 'unknown'],
  list: ['is', 'is_not', 'known', 'unknown'],
  date: ['within', 'before', 'known', 'unknown'],
  number: ['eq', 'gt', 'lt', 'known', 'unknown'],
  bool: ['is'],
  tag: ['has', 'not_has'],
  company: ['is', 'is_not', 'known', 'unknown'],
  type: ['is'],
};
const NO_VALUE = new Set(['known', 'unknown']);
export const BASES = ['everyone', 'users', 'leads'] as const;

/** Built-in segments in the Contacts side panel. */
export const BUILTIN_SEGMENTS: (Omit<ContactSegment, 'createdAt'> & { builtin: true })[] = [
  { id: 'all-users', name: 'All users', base: 'users', filters: [], builtin: true },
  { id: 'all-leads', name: 'All leads', base: 'leads', filters: [], builtin: true },
  { id: 'active', name: 'Active', base: 'users', filters: [{ field: 'lastSeen', op: 'within', value: 30 }], builtin: true },
  { id: 'new', name: 'New', base: 'users', filters: [{ field: 'firstSeen', op: 'within', value: 7 }], builtin: true },
];

function kindOf(field: string, defs: CustomAttributeDef[]): Kind | null {
  if (FIELDS[field]) return FIELDS[field];
  if (field.startsWith('attr.')) {
    const def = defs.find(d => d.key === field.slice(5));
    if (!def) return null;
    return def.type === 'boolean' ? 'bool' : def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : def.type === 'list' ? 'list' : 'text';
  }
  return null;
}

/** Checks filters from a request or a saved segment. */
export function cleanFilters(input: unknown, defs: CustomAttributeDef[]): { value?: ContactFilter[]; error?: string } {
  if (input === undefined || input === null || input === '') return { value: [] };
  let list: unknown = input;
  if (typeof input === 'string') { try { list = JSON.parse(input); } catch { return { error: 'filters must be JSON' }; } }
  if (!Array.isArray(list) || list.length > 20) return { error: 'Use at most 20 filters' };
  const out: ContactFilter[] = [];
  for (const raw of list as any[]) {
    const field = String(raw?.field || '');
    const kind = kindOf(field, defs);
    if (!kind) return { error: `Unknown filter field “${field}”` };
    const op = String(raw?.op || '');
    if (!OPS[kind].includes(op)) return { error: `“${op}” can’t be used with ${field}` };
    if (NO_VALUE.has(op)) { out.push({ field, op }); continue; }
    let value = raw?.value;
    if (kind === 'date' || kind === 'number') {
      value = Number(value);
      if (!Number.isFinite(value) || (kind === 'date' && (value < 0 || value > 36500))) return { error: `Enter a number for ${field}` };
    } else if (kind === 'bool') {
      if (typeof value !== 'boolean') return { error: `${field} must be true or false` };
    } else if (kind === 'type') {
      if (value !== 'user' && value !== 'lead') return { error: 'type must be user or lead' };
    } else {
      if (typeof value !== 'string' || !value.trim() || value.length > 200) return { error: `Enter a value for ${field}` };
      value = value.trim();
    }
    out.push({ field, op, value });
  }
  return { value: out };
}

const DAY = 86_400_000;

function fieldValue(r: ContactRow, field: string): unknown {
  if (field.startsWith('attr.')) return r.attributes[field.slice(5)];
  if (field === 'company') return r.companyId;
  return (r as any)[field];
}

export function matchesFilter(r: ContactRow, f: ContactFilter, defs: CustomAttributeDef[], now = Date.now()): boolean {
  const kind = kindOf(f.field, defs);
  if (!kind) return false;
  if (kind === 'tag') {
    const has = r.tags.some(t => t.toLowerCase() === String(f.value).toLowerCase());
    return f.op === 'has' ? has : !has;
  }
  const v = fieldValue(r, f.field);
  const empty = v === undefined || v === null || v === '';
  if (f.op === 'known') return !empty;
  if (f.op === 'unknown') return empty;
  switch (kind) {
    case 'type': return r.type === f.value;
    case 'bool': return (v === true) === f.value;
    case 'company': return f.op === 'is' ? v === f.value : v !== f.value;
    case 'number': {
      const n = empty ? 0 : Number(v), x = Number(f.value);
      return f.op === 'eq' ? n === x : f.op === 'gt' ? n > x : n < x;
    }
    case 'date': {
      if (empty) return false;
      const t = Date.parse(String(v));
      if (isNaN(t)) return false;
      const cutoff = now - Number(f.value) * DAY;
      return f.op === 'within' ? t >= cutoff : t < cutoff;
    }
    default: {
      const s = empty ? '' : String(v).toLowerCase(), x = String(f.value).toLowerCase();
      switch (f.op) {
        case 'is': return !empty && s === x;
        case 'is_not': return s !== x;
        case 'contains': return s.includes(x);
        case 'not_contains': return !s.includes(x);
        case 'starts_with': return s.startsWith(x);
      }
      return false;
    }
  }
}

export const inBase = (r: ContactRow, base: string) => base === 'users' ? r.type === 'user' : base === 'leads' ? r.type === 'lead' : true;

export const matchesAll = (r: ContactRow, base: string, filters: ContactFilter[], defs: CustomAttributeDef[], now = Date.now()) =>
  inBase(r, base) && filters.every(f => matchesFilter(r, f, defs, now));
