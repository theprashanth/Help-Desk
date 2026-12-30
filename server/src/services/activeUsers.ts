import crypto from 'crypto';
import { RecordRepository } from '../repositories/records';
import { tenantStorage } from '../context/tenant.context';

/**
 * Active users (Analytics › Users), counted as signed-in people open your website or apps: the Messenger
 * checks in on every page load and app open, with the user's id. Nothing is stored per person. Each day is
 * one HyperLogLog sketch (16,384 one-byte counters, about 22 KB saved), which estimates how many different
 * user ids it has seen to within about 1%, whether that's a hundred or 33 million. Days combine exactly,
 * so "last 7 days" counts a person once however many days they came. Kept for 40 days.
 *
 * Changes are saved once a minute, so a restart can lose up to a minute of check-ins.
 */

const P = 14;
const M = 1 << P;          // 16,384 counters
const KEEP_DAYS = 40;
type DayRec = { id: string; day: string; regs: string };
const repo = new RecordRepository<DayRec>('active_users', 'au');

type Day = { regs: Uint8Array; recId?: string; dirty: boolean };
const days = new Map<string, Map<string, Day>>();         // workspace → day (YYYY-MM-DD) → sketch
const loading = new Map<string, Promise<Map<string, Day>>>();

const dayKey = (tz: string, t = Date.now()) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t); }
  catch { return new Date(t).toISOString().slice(0, 10); }
};

function load(ws: string): Promise<Map<string, Day>> {
  const have = days.get(ws);
  if (have) return Promise.resolve(have);
  if (!loading.has(ws)) {
    loading.set(ws, tenantStorage.run(ws, async () => {
      const map = new Map<string, Day>();
      for (const r of await repo.list()) map.set(r.day, { regs: new Uint8Array(Buffer.from(r.regs, 'base64')), recId: r.id, dirty: false });
      days.set(ws, map);
      return map;
    }).finally(() => loading.delete(ws)));
  }
  return loading.get(ws)!;
}

/** Add a hashed id to a sketch: the first 14 bits pick a counter, which keeps the longest run of leading zeros seen. */
function add(regs: Uint8Array, id: string) {
  const h = crypto.createHash('sha1').update(id).digest().readBigUInt64BE(0);
  const idx = Number(h >> BigInt(64 - P));
  const rest = h & ((BigInt(1) << BigInt(64 - P)) - BigInt(1));
  const rank = rest === BigInt(0) ? 64 - P + 1 : 64 - P - rest.toString(2).length + 1;
  if (rank > regs[idx]) { regs[idx] = rank; return true; }
  return false;
}

function estimate(regs: Uint8Array): number {
  let sum = 0, zeros = 0;
  for (let i = 0; i < M; i++) { sum += 2 ** -regs[i]; if (!regs[i]) zeros++; }
  const raw = (0.7213 / (1 + 1.079 / M)) * M * M / sum;
  return Math.round(raw <= 2.5 * M && zeros ? M * Math.log(M / zeros) : raw);
}

let flushTimer: NodeJS.Timeout | null = null;
function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; void flush(); }, 60_000);
  flushTimer.unref?.();
}

export async function flush() {
  for (const [ws, map] of days) {
    await tenantStorage.run(ws, async () => {
      const cutoff = dayKey('UTC', Date.now() - KEEP_DAYS * 86_400_000);
      for (const [day, d] of map) {
        try {
          if (day < cutoff) {
            if (d.recId) await repo.delete(d.recId);
            map.delete(day);
          } else if (d.dirty) {
            d.dirty = false;
            const regs = Buffer.from(d.regs).toString('base64');
            // Updated in place; re-created if its record is gone
            if (!d.recId || !(await repo.update(d.recId, { regs }))) d.recId = (await repo.create({ day, regs })).id;
          }
        } catch (err: any) {
          d.dirty = true;
          console.warn(`[Active users] Save failed: ${err.message}`);
        }
      }
    });
  }
}

/** A signed-in person opened your website or app today. */
export async function markActive(ws: string, tz: string, userId: string) {
  if (!userId) return;
  try {
    const map = await load(ws);
    const key = dayKey(tz);
    let d = map.get(key);
    if (!d) { d = { regs: new Uint8Array(M), dirty: true }; map.set(key, d); }
    if (add(d.regs, userId)) { d.dirty = true; scheduleFlush(); }
    else if (d.dirty) scheduleFlush();
  } catch (err: any) {
    console.warn(`[Active users] ${err.message}`);
  }
}

/** Different signed-in people today, in the last 7 days and in the last 30 days, and the first day counted. */
export async function activeCounts(ws: string, tz: string) {
  const map = await load(ws);
  const union = (n: number) => {
    const out = new Uint8Array(M);
    for (let back = 0; back < n; back++) {
      const d = map.get(dayKey(tz, Date.now() - back * 86_400_000));
      if (d) for (let i = 0; i < M; i++) if (d.regs[i] > out[i]) out[i] = d.regs[i];
    }
    return estimate(out);
  };
  const first = [...map.keys()].sort()[0];
  return { today: union(1), d7: union(7), d30: union(30), since: first || null };
}
