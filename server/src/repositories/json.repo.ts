import { jwtSecret } from '../env';
import { previewText } from '../services/previewText';
import fs from 'fs/promises';
import { AsyncLocalStorage } from 'async_hooks';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { 
  Agent, Customer, Conversation, Message, SavedReply, Tag, AgentSettings, Workspace 
} from '../../../shared/src/types';
import { 
  IUserRepository, ICustomerRepository, IConversationRepository, 
  IMessageRepository, ISavedReplyRepository, ITagRepository, ISettingsRepository, IWorkspaceRepository 
} from './interfaces';

import { getActiveWorkspaceId } from '../context/tenant.context';
import { nextTicketNumber, migrateLegacyText, hasLegacyTicketText } from '../services/ticketNumbers';
import { generateAppId } from '../services/appId';
import { InboxPage, InboxQuery, isSpoken, lastMessageFields, matchesInbox, pageOf } from '../services/inboxQuery';
import type { CountFields } from './interfaces';

const DATA_DIR = path.resolve(process.cwd(), '.data');

/**
 * One-time rename of legacy "TICKET-1130" ids to "#41130" across conversations and messages
 * (ticket numbers, merge references, snippets). Safe to run on every start: it only touches legacy text.
 */
export async function migrateJsonTicketNumbers(): Promise<number> {
  return transaction(async () => {
    let changed = 0;
    for (const file of ['conversations.json', 'messages.json']) {
      const data = await readJson<any[]>(file, []);
      const text = JSON.stringify(data);
      if (!hasLegacyTicketText(text)) continue;
      await writeJson(file, JSON.parse(migrateLegacyText(text)));
      changed++;
    }
    if (changed) console.log('[Migration] Renamed TICKET-xxxx ids to #number style in local JSON storage');
    return changed;
  });
}

async function ensureDataDir() {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
  } catch (err) {
    // Ignore if exists
  }
}

const fileLocks: Record<string, Promise<any>> = {};

/**
 * Read-modify-write transactions. Every repository method that writes runs inside one, so two
 * requests can't both read a file and then overwrite each other's change (lost updates, e.g. a
 * "seen" receipt wiping out the chat-flow bot's new position). Re-entrant: nested repository calls
 * inside a transaction (a message create that also updates its conversation) just run.
 */
const inTransaction = new AsyncLocalStorage<boolean>();
let transactionChain: Promise<unknown> = Promise.resolve();
export function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (inTransaction.getStore()) return fn();
  const run = transactionChain.then(() => inTransaction.run(true, fn));
  transactionChain = run.catch(() => {});
  return run;
}

async function lockFile<T>(filename: string, operation: () => Promise<T>): Promise<T> {
  const currentLock = fileLocks[filename] || Promise.resolve();
  
  const nextLock = currentLock.then(async () => {
    return await operation();
  });
  
  fileLocks[filename] = nextLock.catch(() => {}); // prevent lock breaking on errors
  return nextLock;
}

export async function readJson<T>(filename: string, defaultValue: T): Promise<T> {
  return lockFile(filename, async () => {
    await ensureDataDir();
    const filePath = path.join(DATA_DIR, filename);
    try {
      const data = await fs.readFile(filePath, 'utf-8');
      if (!data.trim()) {
        throw new Error('Empty file content');
      }
      return JSON.parse(data) as T;
    } catch (err: any) {
      if (err.code === 'ENOENT' || err.message === 'Empty file content' || err instanceof SyntaxError) {
        const filePathWrite = path.join(DATA_DIR, filename);
        await fs.writeFile(filePathWrite, JSON.stringify(defaultValue, null, 2), 'utf-8');
        return defaultValue;
      }
      console.error(`[Database Error] Failed to read ${filename}:`, err);
      return defaultValue;
    }
  });
}

export async function writeJson<T>(filename: string, data: T): Promise<void> {
  return lockFile(filename, async () => {
    await ensureDataDir();
    const filePath = path.join(DATA_DIR, filename);
    await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
  });
}

// JSON User Repository
export class JsonUserRepository implements IUserRepository {
  private file = 'users.json';

