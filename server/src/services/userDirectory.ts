import mongoose from 'mongoose';

/**
 * Your own user database (read-only): when a signed-in user opens the Messenger, the help desk looks them up
 * by their user id and takes their phone, name and email from your record, so the page only has to pass
 * the user id (and its user_hash). Configured on the server only, never in the dashboard:
 *
 *   USER_DIRECTORY_URI          mongodb+srv://readonly-user:pass@cluster/your-app-db   (a read-only user is best)
 *   USER_DIRECTORY_APP_ID       the help desk workspace (Messenger App ID) these users belong to
 *   USER_DIRECTORY_COLLECTION   default "users"
 *   USER_DIRECTORY_ID_FIELD     default "_id"       (the user id your page passes as user_id)
 *   USER_DIRECTORY_PHONE_FIELD  default "phone"     (dotted paths work: "profile.mobile")
 *   USER_DIRECTORY_NAME_FIELD   default "name"      (or "firstName lastName" to join two fields)
 *   USER_DIRECTORY_EMAIL_FIELD  default "email"
 *
 * Only identities verified with user_hash are looked up, so a user id typed into a browser can't pull
 * someone's phone number into a chat. Results are cached for 5 minutes.
 */

export type DirectoryUser = { phone?: string; name?: string; email?: string };

const cfg = () => ({
  uri: process.env.USER_DIRECTORY_URI || '',
  appId: process.env.USER_DIRECTORY_APP_ID || '',
  collection: process.env.USER_DIRECTORY_COLLECTION || 'users',
  idField: process.env.USER_DIRECTORY_ID_FIELD || '_id',
  phoneField: process.env.USER_DIRECTORY_PHONE_FIELD || 'phone',
  nameField: process.env.USER_DIRECTORY_NAME_FIELD || 'name',
  emailField: process.env.USER_DIRECTORY_EMAIL_FIELD || 'email',
});

/** Is a user directory set up for this workspace? */
export function directoryEnabledFor(appId?: string): boolean {
  const c = cfg();
  return !!c.uri && !!c.appId && c.appId === appId;
}

let conn: mongoose.Connection | null = null;
let connecting: Promise<mongoose.Connection> | null = null;
async function connection(): Promise<mongoose.Connection> {
  if (conn && conn.readyState === 1) return conn;
  if (!connecting) {
    connecting = mongoose.createConnection(cfg().uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 5 }).asPromise()
      .then(c => { conn = c; return c; })
      .finally(() => { connecting = null; });
  }
  return connecting;
}

/** The value at a dotted path ("profile.mobile"); "firstName lastName" joins several fields with a space. */
export function readField(doc: any, spec: string): string | undefined {
  const one = (path: string) => path.split('.').reduce((v: any, k) => (v == null ? undefined : v[k]), doc);
  const parts = spec.split(/\s+/).filter(Boolean).map(one).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
  return parts.length ? parts.map(String).join(' ').trim() : undefined;
}

/** Ways the user id might be stored: as an ObjectId, a string, or a number. */
export function idCandidates(id: string): unknown[] {
  const out: unknown[] = [id];
  if (/^[0-9a-f]{24}$/i.test(id)) out.unshift(new mongoose.Types.ObjectId(id));
  if (/^\d{1,15}$/.test(id)) out.push(Number(id));
  return out;
}

const cache = new Map<string, { at: number; user: DirectoryUser | null }>();
const TTL = 5 * 60_000;

/** Look a user up in your database. null = not found, not configured, or the database couldn't be reached. */
export async function lookupUser(appId: string | undefined, userId: string): Promise<DirectoryUser | null> {
  if (!directoryEnabledFor(appId) || !userId) return null;
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL) return hit.user;
  const c = cfg();
  try {
    const db = await connection();
    const fields = [c.phoneField, c.emailField, ...c.nameField.split(/\s+/)].filter(Boolean);
    const projection = Object.fromEntries(fields.map(f => [f, 1]));
    const doc = await db.collection(c.collection).findOne({ [c.idField]: { $in: idCandidates(userId) } } as any, { projection });
    const user = doc ? { phone: readField(doc, c.phoneField), name: readField(doc, c.nameField), email: readField(doc, c.emailField) } : null;
    cache.set(userId, { at: Date.now(), user });
    if (cache.size > 5000) cache.delete(cache.keys().next().value!);
    return user;
  } catch (err: any) {
    console.warn(`[User directory] Lookup failed: ${err.message}`);
    return null; // the chat carries on with what the page sent
  }
}

