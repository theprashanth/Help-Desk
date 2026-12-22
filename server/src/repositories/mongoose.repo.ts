import { jwtSecret } from '../env';
import { previewText } from '../services/previewText';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { 
  Agent, Customer, Conversation, Message, SavedReply, Tag, AgentSettings, Workspace 
} from '../../../shared/src/types';
import { 
  IUserRepository, ICustomerRepository, IConversationRepository, 
  IMessageRepository, ISavedReplyRepository, ITagRepository, ISettingsRepository, IWorkspaceRepository 
} from './interfaces';
import { 
  UserModel, CustomerModel, ConversationModel, MessageModel, 
  SavedReplyModel, TagModel, SettingsModel, WorkspaceModel 
} from '../models/schemas';
import { nextTicketNumber, migrateLegacyText, hasLegacyTicketText } from '../services/ticketNumbers';
import { generateAppId } from '../services/appId';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { escapeRegex, InboxPage, InboxQuery, isSpoken, lastMessageFields, mongoMatch, mongoSortStages, NOT_SPOKEN } from '../services/inboxQuery';
import type { CountFields } from './interfaces';

/** One-time rename of legacy "TICKET-1130" ids to "#41130" in MongoDB (see migrateJsonTicketNumbers). */
export async function migrateMongoTicketNumbers(): Promise<number> {
  let changed = 0;
  const convs = await ConversationModel.find({ $or: [{ ticketNumber: /TICKET-\d+/ }, { lastMessageSnippet: /TICKET-\d+/ }, { 'mergedInto.ticketNumber': /TICKET-\d+/ }] }).lean();
  for (const c of convs as any[]) {
    const fix = (v: any) => (typeof v === 'string' ? migrateLegacyText(v) : v);
    await ConversationModel.updateOne({ _id: c._id }, { $set: {
      ticketNumber: fix(c.ticketNumber),
      lastMessageSnippet: fix(c.lastMessageSnippet),
      ...(c.customerSnippet ? { customerSnippet: fix(c.customerSnippet) } : {}),
      ...(c.mergedInto ? { mergedInto: JSON.parse(migrateLegacyText(JSON.stringify(c.mergedInto))) } : {}),
    } });
    changed++;
  }
  const msgs = await MessageModel.find({ $or: [{ content: /TICKET-\d+/ }, { 'metadata.mergeDetails.sourceTicketNumber': /TICKET-\d+/ }, { 'metadata.mergedIntoTicketNumber': /TICKET-\d+/ }] }).lean();
  for (const m of msgs as any[]) {
    const text = JSON.stringify({ content: m.content, metadata: m.metadata });
    if (!hasLegacyTicketText(text)) continue;
    await MessageModel.updateOne({ _id: m._id }, { $set: JSON.parse(migrateLegacyText(text)) });
    changed++;
  }
  if (changed) console.log(`[Migration] Renamed TICKET-xxxx ids to #number style in MongoDB (${changed} records)`);
  return changed;
}


// Mappers
const mapWorkspace = (doc: any): Workspace => ({
  id: doc._id.toString(),
  appId: doc.appId || undefined,
  name: doc.name,
  subdomain: doc.subdomain,
  apiKey: doc.apiKey,
  createdAt: doc.createdAt?.toISOString(),
  officeHours: doc.officeHours || undefined,
  replyTime: doc.replyTime || 'asap',
  customerFacingName: doc.customerFacingName,
  timezone: doc.timezone,
  showAttribution: doc.showAttribution,
  attributionText: doc.attributionText,
  snoozeOptions: doc.snoozeOptions,
  replyTimeNotice: doc.replyTimeNotice,
  integrations: doc.integrations,
  messenger: doc.messenger,
  identitySecret: doc.identitySecret,
  identityEnforced: doc.identityEnforced,
  allowedDomains: doc.allowedDomains,
  installations: doc.installations,
  chatFlow: doc.chatFlow,
  showStateToCustomer: doc.showStateToCustomer,
  csatEnabled: doc.csatEnabled,
  defaultTeamId: doc.defaultTeamId || undefined,
  email: doc.email || undefined,
  customerAttributes: doc.customerAttributes || undefined,
  ticketTypes: doc.ticketTypes || undefined,
  contactSegments: doc.contactSegments || undefined,
  sla: doc.sla || undefined,
  ai: doc.ai || undefined,
  aiAgent: doc.aiAgent || undefined,
  security: doc.security || undefined,
  identitySecrets: doc.identitySecrets || undefined,
  apiTokens: doc.apiTokens || undefined,
  brands: doc.brands || undefined,
  mobilePush: doc.mobilePush || undefined,
  attachmentPolicy: doc.attachmentPolicy || undefined,
  assignment: doc.assignment || undefined,
  dataImports: doc.dataImports || undefined,
});

export class MongooseWorkspaceRepository implements IWorkspaceRepository {
  async findById(id: string): Promise<Workspace | null> {
    const doc = await WorkspaceModel.findById(id);
    return doc ? mapWorkspace(doc) : null;
  }