  async findById(id: string): Promise<Agent | null> {
    const users = await readJson<any[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    const user = users.find(u => u.id === id && u.workspaceId === workspaceId);
    if (!user) return null;
    const { passwordHash, ...rest } = user;
    return rest as Agent;
  }

  async findByEmail(email: string): Promise<Agent | null> {
    const users = await readJson<any[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase() && u.workspaceId === workspaceId);
    if (!user) return null;
    const { passwordHash, ...rest } = user;
    return rest as Agent;
  }

  async emailInUse(email: string): Promise<boolean> {
    const users = await readJson<any[]>(this.file, []);
    return users.some(u => String(u.email).toLowerCase() === email.toLowerCase());
  }

  async verifyPassword(email: string, passwordPlain: string): Promise<{ agent: Agent; token: string } | null> {
    const users = await readJson<any[]>(this.file, []);
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user) return null;
    const isMatch = await bcrypt.compare(passwordPlain, user.passwordHash);
    if (!isMatch) return null;

    const { passwordHash, ...rest } = user;
    const agent = rest as Agent;
    
    const token = jwt.sign(
      { id: agent.id, email: agent.email, role: agent.role, workspaceId: agent.workspaceId },
      jwtSecret(),
      { expiresIn: '7d' }
    );
    return { agent, token };
  }