export type FoundUser = DirectoryUser & { userId: string };
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * For teammates starting a conversation (New conversation › Add customer): one person found by their exact
 * user id, email or phone number. Never a partial or name search, so the team can't browse your user base.
 */
export async function findUser(appId: string | undefined, query: string): Promise<FoundUser | null> {
  const q = query.trim().slice(0, 200);
  if (!directoryEnabledFor(appId) || q.length < 3) return null;
  if (/\s/.test(q) && !/^\+?[\d\s()-]{6,20}$/.test(q)) return null; // spaces only in a phone number
  const c = cfg();
  const or: Record<string, unknown>[] = [{ [c.idField]: { $in: idCandidates(q) } }];
  if (q.includes('@') && !/\s/.test(c.emailField)) or.push({ [c.emailField]: { $regex: `^${escapeRe(q)}$`, $options: 'i' } });
  const digits = q.replace(/[\s()-]/g, '');
  if (/^\+?\d{6,15}$/.test(digits) && !/\s/.test(c.phoneField)) {
    const bare = digits.replace(/^\+/, '');
    or.push({ [c.phoneField]: { $in: [digits, bare, `+${bare}`, Number(bare)] } });
  }
  try {
    const db = await connection();
    const fields = [c.idField, c.phoneField, c.emailField, ...c.nameField.split(/\s+/)].filter(Boolean);
    const doc = await db.collection(c.collection).findOne({ $or: or } as any, { projection: Object.fromEntries(fields.map(f => [f, 1])) });
    if (!doc) return null;
    const userId = readField(doc, c.idField);
    if (!userId) return null;
    return { userId, phone: readField(doc, c.phoneField), name: readField(doc, c.nameField), email: readField(doc, c.emailField) };
  } catch (err: any) {
    console.warn(`[User directory] Search failed: ${err.message}`);
    return null;
  }
}

/** For Settings › Security: what's configured (never the connection string). */
export function directoryStatus(appId?: string) {
  const c = cfg();
  if (!directoryEnabledFor(appId)) return { enabled: false };
  return { enabled: true, collection: c.collection, idField: c.idField, phoneField: c.phoneField, nameField: c.nameField, emailField: c.emailField };
}

/**
 * Analytics › Users: counts straight from your user database (nothing is copied into the help desk).
 *
 *   USER_DIRECTORY_SIGNUP_FIELD  default "created_at"  (when the user signed up)
 *
 * Active users aren't read from here (services/activeUsers counts them as the Messenger checks in).
 *
 * Dates may be stored as dates, ISO strings, or unix seconds / milliseconds: one record is read to see which.
 * Every count is a range count, so it must use an index. When the sign-up field has none (and nobody can add
 * one), users are counted by `_id` instead: MongoDB always indexes it, and an ObjectId carries the moment the
 * record was created, which is the sign-up for users created when they register. Cached for 5 minutes.
 */
export type UserCounts = {
  enabled: true;
  total: number;
  joined: { today: number; d7: number; d30: number };
  daily: { date: string; count: number }[];     // last 30 days, oldest first, in the given time zone
  signupField: string;
  updatedAt: string;
} | { enabled: false } | { enabled: true; error: string };

const countsCache = new Map<string, { at: number; value: UserCounts }>();