  async findByApiKey(apiKey: string): Promise<Workspace | null> {
    const doc = await WorkspaceModel.findOne({ apiKey });
    return doc ? mapWorkspace(doc) : null;
  }

  async findByAppId(appId: string): Promise<Workspace | null> {
    const doc = await WorkspaceModel.findOne({ appId });
    return doc ? mapWorkspace(doc) : null;
  }

  async findAll(): Promise<Workspace[]> {
    const docs = await WorkspaceModel.find({});
    return docs.map(mapWorkspace);
  }

  async create(workspace: Omit<Workspace, 'id' | 'createdAt'>): Promise<Workspace> {
    const doc = new WorkspaceModel({
      _id: (workspace as any).id || `work_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: workspace.name,
      subdomain: workspace.subdomain,
      apiKey: workspace.apiKey,
      appId: workspace.appId || generateAppId(),
    });
    await doc.save();
    return mapWorkspace(doc);
  }

  async update(id: string, updateData: Partial<Workspace>): Promise<Workspace | null> {
    const doc = await WorkspaceModel.findByIdAndUpdate(id, { $set: updateData }, { new: true });
    return doc ? mapWorkspace(doc) : null;
  }
}

const mapAgent = (doc: any): Agent => ({
  id: doc._id.toString(),
  workspaceId: doc.workspaceId,
  email: doc.email,
  name: doc.name,
  avatar: doc.avatar,
  role: doc.role,
  status: doc.status,
  lastSeen: doc.lastSeen?.toISOString(),
  createdAt: doc.createdAt?.toISOString(),
  jobTitle: doc.jobTitle,
  department: doc.department,
  phone: doc.phone,
  bio: doc.bio,
  calendarLink: doc.calendarLink,
  location: doc.location,
  timezone: doc.timezone,
  away: doc.away || undefined,
  mentionsSeenAt: doc.mentionsSeenAt || undefined,
  twoFactorEnabled: doc.twoFactorEnabled || undefined,
  passwordChangedAt: doc.passwordChangedAt,
  awayReason: doc.awayReason || undefined,
  awayReassign: doc.awayReassign || undefined,
  autoAway: doc.autoAway || undefined,
});

const mapCustomer = (doc: any): Customer => ({
  id: doc.id,
  externalId: doc.externalId || undefined,
  name: doc.name,
  email: doc.email,
  phone: doc.phone,
  session: {
    country: doc.session?.country,
    browser: doc.session?.browser,
    os: doc.session?.os,
    device: doc.session?.device,
    ip: doc.session?.ip,
    currentPage: doc.session?.currentPage,
    sessionDuration: doc.session?.sessionDuration,
    firstSeen: doc.session?.firstSeen?.toISOString(),
    lastSeen: doc.session?.lastSeen?.toISOString(),
    timezone: doc.session?.timezone,
    totalConversations: doc.session?.totalConversations,
    sessions: doc.session?.sessions,
    platform: doc.session?.platform,
  },
  tags: doc.tags || [],
  notes: doc.notes || [],
  blocked: doc.blocked || undefined,
  blockedAt: doc.blockedAt || undefined,
  companyId: doc.companyId || undefined,
  attributes: doc.attributes || undefined,
});

const mapMessage = (doc: any): Message => ({
  id: doc._id.toString(),
  conversationId: doc.conversationId,
  sender: {
    type: doc.sender.type,
    id: doc.sender.id,
    name: doc.sender.name,
    avatar: doc.sender.avatar,
  },
  content: doc.content,
  attachments: doc.attachments?.map((a: any) => ({
    name: a.name,
    url: a.url,
    type: a.type,
    size: a.size
  })) || [],
  isInternalNote: doc.isInternalNote,
  seen: doc.seen,
  seenAt: doc.seenAt?.toISOString(),
  delivered: doc.delivered,
  reactions: doc.reactions?.map((r: any) => ({
    agentId: r.agentId,
    agentName: r.agentName,
    emoji: r.emoji
  })) || [],
  tags: doc.tags || [],
  metadata: doc.metadata,
  createdAt: doc.createdAt?.toISOString(),
});

// Mongoose User Repository
export class MongooseUserRepository implements IUserRepository {
  async findById(id: string): Promise<Agent | null> {
    const doc = await UserModel.findById(id);
    return doc ? mapAgent(doc) : null;
  }

  async findByEmail(email: string): Promise<Agent | null> {
    const doc = await UserModel.findOne({ email });
    return doc ? mapAgent(doc) : null;
  }

  async emailInUse(email: string): Promise<boolean> {
    // workspaceId: { $exists } = every workspace (otherwise the tenant plugin limits it to the active one)
    return !!(await UserModel.exists({ email: email.toLowerCase(), workspaceId: { $exists: true } }));
  }

  async verifyPassword(email: string, passwordPlain: string): Promise<{ agent: Agent; token: string } | null> {
    // Sign-in looks across every workspace: the email says which one the person belongs to
    const userDoc = await UserModel.findOne({ email: email.toLowerCase(), workspaceId: { $exists: true } });
    if (!userDoc) return null;
    const isMatch = await bcrypt.compare(passwordPlain, userDoc.passwordHash);
    if (!isMatch) return null;
    
    const agent = mapAgent(userDoc);
    const token = jwt.sign(
      { id: agent.id, email: agent.email, role: agent.role, workspaceId: agent.workspaceId },
      jwtSecret(),
      { expiresIn: '7d' }
    );
    return { agent, token };
  }

  async create(agentData: Omit<Agent, 'id'> & { passwordPlain: string }): Promise<Agent> {
    const passwordHash = await bcrypt.hash(agentData.passwordPlain, 10);
    const doc = new UserModel({
      email: agentData.email,
      passwordHash,
      name: agentData.name,
      avatar: agentData.avatar,
      role: agentData.role,
      status: agentData.status,
      lastSeen: agentData.lastSeen ? new Date(agentData.lastSeen) : new Date(),
    });
    await doc.save();
    return mapAgent(doc);
  }

  async update(id: string, updateData: Partial<Agent>): Promise<Agent | null> {
    const cleanUpdates: any = { ...updateData };
    if (updateData.lastSeen) cleanUpdates.lastSeen = new Date(updateData.lastSeen);
    const doc = await UserModel.findByIdAndUpdate(id, { $set: cleanUpdates }, { new: true });
    return doc ? mapAgent(doc) : null;
  }

  async changePassword(id: string, currentPlain: string, newPlain: string, changedAt: string): Promise<Agent | null> {
    const doc = await UserModel.findById(id);
    if (!doc || !(await bcrypt.compare(currentPlain, doc.passwordHash))) return null;
    const passwordHash = await bcrypt.hash(newPlain, 10);
    const updated = await UserModel.findByIdAndUpdate(id, { $set: { passwordHash, passwordChangedAt: changedAt } }, { new: true });
    return updated ? mapAgent(updated) : null;
  }

  async findAll(): Promise<Agent[]> {
    const docs = await UserModel.find();
    return docs.map(mapAgent);
  }

  async delete(id: string): Promise<boolean> {
    const res = await UserModel.findByIdAndDelete(id);
    return res !== null;
  }
}

// Mongoose Customer Repository
export class MongooseCustomerRepository implements ICustomerRepository {
  async findById(id: string): Promise<Customer | null> {
    const doc = await CustomerModel.findOne({ id });
    return doc ? mapCustomer(doc) : null;
  }

  async findByExternalId(externalId: string): Promise<Customer | null> {
    const doc = await CustomerModel.findOne({ externalId });
    return doc ? mapCustomer(doc) : null;
  }

  async findOrCreate(id: string, defaultData: Omit<Customer, 'id'>): Promise<Customer> {
    let doc = await CustomerModel.findOne({ id });
    if (!doc) {
      doc = new CustomerModel({
        id,
        externalId: defaultData.externalId,
        name: defaultData.name,
        email: defaultData.email,
        phone: defaultData.phone,
        session: {
          ...defaultData.session,
          firstSeen: defaultData.session.firstSeen ? new Date(defaultData.session.firstSeen) : new Date(),
          lastSeen: defaultData.session.lastSeen ? new Date(defaultData.session.lastSeen) : new Date(),
        },
        tags: defaultData.tags,
        notes: defaultData.notes
      });
      await doc.save();
    }
    return mapCustomer(doc);
  }

  async create(customer: Customer): Promise<Customer> {
    const doc = new CustomerModel({
      id: customer.id,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      session: {
        ...customer.session,
        firstSeen: customer.session.firstSeen ? new Date(customer.session.firstSeen) : new Date(),
        lastSeen: customer.session.lastSeen ? new Date(customer.session.lastSeen) : new Date(),
      },
      tags: customer.tags,
      notes: customer.notes
    });
    await doc.save();
    return mapCustomer(doc);
  }

  async update(id: string, updateData: Partial<Customer>): Promise<Customer | null> {
    const cleanUpdates: any = { ...updateData };
    if (updateData.session) {
      const current = await CustomerModel.findOne({ id });
      cleanUpdates.session = {
        ...(current?.session || {}),
        ...updateData.session,
      };
      if (updateData.session.firstSeen) cleanUpdates.session.firstSeen = new Date(updateData.session.firstSeen);
      if (updateData.session.lastSeen) cleanUpdates.session.lastSeen = new Date(updateData.session.lastSeen);
    }
    const doc = await CustomerModel.findOneAndUpdate({ id }, { $set: cleanUpdates }, { new: true });
    return doc ? mapCustomer(doc) : null;
  }

  async findAll(): Promise<Customer[]> {
    const docs = await CustomerModel.find();
    return docs.map(mapCustomer);
  }

  async count(): Promise<number> {
    return CustomerModel.countDocuments({});
  }

  async findByIds(ids: string[]): Promise<Customer[]> {
    if (!ids.length) return [];
    return (await CustomerModel.find({ id: { $in: ids } }).lean()).map(mapCustomer);
  }

  async findByCompany(companyId: string): Promise<Customer[]> {
    return (await CustomerModel.find({ companyId }).lean()).map(mapCustomer);
  }

  async findIdsMatchingAny(words: string[]): Promise<string[]> {
    if (!words.length) return [];
    const or = words.flatMap(w => { const re = new RegExp(escapeRegex(w), 'i'); return ['name', 'email', 'phone', 'id', 'externalId', 'tags'].map(f => ({ [f]: re })); });
    return (await CustomerModel.find({ $or: or }, { id: 1 }).lean()).map((c: any) => c.id);
  }

  async findByEmail(email: string): Promise<Customer | null> {
    if (!email) return null;
    const doc = await CustomerModel.findOne({ email: new RegExp(`^${escapeRegex(email.trim())}$`, 'i') }).lean();
    return doc ? mapCustomer(doc) : null;
  }

  async delete(id: string): Promise<boolean> {
    const r = await CustomerModel.deleteOne({ id });
    return r.deletedCount > 0;
  }
}

// Mongoose Conversation Repository
export class MongooseConversationRepository implements IConversationRepository {
  /** Many at once: their customers in one query. */
  private async buildMany(docs: any[]): Promise<Conversation[]> {
    const ids = Array.from(new Set(docs.map(d => d.customerId)));
    const customers = new Map((await CustomerModel.find({ id: { $in: ids } }).lean()).map((c: any) => [c.id, c]));
    return docs.map(d => this.toConversation(d, customers.get(d.customerId) || null));
  }

  private async buildConversationObject(doc: any): Promise<Conversation> {
    return this.toConversation(doc, await CustomerModel.findOne({ id: doc.customerId }));
  }

  private toConversation(doc: any, customerDoc: any): Conversation {
    const customer = customerDoc 
      ? mapCustomer(customerDoc) 
      : { id: doc.customerId, name: 'Unknown User', session: {}, tags: [], notes: [] };

    return {
      id: doc._id.toString(),
      ticketNumber: doc.ticketNumber,
      customer,
      assignedAgentId: doc.assignedAgentId,
      status: doc.status,
      priority: doc.priority,
      category: doc.category,
      lastMessageSnippet: doc.lastMessageSnippet,
      unreadCountAgent: doc.unreadCountAgent,
      unreadCountCustomer: doc.unreadCountCustomer,
      starred: doc.starred || false,
      snoozedUntil: doc.snoozedUntil ? new Date(doc.snoozedUntil).toISOString() : null,
      reopenedAt: doc.reopenedAt ? new Date(doc.reopenedAt).toISOString() : null,
      ticketSubmitted: !!doc.ticketSubmitted,
      customerSnippet: doc.customerSnippet,
      tags: doc.tags || [],
      kind: (doc.kind as any) || 'conversation',
      title: doc.title,
      description: doc.description,
      createdByAgentId: doc.createdByAgentId,
      attributes: doc.attributes || {},
      sharing: (doc.sharing as any) || 'shared',
      bot: doc.bot || undefined,
      mergedInto: doc.mergedInto || undefined,
      importedFrom: doc.importedFrom || undefined,
      rating: doc.rating || undefined,
      csatRequestedAt: doc.csatRequestedAt || undefined,
      sla: doc.sla || undefined,
      teamId: doc.teamId || undefined,
      channel: (doc.channel as any) || undefined,
      email: doc.email || undefined,
      language: doc.language || undefined,
      linkedIssueId: doc.linkedIssueId || undefined,
      participants: doc.participants?.length ? doc.participants : undefined,
      participantThreadIds: doc.participantThreadIds?.length ? doc.participantThreadIds : undefined,
      publicNotice: doc.publicNotice || undefined,
      ticketTypeId: doc.ticketTypeId || undefined,
      brandId: doc.brandId || undefined,
      ticketFields: doc.ticketFields || undefined,
      aiAgent: doc.aiAgent || undefined,
      lastMessageAt: doc.lastMessageAt ? new Date(doc.lastMessageAt).toISOString() : undefined,
      lastMessageFrom: doc.lastMessageFrom || undefined,
      lastMessageBy: doc.lastMessageBy || undefined,
      createdAt: doc.createdAt?.toISOString(),
      updatedAt: doc.updatedAt?.toISOString(),
    };
  }

  async findById(id: string): Promise<Conversation | null> {
    const doc = await ConversationModel.findById(id);
    return doc ? this.buildConversationObject(doc) : null;
  }

  async findByTicketNumber(ticketNumber: string): Promise<Conversation | null> {
    const doc = await ConversationModel.findOne({ ticketNumber });
    return doc ? this.buildConversationObject(doc) : null;
  }

  async create(conv: Omit<Conversation, 'id' | 'ticketNumber' | 'createdAt' | 'updatedAt'>): Promise<Conversation> {
    // Generate Ticket number
    const existing = await ConversationModel.find({}, { ticketNumber: 1 }).lean();
    const ticketNumber = nextTicketNumber(existing.map((d: any) => d.ticketNumber));
    
    const doc = new ConversationModel({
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
    });
    await doc.save();
    return this.buildConversationObject(doc);
  }

  async update(id: string, updateData: Partial<Conversation>, opts?: { touch?: boolean }): Promise<Conversation | null> {
    const cleanUpdates: any = { ...updateData };
    if (updateData.customer) {
      cleanUpdates.customerId = updateData.customer.id;
      delete cleanUpdates.customer;
    }
    // Any state change ends "Reopened" (back in Open while the state stayed Resolved/Closed)
    if (updateData.status !== undefined && !('reopenedAt' in updateData)) cleanUpdates.reopenedAt = null;
    // Leaving Open (waiting, resolved, closed…) ends "Submitted"
    if (updateData.status !== undefined && updateData.status !== 'open' && !('ticketSubmitted' in updateData)) cleanUpdates.ticketSubmitted = false;
    // Keys explicitly set to undefined/null (e.g. unassigning) must be removed, not skipped
    const unset: Record<string, ''> = {};
    for (const k of Object.keys(cleanUpdates)) {
      if (cleanUpdates[k] === undefined || (k === 'assignedAgentId' && cleanUpdates[k] === null)) {
        unset[k] = '';
        delete cleanUpdates[k];
      }
    }
    const update: any = { $set: cleanUpdates };
    if (Object.keys(unset).length) update.$unset = unset;
    const doc = await ConversationModel.findByIdAndUpdate(id, update, { new: true, ...(opts?.touch === false ? { timestamps: false } : {}) });
    return doc ? this.buildConversationObject(doc) : null;
  }

  async findAll(): Promise<Conversation[]> {
    return this.buildMany(await ConversationModel.find().sort({ updatedAt: -1 }).lean());
  }

  /** The parts of a query that live on customers: which customers have the tag / match the search. */
  private async matchFor(q: InboxQuery): Promise<Record<string, any>> {
    let tag: string[] | null = null, search: string[] | null = null;
    if (q.tag) tag = (await CustomerModel.find({ tags: q.tag }, { id: 1 }).lean()).map((c: any) => c.id);
    if (q.search) {
      const re = new RegExp(escapeRegex(q.search), 'i');
      search = (await CustomerModel.find({ $or: [{ name: re }, { email: re }, { phone: re }, { tags: re }] }, { id: 1 }).limit(5000).lean()).map((c: any) => c.id);
    }
    return mongoMatch(q, new Date(), { tag, search });
  }

  async query(q: InboxQuery, page: InboxPage = {}): Promise<Conversation[]> {
    // aggregate() isn't scoped to the workspace by the tenant plugin: say it here
    const pipeline: any[] = [{ $match: { workspaceId: getActiveWorkspaceId(), ...(await this.matchFor(q)) } }, ...mongoSortStages(page, new Date())];
    if (page.offset) pipeline.push({ $skip: page.offset });
    if (page.limit) pipeline.push({ $limit: page.limit });
    pipeline.push({ $project: { __sort: 0 } });
    return this.buildMany(await ConversationModel.aggregate(pipeline));
  }

  async count(q: InboxQuery): Promise<number> {
    return ConversationModel.countDocuments(await this.matchFor(q));
  }

  async countFields(q: InboxQuery): Promise<CountFields[]> {
    const docs = await ConversationModel.find(await this.matchFor(q), {
      status: 1, snoozedUntil: 1, reopenedAt: 1, assignedAgentId: 1, teamId: 1, brandId: 1, kind: 1, createdByAgentId: 1, unreadCountAgent: 1, 'bot.state': 1, 'aiAgent.state': 1,
    }).lean();
    return docs.map((d: any) => ({
      id: String(d._id), status: d.status, snoozedUntil: d.snoozedUntil ? new Date(d.snoozedUntil).toISOString() : null, reopenedAt: d.reopenedAt ? new Date(d.reopenedAt).toISOString() : null,
      assignedAgentId: d.assignedAgentId || undefined, teamId: d.teamId || undefined, brandId: d.brandId || undefined, kind: d.kind || 'conversation',
      createdByAgentId: d.createdByAgentId || undefined, unreadCountAgent: d.unreadCountAgent || 0, bot: d.bot || undefined, aiAgent: d.aiAgent || undefined,
    }) as CountFields);
  }

  async findByEmailThread(messageIds: string[]): Promise<Conversation[]> {
    const ids = messageIds.filter(Boolean);
    if (!ids.length) return [];
    return this.buildMany(await ConversationModel.find({ $or: [{ 'email.threadIds': { $in: ids } }, { participantThreadIds: { $in: ids } }] }).lean());
  }

  async countLinkedToIssues(issueIds: string[]): Promise<Record<string, number>> {
    if (!issueIds.length) return {};
    const rows = await ConversationModel.aggregate([
      { $match: { workspaceId: getActiveWorkspaceId(), linkedIssueId: { $in: issueIds }, $or: [{ mergedInto: { $exists: false } }, { mergedInto: null }] } },
      { $group: { _id: '$linkedIssueId', n: { $sum: 1 } } },
    ]);
    return Object.fromEntries(rows.map((r: any) => [r._id, r.n]));
  }

  async statsByCustomer(customerIds?: string[], opts: { includeIssues?: boolean; includeMerged?: boolean } = {}): Promise<Record<string, { n: number; open: number; last?: string }>> {
    const rows = await ConversationModel.aggregate([
      { $match: { workspaceId: getActiveWorkspaceId(), ...(opts.includeIssues ? {} : { kind: { $ne: 'issue' } }), ...(opts.includeMerged ? {} : { $or: [{ mergedInto: { $exists: false } }, { mergedInto: null }] }), ...(customerIds ? { customerId: { $in: customerIds } } : {}) } },
      { $group: { _id: '$customerId', n: { $sum: 1 }, open: { $sum: { $cond: [{ $in: ['$status', ['open', 'waiting']] }, 1, 0] } }, last: { $max: '$updatedAt' } } },
    ]);
    return Object.fromEntries(rows.map((r: any) => [r._id, { n: r.n, open: r.open, last: r.last ? new Date(r.last).toISOString() : undefined }]));
  }

  async usedTicketTypeIds(): Promise<string[]> {
    return (await ConversationModel.distinct('ticketTypeId')).filter(Boolean).map(String);
  }

  async backfillLastMessages(): Promise<number> {
    // Every workspace (workspaceId: $exists keeps the tenant plugin from narrowing it to one)
    const todo = await ConversationModel.find({ workspaceId: { $exists: true }, lastMessageAt: { $exists: false } }, { _id: 1 }).lean();
    let done = 0;
    for (let i = 0; i < todo.length; i += 500) {
      const ids = todo.slice(i, i + 500).map((d: any) => String(d._id));
      const latest = await MessageModel.aggregate([
        { $match: { conversationId: { $in: ids }, isInternalNote: { $ne: true }, 'sender.type': { $in: ['customer', 'agent'] }, 'metadata.type': { $nin: [...NOT_SPOKEN] } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$conversationId', sender: { $first: '$sender' }, createdAt: { $first: '$createdAt' } } },
      ]);
      const byConv = new Map(latest.map((m: any) => [m._id, m]));
      // No spoken message yet: null, so it isn't picked up again next time
      await ConversationModel.bulkWrite(ids.map(id => {
        const m: any = byConv.get(id);
        const f = lastMessageFields(m ? { sender: m.sender, createdAt: new Date(m.createdAt).toISOString() } : null);
        return { updateOne: { filter: { _id: id, workspaceId: { $exists: true } }, update: { $set: { ...f, lastMessageAt: f.lastMessageAt ? new Date(f.lastMessageAt) : null } }, timestamps: false } };
      }) as any, { ordered: false });
      done += ids.length;
    }
    return done;
  }

  async delete(id: string): Promise<boolean> {
    const res = await ConversationModel.deleteOne({ _id: id });
    return res.deletedCount !== undefined && res.deletedCount > 0;
  }
}

// Mongoose Message Repository
export class MongooseMessageRepository implements IMessageRepository {
  async findById(id: string): Promise<Message | null> {
    const doc = await MessageModel.findById(id);
    return doc ? mapMessage(doc) : null;
  }

  async findByConversationId(conversationId: string, limit = 50, skip = 0): Promise<Message[]> {
    const docs = await MessageModel.find({ conversationId })
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit);
    return docs.map(mapMessage);
  }

  async findAll(): Promise<Message[]> {
    const docs = await MessageModel.find({}).sort({ createdAt: 1 });
    return docs.map(mapMessage);
  }

  async create(msg: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
    const doc = new MessageModel({
      conversationId: msg.conversationId,
      sender: msg.sender,
      content: msg.content,
      attachments: msg.attachments,
      isInternalNote: msg.isInternalNote,
      seen: msg.seen,
      delivered: msg.delivered,
      reactions: msg.reactions,
      tags: msg.tags || [],
      metadata: msg.metadata,
    });
    await doc.save();
    
    // Update last message snippet on conversation
    let snippet = previewText(msg.content);
    if (msg.attachments && msg.attachments.length > 0) {
      snippet = snippet ? `${snippet} (Attachment)` : 'Sent an attachment';
    }
    if (!snippet && Array.isArray(msg.metadata?.articles) && msg.metadata!.articles.length) snippet = `Shared an article: ${msg.metadata!.articles[0].title}`;
    if (msg.isInternalNote) {
      snippet = `[Note] ${snippet}`;
    }
    // Conversation events (system) don't change the preview
    // Someone said something: the list's order and its "who wrote last" follow it
    const spoken = isSpoken(msg) ? { ...lastMessageFields({ sender: msg.sender, createdAt: (doc as any).createdAt.toISOString() }), lastMessageAt: (doc as any).createdAt } : null;
    if (msg.sender.type !== 'system' && msg.metadata?.type !== 'auto_reply') {
      await ConversationModel.findByIdAndUpdate(msg.conversationId, {
        $set: { lastMessageSnippet: snippet, ...(spoken || {}) }
      });
    } else if (spoken) {
      await ConversationModel.findByIdAndUpdate(msg.conversationId, { $set: spoken }, { timestamps: false });
    }

    return mapMessage(doc);
  }

  async update(id: string, updateData: Partial<Message>): Promise<Message | null> {
    const doc = await MessageModel.findByIdAndUpdate(id, { $set: updateData }, { new: true });
    return doc ? mapMessage(doc) : null;
  }

  async delete(id: string): Promise<boolean> {
    const res = await MessageModel.findByIdAndDelete(id);
    if (res && isSpoken(mapMessage(res))) await this.refreshLastMessage(res.conversationId);
    return res !== null;
  }

  /** After a spoken message is deleted: the conversation's "who wrote last" from what's left. */
  private async refreshLastMessage(conversationId: string) {
    const latest = await MessageModel.findOne({ conversationId, isInternalNote: { $ne: true }, 'sender.type': { $in: ['customer', 'agent'] }, 'metadata.type': { $nin: [...NOT_SPOKEN] } }).sort({ createdAt: -1 });
    const f = lastMessageFields(latest ? { sender: latest.sender as any, createdAt: (latest as any).createdAt.toISOString() } : null);
    await ConversationModel.findByIdAndUpdate(conversationId, { $set: { ...f, lastMessageAt: f.lastMessageAt ? new Date(f.lastMessageAt) : null } }, { timestamps: false });
  }

  async findByConversationIds(conversationIds: string[]): Promise<Message[]> {
    if (!conversationIds.length) return [];
    return (await MessageModel.find({ conversationId: { $in: conversationIds } }).sort({ createdAt: 1 })).map(mapMessage);
  }

  async findMentions(agentId: string): Promise<Message[]> {
    return (await MessageModel.find({ isInternalNote: true, 'metadata.mentions': agentId }).sort({ createdAt: 1 })).map(mapMessage);
  }

  async findBetween(fromIso?: string, toIso?: string): Promise<Message[]> {
    const createdAt: any = {};
    if (fromIso) createdAt.$gte = new Date(fromIso);
    if (toIso) createdAt.$lte = new Date(toIso);
    return (await MessageModel.find(fromIso || toIso ? { createdAt } : {}).sort({ createdAt: 1 }).lean()).map(mapMessage);
  }

  async conversationIdsWithMessagesSince(iso: string): Promise<string[]> {
    return (await MessageModel.distinct('conversationId', { createdAt: { $gte: new Date(iso) } })).map(String);
  }

  async findTeamRepliesBetween(fromIso: string, toIso: string): Promise<Message[]> {
    const docs = await MessageModel.find({ createdAt: { $gte: new Date(fromIso), $lte: new Date(toIso) }, 'sender.type': 'agent', isInternalNote: { $ne: true } }).sort({ createdAt: 1 });
    return docs.map(mapMessage);
  }

  async searchByTerms(terms: string[], limit = 5000): Promise<Message[]> {
    const needles = terms.filter(Boolean);
    if (needles.length === 0) return [];
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const or = needles.flatMap(t => {
      const re = new RegExp(esc(t), 'i');
      return [{ content: re }, { 'attachments.name': re }, { tags: re }];
    });
    const docs = await MessageModel.find({ 'sender.type': { $ne: 'system' }, $or: or }).limit(limit);
    return docs.map(mapMessage);
  }

  async deleteByConversationId(conversationId: string): Promise<number> {
    const res = await MessageModel.deleteMany({ conversationId });
    return res.deletedCount || 0;
  }

  async markConversationSeen(conversationId: string, role: 'customer' | 'agent'): Promise<void> {
    const now = new Date();
    if (role === 'agent') {
      // Agent is viewing, mark customer messages seen
      await MessageModel.updateMany(
        { conversationId, 'sender.type': 'customer', seen: false },
        { $set: { seen: true, seenAt: now } }
      );
      await ConversationModel.findByIdAndUpdate(conversationId, {
        $set: { unreadCountAgent: 0 }
      }, { timestamps: false });
    } else {
      // Customer is viewing, mark agent messages seen (that are not internal notes)
      await MessageModel.updateMany(
        { conversationId, 'sender.type': 'agent', isInternalNote: false, seen: false },
        { $set: { seen: true, seenAt: now } }
      );
      await ConversationModel.findByIdAndUpdate(conversationId, {
        $set: { unreadCountCustomer: 0 }
      }, { timestamps: false });
    }
  }

  async countMessages(conversationId: string): Promise<number> {
    return await MessageModel.countDocuments({ conversationId });
  }
}

// Mongoose Saved Reply Repository
export class MongooseSavedReplyRepository implements ISavedReplyRepository {
  async findAll(): Promise<SavedReply[]> {
    const docs = await SavedReplyModel.find();
    return docs.map(d => ({
      id: d._id.toString(),
      trigger: d.trigger,
      title: d.title,
      content: d.content,
      availableFor: d.availableFor,
      availableWhen: d.availableWhen,
      actions: (d as any).actions || undefined,
      creator: d.creator,
      createdAt: (d as any).createdAt?.toISOString()
    }));
  }

  async findByTrigger(trigger: string): Promise<SavedReply | null> {
    const doc = await SavedReplyModel.findOne({ trigger });
    return doc ? {
      id: doc._id.toString(),
      trigger: doc.trigger,
      title: doc.title,
      content: doc.content,
      availableFor: doc.availableFor,
      availableWhen: doc.availableWhen,
      actions: (doc as any).actions || undefined,
      creator: doc.creator,
      createdAt: (doc as any).createdAt?.toISOString()
    } : null;
  }

  async create(reply: Omit<SavedReply, 'id'>): Promise<SavedReply> {
    const doc = new SavedReplyModel(reply);
    await doc.save();
    return {
      id: doc._id.toString(),
      trigger: doc.trigger,
      title: doc.title,
      content: doc.content,
      availableFor: doc.availableFor,
      availableWhen: doc.availableWhen,
      actions: (doc as any).actions || undefined,
      creator: doc.creator,
      createdAt: (doc as any).createdAt?.toISOString()
    };
  }

  async update(id: string, reply: Partial<SavedReply>): Promise<SavedReply | null> {
    const doc = await SavedReplyModel.findByIdAndUpdate(id, { $set: reply }, { new: true });
    return doc ? {
      id: doc._id.toString(),
      trigger: doc.trigger,
      title: doc.title,
      content: doc.content,
      availableFor: doc.availableFor,
      availableWhen: doc.availableWhen,
      actions: (doc as any).actions || undefined,
      creator: doc.creator,
      createdAt: (doc as any).createdAt?.toISOString()
    } : null;
  }

  async delete(id: string): Promise<boolean> {
    const res = await SavedReplyModel.findByIdAndDelete(id);
    return res !== null;
  }
}

// Mongoose Tag Repository
export class MongooseTagRepository implements ITagRepository {
  async findAll(): Promise<Tag[]> {
    const docs = await TagModel.find();
    return docs.map(d => ({ id: d._id.toString(), name: d.name, color: d.color }));
  }

  async findByName(name: string): Promise<Tag | null> {
    const doc = await TagModel.findOne({ name });
    return doc ? { id: doc._id.toString(), name: doc.name, color: doc.color } : null;
  }

  async create(tag: Omit<Tag, 'id'>): Promise<Tag> {
    const doc = new TagModel(tag);
    await doc.save();
    return { id: doc._id.toString(), name: doc.name, color: doc.color };
  }

  async delete(id: string): Promise<boolean> {
    const res = await TagModel.findByIdAndDelete(id);
    return res !== null;
  }
}

// Mongoose Settings Repository
export class MongooseSettingsRepository implements ISettingsRepository {
  async findByAgentId(agentId: string): Promise<AgentSettings | null> {
    const doc = await SettingsModel.findOne({ agentId });
    if (!doc) return null;
    return {
      agentId: doc.agentId,
      theme: doc.theme,
      notifications: doc.notifications,
      timezone: doc.timezone,
      language: doc.language,
      autoAssign: doc.autoAssign,
      businessHours: doc.businessHours,
    };
  }

  async save(settings: AgentSettings): Promise<AgentSettings> {
    const doc = await SettingsModel.findOneAndUpdate(
      { agentId: settings.agentId },
      { $set: settings },
      { upsert: true, new: true }
    );
    return {
      agentId: doc.agentId,
      theme: doc.theme,
      notifications: doc.notifications,
      timezone: doc.timezone,
      language: doc.language,
      autoAssign: doc.autoAssign,
      businessHours: doc.businessHours,
    };
  }
}

/** MongoDB version of bulkImportJson: same plan, original timestamps kept. Returns new conversation ids. */
export async function bulkImportMongo(plan: {
  customers: any[]; conversations: any[]; messages: any[]; conversationPatches: Record<string, Record<string, any>>;
}, workspaceId: string): Promise<{ ids: Record<string, string>; numbers: Record<string, string> }> {
  const ids: Record<string, string> = {};
  const numbers: Record<string, string> = {};
  for (const c of plan.customers) {
    const { id, ...rest } = c;
    await CustomerModel.updateOne({ id }, { $set: { ...rest, id, workspaceId } }, { upsert: true });
  }
  const existing = (await ConversationModel.find({}, { ticketNumber: 1 }).lean()).map((d: any) => d.ticketNumber);
  for (const c of plan.conversations) {
    const ticketNumber = nextTicketNumber(existing);
    existing.push(ticketNumber);
    const { id: tempId, ...rest } = c;
    // Same 15-digit numeric ids as every other conversation (the model's _id is a string)
    const newId = String(100_000_000_000_000 + Math.floor(Math.random() * 900_000_000_000_000));
    await ConversationModel.collection.insertOne({ _id: newId, ...rest, workspaceId, ticketNumber,
      createdAt: new Date(c.createdAt), updatedAt: new Date(c.updatedAt) } as any);
    ids[tempId] = newId;
    numbers[tempId] = ticketNumber;
  }
  for (const [id, patch] of Object.entries(plan.conversationPatches)) {
    const p: any = { ...patch };
    if (p.updatedAt) p.updatedAt = new Date(p.updatedAt);
    await ConversationModel.collection.updateOne({ _id: id, workspaceId } as any, { $set: p });
  }
  if (plan.messages.length) {
    await MessageModel.collection.insertMany(plan.messages.map(m => {
      const { id, ...rest } = m;
      return { ...rest, workspaceId, conversationId: ids[m.conversationId] || m.conversationId, createdAt: new Date(m.createdAt) };
    }) as any[]);
  }
  return { ids, numbers };
}