  async create(agentData: Omit<Agent, 'id'> & { passwordPlain: string }): Promise<Agent> {
    return transaction(async () => {
      const users = await readJson<any[]>(this.file, []);
      const passwordHash = await bcrypt.hash(agentData.passwordPlain, 10);
      const newAgent = {
        id: `agent_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        workspaceId: getActiveWorkspaceId(),
        createdAt: new Date().toISOString(),
        email: agentData.email,
        name: agentData.name,
        avatar: agentData.avatar,
        role: agentData.role,
        status: agentData.status,
        lastSeen: agentData.lastSeen || new Date().toISOString(),
        passwordHash
      };
      users.push(newAgent);
      await writeJson(this.file, users);
    
      const { passwordHash: _, ...rest } = newAgent;
      return rest as Agent;
    });
  }

  async update(id: string, updateData: Partial<Agent>): Promise<Agent | null> {
    return transaction(async () => {
      const users = await readJson<any[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = users.findIndex(u => u.id === id && u.workspaceId === workspaceId);
      if (idx === -1) return null;
    
      users[idx] = { ...users[idx], ...updateData };
      await writeJson(this.file, users);
    
      const { passwordHash, ...rest } = users[idx];
      return rest as Agent;
    });
  }

  async changePassword(id: string, currentPlain: string, newPlain: string, changedAt: string): Promise<Agent | null> {
    return transaction(async () => {
      const users = await readJson<any[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = users.findIndex(u => u.id === id && u.workspaceId === workspaceId);
      if (idx === -1 || !(await bcrypt.compare(currentPlain, users[idx].passwordHash))) return null;
      users[idx] = { ...users[idx], passwordHash: await bcrypt.hash(newPlain, 10), passwordChangedAt: changedAt };
      await writeJson(this.file, users);
      const { passwordHash, ...rest } = users[idx];
      return rest as Agent;
    });
  }

  async findAll(): Promise<Agent[]> {
    const users = await readJson<any[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return users
      .filter(u => u.workspaceId === workspaceId)
      .map(u => {
        const { passwordHash, ...rest } = u;
        return rest as Agent;
      });
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const users = await readJson<any[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const kept = users.filter(u => !(u.id === id && u.workspaceId === workspaceId));
      if (kept.length === users.length) return false;
      await writeJson(this.file, kept);
      return true;
    });
  }
}

// JSON Customer Repository
export class JsonCustomerRepository implements ICustomerRepository {
  private file = 'customers.json';

  async findById(id: string): Promise<Customer | null> {
    const customers = await readJson<Customer[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return customers.find(c => c.id === id && c.workspaceId === workspaceId) || null;
  }

  async findByExternalId(externalId: string): Promise<Customer | null> {
    const customers = await readJson<Customer[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return customers.find(c => c.externalId === externalId && c.workspaceId === workspaceId) || null;
  }

  async findOrCreate(id: string, defaultData: Omit<Customer, 'id'>): Promise<Customer> {
    return transaction(async () => {
      const customers = await readJson<Customer[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      let customer = customers.find(c => c.id === id && c.workspaceId === workspaceId);
      if (!customer) {
        customer = {
          id,
          workspaceId,
          ...(defaultData.externalId ? { externalId: defaultData.externalId } : {}),
          name: defaultData.name,
          email: defaultData.email,
          phone: defaultData.phone,
          session: {
            ...defaultData.session,
            firstSeen: defaultData.session.firstSeen || new Date().toISOString(),
            lastSeen: defaultData.session.lastSeen || new Date().toISOString(),
          },
          tags: defaultData.tags || [],
          notes: defaultData.notes || []
        };
        customers.push(customer);
        await writeJson(this.file, customers);
      }
      return customer;
    });
  }

  async create(customer: Customer): Promise<Customer> {
    return transaction(async () => {
      const customers = await readJson<Customer[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const filtered = customers.filter(c => !(c.id === customer.id && c.workspaceId === workspaceId));
      const newCustomer = {
        ...customer,
        workspaceId,
        session: {
          ...customer.session,
          firstSeen: customer.session.firstSeen || new Date().toISOString(),
          lastSeen: customer.session.lastSeen || new Date().toISOString(),
        }
      };
      filtered.push(newCustomer);
      await writeJson(this.file, filtered);
      return newCustomer;
    });
  }

  async update(id: string, updateData: Partial<Customer>): Promise<Customer | null> {
    return transaction(async () => {
      const customers = await readJson<Customer[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = customers.findIndex(c => c.id === id && c.workspaceId === workspaceId);
      if (idx === -1) return null;

      const current = customers[idx];
      const session = updateData.session ? { ...current.session, ...updateData.session } : current.session;
    
      customers[idx] = {
        ...current,
        ...updateData,
        session
      };
    
      await writeJson(this.file, customers);
      return customers[idx];
    });
  }

  async findAll(): Promise<Customer[]> {
    const customers = await readJson<Customer[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return customers.filter(c => c.workspaceId === workspaceId);
  }

  async count(): Promise<number> {
    return (await this.findAll()).length;
  }

  async findByIds(ids: string[]): Promise<Customer[]> {
    const want = new Set(ids);
    return (await this.findAll()).filter(c => want.has(c.id));
  }

  async findByCompany(companyId: string): Promise<Customer[]> {
    return (await this.findAll()).filter(c => c.companyId === companyId);
  }

  async findIdsMatchingAny(words: string[]): Promise<string[]> {
    const ws = words.map(w => w.toLowerCase());
    return (await this.findAll()).filter(c => [c.name, c.email, c.phone, c.id, c.externalId, ...(c.tags || [])]
      .some(v => typeof v === 'string' && ws.some(w => v.toLowerCase().includes(w)))).map(c => c.id);
  }

  async findByEmail(email: string): Promise<Customer | null> {
    const e = (email || '').trim().toLowerCase();
    return e ? (await this.findAll()).find(c => (c.email || '').toLowerCase() === e) || null : null;
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const customers = await readJson<Customer[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const rest = customers.filter(c => !(c.id === id && c.workspaceId === workspaceId));
      if (rest.length === customers.length) return false;
      await writeJson(this.file, rest);
      return true;
    });
  }
}

// JSON Conversation Repository
export class JsonConversationRepository implements IConversationRepository {
  private file = 'conversations.json';

  async findById(id: string): Promise<Conversation | null> {
    const list = await this.findAll();
    return list.find(c => c.id === id) || null;
  }

  async findByTicketNumber(ticketNumber: string): Promise<Conversation | null> {
    const list = await this.findAll();
    return list.find(c => c.ticketNumber === ticketNumber) || null;
  }

  async create(conv: Omit<Conversation, 'id' | 'ticketNumber' | 'createdAt' | 'updatedAt'>): Promise<Conversation> {
    return transaction(async () => {
      const rawConversations = await readJson<any[]>(this.file, []);
      const ticketNumber = nextTicketNumber(rawConversations.map(c => c.ticketNumber));
      // Conversation IDs are 15-digit numbers (e.g. 215476903761458), unique across every workspace
      const taken = new Set(rawConversations.map(c => c.id));
      let id = '';
      do { id = String(100_000_000_000_000 + Math.floor(Math.random() * 900_000_000_000_000)); } while (taken.has(id));
      const now = new Date().toISOString();
      const workspaceId = getActiveWorkspaceId();
    
      const newConvRaw = {
        id,
        workspaceId,
        ticketNumber,
        customerId: conv.customer.id,
        assignedAgentId: conv.assignedAgentId,
        status: conv.status,
        priority: conv.priority,
        category: conv.category,
        lastMessageSnippet: conv.lastMessageSnippet || '',
        unreadCountAgent: conv.unreadCountAgent || 0,
        unreadCountCustomer: conv.unreadCountCustomer || 0,
        starred: conv.starred || false,
        snoozedUntil: conv.snoozedUntil || null,
        reopenedAt: conv.reopenedAt || null,
        ticketSubmitted: !!conv.ticketSubmitted,
        customerSnippet: conv.customerSnippet,
        tags: conv.tags || [],
        kind: conv.kind || 'conversation',
        title: conv.title,
        description: conv.description,
        createdByAgentId: conv.createdByAgentId,
        attributes: conv.attributes || {},
        ticketTypeId: conv.ticketTypeId,
        brandId: conv.brandId,
        ticketFields: conv.ticketFields,
        sharing: conv.sharing || 'shared',
        bot: conv.bot,
        teamId: conv.teamId,
        channel: conv.channel,
        email: conv.email,
        aiAgent: conv.aiAgent,
        createdAt: now,
        updatedAt: now
      };
      rawConversations.push(newConvRaw);
      await writeJson(this.file, rawConversations);
    
      return {
        ...conv,
        id,
        workspaceId,
        ticketNumber,
        createdAt: now,
        updatedAt: now
      } as Conversation;
    });
  }

  async update(id: string, updateData: Partial<Conversation>, opts?: { touch?: boolean }): Promise<Conversation | null> {
    return transaction(async () => {
      const rawConversations = await readJson<any[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = rawConversations.findIndex(c => c.id === id && c.workspaceId === workspaceId);
      if (idx === -1) return null;

      const current = rawConversations[idx];
      const cleanUpdates: any = { ...updateData };
      if (updateData.customer) {
        cleanUpdates.customerId = updateData.customer.id;
        delete cleanUpdates.customer;
      }
      // Any state change ends "Reopened" (back in Open while the state stayed Resolved/Closed)
      if (updateData.status !== undefined && !('reopenedAt' in updateData)) cleanUpdates.reopenedAt = null;
      // Leaving Open (waiting, resolved, closed…) ends "Submitted"
      if (updateData.status !== undefined && updateData.status !== 'open' && !('ticketSubmitted' in updateData)) cleanUpdates.ticketSubmitted = false;
    
      rawConversations[idx] = {
        ...current,
        ...cleanUpdates,
        updatedAt: opts?.touch === false ? current.updatedAt : new Date().toISOString()
      };
    
      await writeJson(this.file, rawConversations);
      return await this.findById(id);
    });
  }

  async findAll(): Promise<Conversation[]> {
    const rawConvs = await readJson<any[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    const filteredRaw = rawConvs.filter(c => c.workspaceId === workspaceId);
    const customers = new Map((await readJson<Customer[]>('customers.json', [])).filter(c => c.workspaceId === workspaceId).map(c => [c.id, c]));
    
    const list: Conversation[] = [];
    for (const raw of filteredRaw) {
      const customer = customers.get(raw.customerId) || {
        id: raw.customerId,
        workspaceId,
        name: 'Unknown User',
        session: {},
        tags: [],
        notes: []
      };
      
      list.push({
        id: raw.id,
        workspaceId,
        ticketNumber: raw.ticketNumber,
        customer: customer as Customer,
        assignedAgentId: raw.assignedAgentId,
        status: raw.status,
        priority: raw.priority,
        category: raw.category,
        lastMessageSnippet: raw.lastMessageSnippet,
        unreadCountAgent: raw.unreadCountAgent,
        unreadCountCustomer: raw.unreadCountCustomer,
        starred: raw.starred || false,
        snoozedUntil: raw.snoozedUntil || null,
        reopenedAt: raw.reopenedAt || null,
        ticketSubmitted: !!raw.ticketSubmitted,
        customerSnippet: raw.customerSnippet,
        tags: raw.tags || [],
        kind: raw.kind || 'conversation',
        title: raw.title,
        description: raw.description,
        createdByAgentId: raw.createdByAgentId,
        attributes: raw.attributes || {},
        ticketTypeId: raw.ticketTypeId || undefined,
        brandId: raw.brandId || undefined,
        ticketFields: raw.ticketFields || undefined,
        sharing: raw.sharing || 'shared',
        bot: raw.bot || undefined,
        mergedInto: raw.mergedInto || undefined,
        importedFrom: raw.importedFrom || undefined,
        rating: raw.rating || undefined,
        csatRequestedAt: raw.csatRequestedAt || undefined,
        sla: raw.sla || undefined,
        teamId: raw.teamId || undefined,
        channel: raw.channel || undefined,
        email: raw.email || undefined,
        language: raw.language || undefined,
        linkedIssueId: raw.linkedIssueId || undefined,
        participants: raw.participants?.length ? raw.participants : undefined,
        participantThreadIds: raw.participantThreadIds?.length ? raw.participantThreadIds : undefined,
        publicNotice: raw.publicNotice || undefined,
        aiAgent: raw.aiAgent || undefined,
        lastMessageAt: raw.lastMessageAt || undefined,
        lastMessageFrom: raw.lastMessageFrom || undefined,
        lastMessageBy: raw.lastMessageBy || undefined,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt
      });
    }
    
    // Sort descending by updatedAt
    return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const rawConversations = await readJson<any[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const filtered = rawConversations.filter(c => !(c.id === id && c.workspaceId === workspaceId));
      if (rawConversations.length === filtered.length) return false;
      await writeJson(this.file, filtered);
      return true;
    });
  }

  async query(q: InboxQuery, page: InboxPage = {}): Promise<Conversation[]> {
    const now = Date.now();
    return pageOf((await this.findAll()).filter(c => matchesInbox(c, q, now)), page, now);
  }

  async count(q: InboxQuery): Promise<number> {
    const now = Date.now();
    return (await this.findAll()).filter(c => matchesInbox(c, q, now)).length;
  }

  async countFields(q: InboxQuery): Promise<CountFields[]> {
    return this.query(q);
  }

  async findByEmailThread(messageIds: string[]): Promise<Conversation[]> {
    const ids = new Set(messageIds.filter(Boolean));
    if (!ids.size) return [];
    return (await this.findAll()).filter(c => [...(c.email?.threadIds || []), ...(c.participantThreadIds || [])].some(id => ids.has(id)));
  }

  async countLinkedToIssues(issueIds: string[]): Promise<Record<string, number>> {
    const want = new Set(issueIds), out: Record<string, number> = {};
    for (const c of await this.findAll()) if (c.linkedIssueId && want.has(c.linkedIssueId) && !c.mergedInto) out[c.linkedIssueId] = (out[c.linkedIssueId] || 0) + 1;
    return out;
  }

  async statsByCustomer(customerIds?: string[], opts: { includeIssues?: boolean; includeMerged?: boolean } = {}): Promise<Record<string, { n: number; open: number; last?: string }>> {
    const want = customerIds ? new Set(customerIds) : null, out: Record<string, { n: number; open: number; last?: string }> = {};
    for (const c of await this.findAll()) {
      if ((c.kind === 'issue' && !opts.includeIssues) || (c.mergedInto && !opts.includeMerged) || (want && !want.has(c.customer.id))) continue;
      const s = out[c.customer.id] || (out[c.customer.id] = { n: 0, open: 0 });
      s.n++;
      if (c.status === 'open' || c.status === 'waiting') s.open++;
      if (!s.last || c.updatedAt > s.last) s.last = c.updatedAt;
    }
    return out;
  }

  async usedTicketTypeIds(): Promise<string[]> {
    return Array.from(new Set((await this.findAll()).map(c => c.ticketTypeId).filter(Boolean) as string[]));
  }

  async backfillLastMessages(): Promise<number> {
    return transaction(async () => {
      const convs = await readJson<any[]>(this.file, []);
      const todo = convs.filter(c => !('lastMessageAt' in c));
      if (!todo.length) return 0;
      const latest = new Map<string, Message>();
      for (const m of await readJson<Message[]>('messages.json', [])) {
        if (!isSpoken(m)) continue;
        const cur = latest.get(m.conversationId);
        if (!cur || m.createdAt >= cur.createdAt) latest.set(m.conversationId, m);
      }
      for (const c of todo) Object.assign(c, lastMessageFields(latest.get(c.id) || null));
      await writeJson(this.file, convs);
      return todo.length;
    });
  }
}

// JSON Message Repository
export class JsonMessageRepository implements IMessageRepository {
  private file = 'messages.json';

  async findById(id: string): Promise<Message | null> {
    const messages = await readJson<Message[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return messages.find(m => m.id === id && m.workspaceId === workspaceId) || null;
  }

  async findByConversationId(conversationId: string, limit = 50, skip = 0): Promise<Message[]> {
    const messages = await readJson<Message[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    const filtered = messages.filter(m => m.conversationId === conversationId && m.workspaceId === workspaceId);
    // Sort ascending by creation time
    const sorted = filtered.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    return sorted.slice(skip, skip + limit);
  }

  async findAll(): Promise<Message[]> {
    const workspaceId = getActiveWorkspaceId();
    return (await readJson<Message[]>(this.file, []))
      .filter(m => m.workspaceId === workspaceId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  async create(msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    return transaction(async () => {
      const messages = await readJson<Message[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const newMsg: Message = {
        ...msg,
        workspaceId,
        id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        createdAt: new Date().toISOString()
      };
      messages.push(newMsg);
      await writeJson(this.file, messages);

      // Update conversation snippet
      let snippet = previewText(msg.content);
      if (msg.attachments && msg.attachments.length > 0) {
        snippet = snippet ? `${snippet} (Attachment)` : 'Sent an attachment';
      }
      if (!snippet && Array.isArray(msg.metadata?.articles) && msg.metadata!.articles.length) snippet = `Shared an article: ${msg.metadata!.articles[0].title}`;
      if (msg.isInternalNote) {
        snippet = `[Note] ${snippet}`;
      }

      const conversations = await readJson<any[]>('conversations.json', []);
      const idx = conversations.findIndex(c => c.id === msg.conversationId && c.workspaceId === workspaceId);
      // Conversation events (system) don't change the preview or last-activity time
      if (idx !== -1 && msg.sender.type !== 'system' && msg.metadata?.type !== 'auto_reply') {
        conversations[idx].lastMessageSnippet = snippet;
        conversations[idx].updatedAt = new Date().toISOString();
      }
      // Someone said something: the list's order and its "who wrote last" follow it
      if (idx !== -1 && isSpoken(newMsg)) Object.assign(conversations[idx], lastMessageFields(newMsg));
      if (idx !== -1) await writeJson('conversations.json', conversations);

      return newMsg;
    });
  }

  async update(id: string, updateData: Partial<Message>): Promise<Message | null> {
    return transaction(async () => {
      const messages = await readJson<Message[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = messages.findIndex(m => m.id === id && m.workspaceId === workspaceId);
      if (idx === -1) return null;

      messages[idx] = { ...messages[idx], ...updateData };
      await writeJson(this.file, messages);
      return messages[idx];
    });
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const messages = await readJson<Message[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const gone = messages.find(m => m.id === id && m.workspaceId === workspaceId);
      const filtered = messages.filter(m => !(m.id === id && m.workspaceId === workspaceId));
      if (!gone) return false;
      await writeJson(this.file, filtered);
      // A spoken message went: "who wrote last" from what's left
      if (isSpoken(gone)) {
        const conversations = await readJson<any[]>('conversations.json', []);
        const conv = conversations.find(c => c.id === gone.conversationId && c.workspaceId === workspaceId);
        if (conv) {
          const left = filtered.filter(m => m.conversationId === gone.conversationId && m.workspaceId === workspaceId && isSpoken(m)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          Object.assign(conv, lastMessageFields(left[left.length - 1] || null));
          await writeJson('conversations.json', conversations);
        }
      }
      return true;
    });
  }

  async searchByTerms(terms: string[], limit = 5000): Promise<Message[]> {
    const messages = await readJson<Message[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    const needles = terms.map(t => t.toLowerCase()).filter(Boolean);
    if (needles.length === 0) return [];
    const out: Message[] = [];
    for (const m of messages) {
      if (m.workspaceId !== workspaceId || m.sender?.type === 'system') continue;
      const hay = [m.content || '', ...(m.attachments || []).map(a => a.name), ...(m.tags || [])].join(' ').toLowerCase();
      if (needles.some(n => hay.includes(n))) {
        out.push(m);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  async deleteByConversationId(conversationId: string): Promise<number> {
    return transaction(async () => {
      const messages = await readJson<Message[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const kept = messages.filter(m => !(m.conversationId === conversationId && m.workspaceId === workspaceId));
      if (kept.length !== messages.length) await writeJson(this.file, kept);
      return messages.length - kept.length;
    });
  }

  async markConversationSeen(conversationId: string, role: 'customer' | 'agent'): Promise<void> {
    return transaction(async () => {
      const messages = await readJson<Message[]>(this.file, []);
      const now = new Date().toISOString();
      const workspaceId = getActiveWorkspaceId();
    
      let updated = false;
      for (const m of messages) {
        if (m.conversationId === conversationId && m.workspaceId === workspaceId) {
          if (role === 'agent' && m.sender.type === 'customer' && !m.seen) {
            m.seen = true;
            m.seenAt = now;
            updated = true;
          } else if (role === 'customer' && m.sender.type === 'agent' && !m.isInternalNote && !m.seen) {
            m.seen = true;
            m.seenAt = now;
            updated = true;
          }
        }
      }

      if (updated) {
        await writeJson(this.file, messages);
      }

      // Reset unread count
      const conversations = await readJson<any[]>('conversations.json', []);
      const idx = conversations.findIndex(c => c.id === conversationId && c.workspaceId === workspaceId);
      if (idx !== -1) {
        if (role === 'agent') {
          conversations[idx].unreadCountAgent = 0;
        } else {
          conversations[idx].unreadCountCustomer = 0;
        }
        await writeJson('conversations.json', conversations);
      }
    });
  }

  async countMessages(conversationId: string): Promise<number> {
    const messages = await readJson<Message[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return messages.filter(m => m.conversationId === conversationId && m.workspaceId === workspaceId).length;
  }
  async findByConversationIds(conversationIds: string[]): Promise<Message[]> {
    const ids = new Set(conversationIds);
    return (await this.findAll()).filter(m => ids.has(m.conversationId));
  }

  async findMentions(agentId: string): Promise<Message[]> {
    return (await this.findAll()).filter(m => m.isInternalNote && Array.isArray(m.metadata?.mentions) && m.metadata!.mentions.includes(agentId));
  }

  async findBetween(fromIso?: string, toIso?: string): Promise<Message[]> {
    return (await this.findAll()).filter(m => (!fromIso || m.createdAt >= fromIso) && (!toIso || m.createdAt <= toIso));
  }

  async conversationIdsWithMessagesSince(iso: string): Promise<string[]> {
    return Array.from(new Set((await this.findAll()).filter(m => m.createdAt >= iso).map(m => m.conversationId)));
  }

  async findTeamRepliesBetween(fromIso: string, toIso: string): Promise<Message[]> {
    return (await this.findAll()).filter(m => m.sender.type === 'agent' && !m.isInternalNote && m.createdAt >= fromIso && m.createdAt <= toIso);
  }

}

// JSON Saved Reply Repository
export class JsonSavedReplyRepository implements ISavedReplyRepository {
  private file = 'saved_replies.json';

  async findAll(): Promise<SavedReply[]> {
    const list = await readJson<SavedReply[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return list.filter(r => r.workspaceId === workspaceId);
  }

  async findByTrigger(trigger: string): Promise<SavedReply | null> {
    const list = await this.findAll();
    return list.find(r => r.trigger.toLowerCase() === trigger.toLowerCase()) || null;
  }

  async create(reply: Omit<SavedReply, 'id'>): Promise<SavedReply> {
    return transaction(async () => {
      const replies = await readJson<SavedReply[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const newReply: SavedReply = {
        id: `reply_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        workspaceId,
        trigger: reply.trigger,
        title: reply.title,
        content: reply.content,
        ...(reply.actions ? { actions: reply.actions } : {}),
        creator: reply.creator,
        createdAt: new Date().toISOString(),
        availableFor: reply.availableFor || 'everyone',
        availableWhen: reply.availableWhen || ['starting_conversations', 'replying', 'adding_notes']
      };
      replies.push(newReply);
      await writeJson(this.file, replies);
      return newReply;
    });
  }