/** Midnight, in a time zone, of the day `back` days before today. */
function zonedDayStarts(tz: string, days: number, now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const parts = (t: number) => Object.fromEntries(fmt.formatToParts(new Date(t)).map(p => [p.type, Number(p.value)])) as Record<string, number>;
  const offset = (t: number) => { const p = parts(t); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000; };
  const today = parts(now);
  const starts: { key: string; at: number }[] = [];
  for (let back = days - 1; back >= -1; back--) {
    const u = new Date(Date.UTC(today.year, today.month - 1, today.day - back));
    const guess = u.getTime();
    let at = guess - offset(guess);
    at = guess - offset(at);
    starts.push({ key: u.toISOString().slice(0, 10), at });
  }
  return starts; // days + 1 entries: the last one is tomorrow's midnight (the end of today)
}

/** A point in time written the way the field stores it. */
function asStored(sample: unknown, t: number): unknown {
  if (sample instanceof mongoose.Types.ObjectId) return mongoose.Types.ObjectId.createFromTime(Math.floor(t / 1000));
  if (sample instanceof Date) return new Date(t);
  if (typeof sample === 'number') return sample > 1e11 ? t : Math.floor(t / 1000);
  if (typeof sample === 'string') return new Date(t).toISOString();
  return new Date(t);
}

export async function userCounts(appId: string | undefined, tz: string): Promise<UserCounts> {
  if (!directoryEnabledFor(appId)) return { enabled: false };
  const c = cfg();
  const signupField = process.env.USER_DIRECTORY_SIGNUP_FIELD || 'created_at';
  const key = `${tz}|${signupField}`;
  const hit = countsCache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  try {
    const col = (await connection()).collection(c.collection);
    const raw = (doc: any, path: string) => path.split('.').reduce((v: any, k) => (v == null ? undefined : v[k]), doc);
    const sampleOf = async (field: string) => {
      const doc = await col.findOne({ [field]: { $exists: true, $ne: null } } as any, { projection: { [field]: 1 }, maxTimeMS: 20_000 });
      return doc ? raw(doc, field) : undefined;
    };
    // Count by the sign-up field if it's indexed, else by an ObjectId _id (always indexed)
    const indexed = await col.indexes().then(list => list.some(ix => Object.keys(ix.key || {})[0] === signupField), () => false);
    let field = signupField;
    let signupSample: unknown;
    if (indexed) {
      signupSample = await sampleOf(signupField);
      if (signupSample === undefined) return { enabled: true, error: `No user record has a "${signupField}" field.` };
    } else {
      const idSample = (await col.findOne({}, { projection: { _id: 1 }, maxTimeMS: 20_000 }))?._id;
      if (!(idSample instanceof mongoose.Types.ObjectId)) {
        return { enabled: true, error: `Counting sign-ups needs an index on "${signupField}" in your user database.` };
      }
      field = '_id';
      signupSample = idSample;
    }

    const starts = zonedDayStarts(tz, 30);
    const between = (field: string, sample: unknown, from: number, to?: number) =>
      col.countDocuments({ [field]: { $gte: asStored(sample, from), ...(to ? { $lt: asStored(sample, to) } : {}) } } as any, { maxTimeMS: 20_000 });
    const [total, daily] = await Promise.all([
      col.estimatedDocumentCount(),
      Promise.all(starts.slice(0, -1).map((s, i) => between(field, signupSample, s.at, starts[i + 1].at))),
    ]);
    const sum = (n: number) => daily.slice(-n).reduce((a, b) => a + b, 0);
    const value: UserCounts = {
      enabled: true,
      total,
      joined: { today: daily[daily.length - 1], d7: sum(7), d30: sum(30) },
      daily: starts.slice(0, -1).map((s, i) => ({ date: s.key, count: daily[i] })),
      signupField: field,
      updatedAt: new Date().toISOString(),
    };
    countsCache.set(key, { at: Date.now(), value });
    if (countsCache.size > 50) countsCache.delete(countsCache.keys().next().value!);
    return value;
  } catch (err: any) {
    console.warn(`[User directory] Counts failed: ${err.message}`);
    return { enabled: true, error: `Your user database could not be reached or took too long. Check that "${signupField}" has an index.` };
  }
}
