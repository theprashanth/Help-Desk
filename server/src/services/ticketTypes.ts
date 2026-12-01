import crypto from 'crypto';
import { RepositoryFactory } from '../repositories/factory';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { TicketFieldDef, TicketFieldValues, TicketTypeDef } from '../../../shared/src/types';

/*
 * Settings › Tickets › Ticket types: kinds of ticket, each with its own fields (Intercom-style).
 * Stored on the workspace; ticket values live on the ticket (ticketTypeId + ticketFields).
 */

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const FIELD_TYPES: TicketFieldDef['type'][] = ['text', 'longtext', 'number', 'list', 'boolean', 'date'];
const MAX_TYPES = 30, MAX_FIELDS = 30;

export async function ticketTypesOf(workspaceId = getActiveWorkspaceId()): Promise<TicketTypeDef[]> {
  return (await RepositoryFactory.getWorkspaceRepository().findById(workspaceId))?.ticketTypes || [];
}

export async function ticketTypeById(id: unknown): Promise<TicketTypeDef | null> {
  if (typeof id !== 'string' || !id) return null;
  return (await ticketTypesOf()).find(t => t.id === id) || null;
}

/** Validates the whole list from Settings. Keeps ids of existing types; new ones get an id. */
export function cleanTicketTypes(input: unknown, current: TicketTypeDef[]): { value?: TicketTypeDef[]; error?: string } {
  if (!Array.isArray(input) || input.length > MAX_TYPES) return { error: `Ticket types must be a list of up to ${MAX_TYPES}` };
  const out: TicketTypeDef[] = [];
  const names = new Set<string>();
  for (const raw of input as any[]) {
    const name = String(raw?.name || '').trim();
    if (!name || name.length > 60) return { error: 'Every ticket type needs a name of up to 60 characters' };
    if (names.has(name.toLowerCase())) return { error: `There are two ticket types called “${name}”` };
    names.add(name.toLowerCase());
    const id = typeof raw.id === 'string' && current.some(t => t.id === raw.id) ? raw.id : `tt_${crypto.randomBytes(6).toString('hex')}`;
    const description = String(raw.description || '').trim();
    if (description.length > 300) return { error: `“${name}”: the description can be at most 300 characters` };
    const emoji = String(raw.emoji || '').trim().slice(0, 8);
    if (!Array.isArray(raw.fields || []) || (raw.fields || []).length > MAX_FIELDS) return { error: `“${name}”: at most ${MAX_FIELDS} fields` };
    const fields: TicketFieldDef[] = [];
    const keys = new Set<string>();
    for (const f of (raw.fields || []) as any[]) {
      const label = String(f?.label || '').trim();
      const key = String(f?.key || '').trim();
      if (!label || label.length > 60) return { error: `“${name}”: every field needs a label of up to 60 characters` };
      if (!KEY_RE.test(key)) return { error: `“${name}” › “${label}”: the key must start with a letter and use only lowercase letters, digits and _` };
      if (keys.has(key)) return { error: `“${name}”: the key “${key}” is used twice` };
      if (!FIELD_TYPES.includes(f.type)) return { error: `“${name}” › “${label}”: unknown field type` };
      keys.add(key);
      let options: string[] | undefined;
      if (f.type === 'list') {
        options = Array.from(new Set((Array.isArray(f.options) ? f.options : []).map((o: unknown) => String(o).trim().slice(0, 80)).filter(Boolean))).slice(0, 50) as string[];
        if (!options.length) return { error: `“${name}” › “${label}”: add at least one choice` };
      }
      fields.push({ key, label, type: f.type, ...(options ? { options } : {}), ...(f.required ? { required: true } : {}), ...(f.customerVisible ? { customerVisible: true } : {}) });
    }
    out.push({
      id, name, fields,
      ...(emoji ? { emoji } : {}),
      ...(description ? { description } : {}),
      ...(raw.customerCanCreate ? { customerCanCreate: true } : {}),
      ...(raw.archived ? { archived: true } : {}),
    });
  }
  return { value: out };
}

/**
 * Checks field values against a type. `customer`: only customer-visible fields may be set.
 * `checkRequired`: every required field (that this person can fill in) must have a value.
 * null / '' clears a value. Unknown keys are rejected.
 */
export function cleanTicketFields(
  type: TicketTypeDef, input: unknown, current: TicketFieldValues = {},
  opts: { customer?: boolean; checkRequired?: boolean } = {},
): { value?: TicketFieldValues; error?: string } {
  if (input === undefined || input === null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) return { error: 'ticketFields must be an object' };
  const allowed = type.fields.filter(f => !opts.customer || f.customerVisible);
  const out: TicketFieldValues = {};
  // Only keep values of fields the type still has
  for (const [k, v] of Object.entries(current || {})) if (type.fields.some(f => f.key === k)) out[k] = v;
  for (const [key, v] of Object.entries(input as Record<string, unknown>)) {
    const def = allowed.find(f => f.key === key);
    if (!def) return { error: `Unknown field “${key}”` };
    if (v === null || v === undefined || v === '') { delete out[key]; continue; }
    switch (def.type) {
      case 'text':
      case 'longtext': {
        const max = def.type === 'text' ? 300 : 5000;
        if (typeof v !== 'string' || v.trim().length > max) return { error: `${def.label} must be text of up to ${max} characters` };
        if (v.trim()) out[key] = v.trim(); else delete out[key];
        break;
      }
      case 'number': {
        const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
        if (!Number.isFinite(n)) return { error: `${def.label} must be a number` };
        out[key] = n;
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') return { error: `${def.label} must be yes or no` };
        out[key] = v;
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v) || isNaN(Date.parse(v.slice(0, 10)))) return { error: `${def.label} must be a date` };
        out[key] = v.slice(0, 10);
        break;
      case 'list':
        if (typeof v !== 'string' || !(def.options || []).includes(v)) return { error: `${def.label} must be one of: ${(def.options || []).join(', ')}` };
        out[key] = v;
        break;
    }
  }
  if (opts.checkRequired) {
    // A checkbox counts as answered either way; unticked is false
    const missing = allowed.filter(f => f.required && f.type !== 'boolean' && (out[f.key] === undefined || out[f.key] === ''));
    if (missing.length) return { error: `Fill in ${missing.map(f => f.label).join(', ')}` };
  }
  return { value: out };
}

/** What the Messenger may show: types customers can create, with only their customer-visible fields. */
export const customerTicketTypes = (types: TicketTypeDef[]) =>
  types.filter(t => t.customerCanCreate && !t.archived)
    .map(t => ({ id: t.id, name: t.name, ...(t.emoji ? { emoji: t.emoji } : {}), ...(t.description ? { description: t.description } : {}), fields: t.fields.filter(f => f.customerVisible) }));