  async update(id: string, reply: Partial<SavedReply>): Promise<SavedReply | null> {
    return transaction(async () => {
      const replies = await this.findAll();
      const idx = replies.findIndex(r => r.id === id);
      if (idx === -1) return null;

      replies[idx] = { ...replies[idx], ...reply };
      await writeJson(this.file, replies);
      return replies[idx];
    });
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const replies = await this.findAll();
      const filtered = replies.filter(r => r.id !== id);
      if (replies.length === filtered.length) return false;
      await writeJson(this.file, filtered);
      return true;
    });
  }
}

// JSON Tag Repository
export class JsonTagRepository implements ITagRepository {
  private file = 'tags.json';

  async findAll(): Promise<Tag[]> {
    const list = await readJson<Tag[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return list.filter(t => t.workspaceId === workspaceId);
  }

  async findByName(name: string): Promise<Tag | null> {
    const list = await this.findAll();
    return list.find(t => t.name.toLowerCase() === name.toLowerCase()) || null;
  }

  async create(tag: Omit<Tag, 'id'>): Promise<Tag> {
    return transaction(async () => {
      const tags = await readJson<Tag[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const newTag: Tag = {
        id: `tag_${Date.now()}`,
        workspaceId,
        name: tag.name,
        color: tag.color
      };
      tags.push(newTag);
      await writeJson(this.file, tags);
      return newTag;
    });
  }

  async delete(id: string): Promise<boolean> {
    return transaction(async () => {
      const tags = await this.findAll();
      const filtered = tags.filter(t => t.id !== id);
      if (tags.length === filtered.length) return false;
      await writeJson(this.file, filtered);
      return true;
    });
  }
}

// JSON Settings Repository
export class JsonSettingsRepository implements ISettingsRepository {
  private file = 'settings.json';

  async findByAgentId(agentId: string): Promise<AgentSettings | null> {
    const list = await readJson<AgentSettings[]>(this.file, []);
    const workspaceId = getActiveWorkspaceId();
    return list.find(s => s.agentId === agentId && s.workspaceId === workspaceId) || null;
  }

  async save(settings: AgentSettings): Promise<AgentSettings> {
    return transaction(async () => {
      const list = await readJson<AgentSettings[]>(this.file, []);
      const workspaceId = getActiveWorkspaceId();
      const idx = list.findIndex(s => s.agentId === settings.agentId && s.workspaceId === workspaceId);
      const scopedSettings = { ...settings, workspaceId };
      if (idx === -1) {
        list.push(scopedSettings);
      } else {
        list[idx] = scopedSettings;
      }
      await writeJson(this.file, list);
      return scopedSettings;
    });
  }
}

// JSON Workspace Repository
export class JsonWorkspaceRepository implements IWorkspaceRepository {
  private file = 'workspaces.json';

  async findById(id: string): Promise<Workspace | null> {
    const list = await readJson<Workspace[]>(this.file, []);
    return list.find(w => w.id === id) || null;
  }

  async findByApiKey(apiKey: string): Promise<Workspace | null> {
    const list = await readJson<Workspace[]>(this.file, []);
    return list.find(w => w.apiKey === apiKey) || null;
  }

  async findByAppId(appId: string): Promise<Workspace | null> {
    const list = await readJson<Workspace[]>(this.file, []);
    return list.find(w => w.appId === appId) || null;
  }

  async findAll(): Promise<Workspace[]> {
    return readJson<Workspace[]>(this.file, []);
  }

  async create(workspace: Omit<Workspace, 'id' | 'createdAt'>): Promise<Workspace> {
    return transaction(async () => {
      const list = await readJson<Workspace[]>(this.file, []);
      const id = `work_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const now = new Date().toISOString();
      const newWorkspace: Workspace = {
        ...workspace,
        id,
        appId: workspace.appId || generateAppId(),
        createdAt: now
      };
      list.push(newWorkspace);
      await writeJson(this.file, list);
      return newWorkspace;
    });
  }

  async update(id: string, updateData: Partial<Workspace>): Promise<Workspace | null> {
    return transaction(async () => {
      const list = await readJson<Workspace[]>(this.file, []);
      const idx = list.findIndex(w => w.id === id);
      if (idx === -1) return null;
      list[idx] = { ...list[idx], ...updateData, id: list[idx].id };
      await writeJson(this.file, list);
      return list[idx];
    });
  }
}

/**
 * Bulk import (Settings › Data › Imports): upsert customers, add conversations and messages in one
 * transaction, writing each file once. Records keep their own createdAt/updatedAt.
 * Conversations get the next free ticket numbers in the order given.
 */
export async function bulkImportJson(plan: {
  customers: any[];                                   // full customer records (upsert by id)
  conversations: any[];                               // raw conversation records without ticketNumber
  messages: any[];                                    // raw messages
  conversationPatches: Record<string, Record<string, any>>; // existing conversation id -> fields to set
}): Promise<Record<string, string>> {
  return transaction(async () => {
    const workspaceId = getActiveWorkspaceId();
    const numbers: Record<string, string> = {};

    if (plan.customers.length) {
      const customers = await readJson<any[]>('customers.json', []);
      const index = new Map(customers.map((c, i) => [`${c.workspaceId}|${c.id}`, i]));
      for (const c of plan.customers) {
        const rec = { ...c, workspaceId };
        const i = index.get(`${workspaceId}|${c.id}`);
        if (i === undefined) { index.set(`${workspaceId}|${c.id}`, customers.length); customers.push(rec); }
        else customers[i] = { ...customers[i], ...rec };
      }
      await writeJson('customers.json', customers);
    }

    if (plan.conversations.length || Object.keys(plan.conversationPatches).length) {
      const conversations = await readJson<any[]>('conversations.json', []);
      const existing = conversations.map(c => c.ticketNumber);
      for (const c of plan.conversations) {
        const ticketNumber = nextTicketNumber(existing);
        existing.push(ticketNumber);
        numbers[c.id] = ticketNumber;
        conversations.push({ ...c, workspaceId, ticketNumber });
      }
      for (const [id, patch] of Object.entries(plan.conversationPatches)) {
        const i = conversations.findIndex(c => c.id === id && c.workspaceId === workspaceId);
        if (i !== -1) conversations[i] = { ...conversations[i], ...patch };
      }
      await writeJson('conversations.json', conversations);
    }

    if (plan.messages.length) {
      const messages = await readJson<any[]>('messages.json', []);
      for (const m of plan.messages) messages.push({ ...m, workspaceId });
      await writeJson('messages.json', messages);
    }
    return numbers;
  });
}
