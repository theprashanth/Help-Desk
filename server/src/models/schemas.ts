import mongoose, { Schema, Document } from 'mongoose';
import { tenantPlugin } from './tenant-plugin';

mongoose.plugin(tenantPlugin);

// Workspace Schema (Tenants)
export interface IWorkspaceDoc extends Document<string> {
  name: string;
  subdomain?: string;
  apiKey: string;
  officeHours?: any;
  security?: any;
  identitySecrets?: any[];
  apiTokens?: any[];
  brands?: any[];
  mobilePush?: any;
  attachmentPolicy?: any;
  assignment?: any;
  replyTime?: string;
  customerFacingName?: string;
  timezone?: string;
  showAttribution?: boolean;
  attributionText?: string;
  snoozeOptions?: any[];
  replyTimeNotice?: boolean;
  integrations?: any;
  messenger?: any;
  identitySecret?: string;
  identityEnforced?: boolean;
  allowedDomains?: string[];
  installations?: any[];
  chatFlow?: any;
  appId?: string;
  showStateToCustomer?: boolean;
  csatEnabled?: boolean;
  defaultTeamId?: string;
  customerAttributes?: any[];
  ticketTypes?: any[];
  contactSegments?: any[];
  email?: any;
  sla?: any;
  ai?: any;
  aiAgent?: any;
  dataImports?: any[];
}

export const WorkspaceSchema = new Schema<IWorkspaceDoc>({
  // The app's own ids ("default_workspace", "work_…"), not ObjectIds
  _id: { type: String },
  name: { type: String, required: true },
  subdomain: { type: String, unique: true, sparse: true },
  apiKey: { type: String, required: true, unique: true, index: true },
  officeHours: { type: Schema.Types.Mixed },
  replyTime: { type: String, enum: ['asap', 'minutes', 'hours', 'day'], default: 'asap' },
  customerFacingName: { type: String },
  timezone: { type: String },
  showAttribution: { type: Boolean, default: true },
  attributionText: { type: String },
  snoozeOptions: { type: [Schema.Types.Mixed], default: undefined },
  replyTimeNotice: { type: Boolean, default: true },
  integrations: { type: Schema.Types.Mixed, default: {} },
  messenger: { type: Schema.Types.Mixed, default: {} },
  identitySecret: { type: String },
  identityEnforced: { type: Boolean, default: false },
  allowedDomains: { type: [String], default: [] },
  installations: { type: [Schema.Types.Mixed], default: [] },
  chatFlow: { type: Schema.Types.Mixed },
  dataImports: { type: [Schema.Types.Mixed], default: undefined },
  appId: { type: String, unique: true, sparse: true, index: true },
  showStateToCustomer: { type: Boolean },
  csatEnabled: { type: Boolean },
  defaultTeamId: { type: String },
  email: { type: Schema.Types.Mixed },
  customerAttributes: { type: Schema.Types.Mixed },
  ticketTypes: { type: Schema.Types.Mixed },
  contactSegments: { type: Schema.Types.Mixed },
  sla: { type: Schema.Types.Mixed },
  ai: { type: Schema.Types.Mixed },
  aiAgent: { type: Schema.Types.Mixed },
  security: { type: Schema.Types.Mixed },
  identitySecrets: { type: [Schema.Types.Mixed], default: undefined },
  apiTokens: { type: [Schema.Types.Mixed], default: undefined },
  brands: { type: [Schema.Types.Mixed], default: undefined },
  mobilePush: { type: Schema.Types.Mixed },
  attachmentPolicy: { type: Schema.Types.Mixed },
  assignment: { type: Schema.Types.Mixed }
}, { timestamps: true });

(WorkspaceSchema as any).__noTenant = true; // workspaces aren't inside a workspace
export const WorkspaceModel = mongoose.model<IWorkspaceDoc>('Workspace', WorkspaceSchema);

// User Schema (Agents & Admins)
export interface IUserDoc extends Document {
  workspaceId: string;
  email: string;
  passwordHash: string;
  name: string;
  avatar?: string;
  role: 'admin' | 'support_agent' | 'light';
  jobTitle?: string;
  department?: string;
  phone?: string;
  bio?: string;
  calendarLink?: string;
  location?: string;
  mentionsSeenAt?: string;
  away?: boolean;
  timezone?: string;
  twoFactorEnabled?: boolean;
  passwordChangedAt?: string;
  awayReason?: string;
  awayReassign?: boolean;
  autoAway?: boolean;
  status: 'online' | 'offline';
  lastSeen?: Date;
}

export const UserSchema = new Schema<IUserDoc>({
  workspaceId: { type: String, required: true, index: true },
  email: { type: String, required: true, unique: true, index: true },
  passwordHash: { type: String, required: true },
  name: { type: String, required: true },
  avatar: { type: String },
  role: { type: String, enum: ['admin', 'support_agent', 'light'], default: 'support_agent' },
  status: { type: String, enum: ['online', 'offline'], default: 'offline' },
  lastSeen: { type: Date, default: Date.now },
  jobTitle: { type: String },
  department: { type: String },
  phone: { type: String },
  bio: { type: String },
  calendarLink: { type: String },
  location: { type: String },
  mentionsSeenAt: { type: String },
  away: { type: Boolean, default: false },
  timezone: { type: String },
  twoFactorEnabled: { type: Boolean, default: false },
  passwordChangedAt: { type: String },
  awayReason: { type: String },
  awayReassign: { type: Boolean },
  autoAway: { type: Boolean }
}, { timestamps: true });

export const UserModel = mongoose.model<IUserDoc>('User', UserSchema);

// Customer Schema (Guest Users)
export interface ICustomerDoc extends Document {
  blocked?: boolean;
  blockedAt?: string;
  companyId?: string;
  attributes?: any;
  events?: any;
  workspaceId: string;
  id: string; // User id: UUID for every new customer (legacy: guest_..., cust_...)
  externalId?: string; // your system's user id for logged-in users
  name: string;
  email?: string;
  phone?: string;
  session: {
    country?: string;
    browser?: string;
    os?: string;
    device?: string;
    ip?: string;
    currentPage?: string;
    sessionDuration?: number;
    firstSeen?: Date;
    lastSeen?: Date;
    totalConversations?: number;
    timezone?: string;
  };
  tags: string[];
  notes: string[];
}

export const CustomerSchema = new Schema<ICustomerDoc>({
  workspaceId: { type: String, required: true, index: true },
  id: { type: String, required: true, unique: true, index: true },
  blocked: { type: Boolean, default: false },
  blockedAt: { type: String },
  companyId: { type: String, index: true },
  attributes: { type: Schema.Types.Mixed },
  externalId: { type: String, index: true, sparse: true },
  name: { type: String, required: true },
  email: { type: String },
  phone: { type: String },
  session: {
    country: { type: String, default: 'India' },
    browser: { type: String, default: 'Chrome' },
    os: { type: String, default: 'macOS' },
    device: { type: String, default: 'Desktop' },
    ip: { type: String, default: '127.0.0.1' },
    currentPage: { type: String, default: '/' },
    sessionDuration: { type: Number, default: 0 },
    firstSeen: { type: Date, default: Date.now },
    lastSeen: { type: Date, default: Date.now },
    totalConversations: { type: Number, default: 0 },
    timezone: { type: String },
    sessions: { type: Number },
    platform: { type: String },
    appVersion: { type: String },   // mobile SDKs
    sdkVersion: { type: String }
  },
  events: { type: Schema.Types.Mixed }, // mobile SDKs: logEvent counts, { name: { count, first, last } }
  tags: [{ type: String }],
  notes: [{ type: String }]
}, { timestamps: true });

export const CustomerModel = mongoose.model<ICustomerDoc>('Customer', CustomerSchema);

// Conversation (Ticket) Schema
export interface IConversationDoc extends Document<string> {
  workspaceId: string;
  ticketNumber: string; // TICKET-1001
  customerId: string; // references Customer id
  assignedAgentId?: string;
  status: string;
  priority: string;
  category: string;
  lastMessageSnippet?: string;
  unreadCountAgent: number;
  unreadCountCustomer: number;
  starred?: boolean;
  snoozedUntil?: Date | null;
  reopenedAt?: Date | null;
  ticketSubmitted?: boolean;
  customerSnippet?: string;
  tags?: string[];
  kind?: string;
  title?: string;
  description?: string;
  createdByAgentId?: string;
  attributes?: { platforms?: string[]; rootCause?: string };
  sharing?: string;
  bot?: any;
  mergedInto?: any;
  importedFrom?: any;
  rating?: any;
  csatRequestedAt?: string;
  sla?: any;
  teamId?: string;
  channel?: string;
  email?: any;
  language?: string;
  linkedIssueId?: string;
  participants?: string[];
  participantThreadIds?: string[];
  publicNotice?: string;
  ticketTypeId?: string;
  brandId?: string;
  ticketFields?: any;
  aiAgent?: any;
  lastMessageAt?: Date | null;
  lastMessageFrom?: string | null;
  lastMessageBy?: any;
}

export const ConversationSchema = new Schema<IConversationDoc>({
  // 15-digit numeric ids (e.g. 215476903761458), like the local storage
  _id: { type: String, default: () => String(100_000_000_000_000 + Math.floor(Math.random() * 900_000_000_000_000)) },
  workspaceId: { type: String, required: true, index: true },
  ticketNumber: { type: String, required: true, index: true }, // unique per workspace (index below)
  customerId: { type: String, required: true, index: true },
  assignedAgentId: { type: String, index: true },
  status: { type: String, required: true, enum: ['open', 'waiting', 'resolved', 'closed', 'archived'], default: 'open' },
  priority: { type: String, required: true, enum: ['none', 'low', 'medium', 'high', 'critical'], default: 'none' },
  category: { type: String, required: true, enum: ['general', 'bug', 'payment', 'subscription', 'refund', 'feature_request', 'other'], default: 'general' },
  lastMessageSnippet: { type: String, default: '' },
  unreadCountAgent: { type: Number, default: 0 },
  unreadCountCustomer: { type: Number, default: 0 },
  starred: { type: Boolean, default: false },
  snoozedUntil: { type: Date, default: null },
  reopenedAt: { type: Date, default: null },
  ticketSubmitted: { type: Boolean, default: false },
  customerSnippet: { type: String },
  tags: { type: [String], default: [] },
  kind: { type: String, enum: ['conversation', 'ticket', 'issue'], default: 'conversation', index: true },
  title: { type: String },
  description: { type: String },
  createdByAgentId: { type: String, index: true },
  attributes: { type: Schema.Types.Mixed, default: {} },
  sharing: { type: String, enum: ['shared', 'internal'], default: 'shared' },
  bot: { type: Schema.Types.Mixed },
  mergedInto: { type: Schema.Types.Mixed },
  importedFrom: { type: Schema.Types.Mixed },
  rating: { type: Schema.Types.Mixed },
  csatRequestedAt: { type: String },
  sla: { type: Schema.Types.Mixed },
  teamId: { type: String, index: true },
  channel: { type: String },
  email: { type: Schema.Types.Mixed },
  language: { type: String },
  linkedIssueId: { type: String, index: true },
  participants: { type: [String], default: undefined },
  participantThreadIds: { type: [String], default: undefined },
  publicNotice: { type: String },
  ticketTypeId: { type: String },
  brandId: { type: String },
  ticketFields: { type: Schema.Types.Mixed },
  aiAgent: { type: Schema.Types.Mixed },
  // The latest spoken message (not notes or events): the inbox's "last activity" order and its ↩ avatar
  lastMessageAt: { type: Date },
  lastMessageFrom: { type: String },
  lastMessageBy: { type: Schema.Types.Mixed }
}, { timestamps: true });

ConversationSchema.index({ workspaceId: 1, ticketNumber: 1 }, { unique: true });
// The inbox's lists: each state, newest activity first
ConversationSchema.index({ workspaceId: 1, status: 1, lastMessageAt: -1 });
ConversationSchema.index({ workspaceId: 1, status: 1, updatedAt: -1 });
ConversationSchema.index({ workspaceId: 1, snoozedUntil: 1 }, { partialFilterExpression: { snoozedUntil: { $type: 'date' } } });
// Email threading by Message-ID
ConversationSchema.index({ 'email.threadIds': 1 }, { sparse: true });
ConversationSchema.index({ participantThreadIds: 1 }, { sparse: true });
export const ConversationModel = mongoose.model<IConversationDoc>('Conversation', ConversationSchema);

// Message Schema (incorporates internal notes and reactions)
export interface IMessageDoc extends Document {
  workspaceId: string;
  conversationId: string;
  sender: {
    type: 'customer' | 'agent';
    id: string; // Customer ID or Agent ID
    name: string;
    avatar?: string;
  };
  content: string;
  attachments?: Array<{
    name: string;
    url: string;
    type: 'image' | 'pdf' | 'file';
    size?: number;
  }>;
  isInternalNote: boolean;
  seen: boolean;
  seenAt?: Date;
  delivered: boolean;
  reactions?: Array<{
    agentId: string;
    agentName: string;
    emoji: string;
  }>;
  tags?: string[];
  metadata?: any;
}

export const MessageSchema = new Schema<IMessageDoc>({
  workspaceId: { type: String, required: true, index: true },
  conversationId: { type: String, required: true, index: true },
  sender: {
    type: { type: String, required: true, enum: ['customer', 'agent', 'system'] },
    id: { type: String, required: true },
    name: { type: String, required: true },
    avatar: { type: String }
  },
  content: { type: String, default: '' },
  attachments: [{
    name: { type: String },
    url: { type: String },
    type: { type: String, enum: ['image', 'pdf', 'file'] },
    size: { type: Number }
  }],
  isInternalNote: { type: Boolean, default: false },
  seen: { type: Boolean, default: false },
  seenAt: { type: Date },
  delivered: { type: Boolean, default: true },
  reactions: [{
    agentId: { type: String, required: true },
    agentName: { type: String, required: true },
    emoji: { type: String, required: true }
  }],
  tags: { type: [String], default: [] },
  metadata: { type: Schema.Types.Mixed }
}, { timestamps: true });

// A conversation's messages in order; notes that @mention someone; replies in a time window (email alerts)
MessageSchema.index({ conversationId: 1, createdAt: 1 });
MessageSchema.index({ workspaceId: 1, 'metadata.mentions': 1 }, { partialFilterExpression: { isInternalNote: true } });
MessageSchema.index({ workspaceId: 1, createdAt: 1 });

export const MessageModel = mongoose.model<IMessageDoc>('Message', MessageSchema);

// Saved Reply Schema
export interface ISavedReplyDoc extends Document {
  workspaceId: string;
  trigger: string; // e.g. /refund
  title: string;
  content: string;
  availableFor?: 'everyone' | 'myself' | 'teams';
  availableWhen?: ('starting_conversations' | 'replying' | 'adding_notes')[];
  actions?: Record<string, unknown>;
  creator?: {
    id: string;
    name: string;
    avatar?: string;
  };
}

export const SavedReplySchema = new Schema<ISavedReplyDoc>({
  workspaceId: { type: String, required: true, index: true },
  trigger: { type: String, required: true, index: true }, // unique per workspace (index below)
  title: { type: String, required: true },
  content: { type: String, default: '' },
  actions: { type: Schema.Types.Mixed },
  availableFor: { type: String, enum: ['everyone', 'myself', 'teams'], default: 'everyone' },
  availableWhen: { type: [String], default: ['starting_conversations', 'replying', 'adding_notes'] },
  creator: {
    id: { type: String },
    name: { type: String },
    avatar: { type: String }
  }
}, { timestamps: true });

SavedReplySchema.index({ workspaceId: 1, trigger: 1 }, { unique: true });
export const SavedReplyModel = mongoose.model<ISavedReplyDoc>('SavedReply', SavedReplySchema);

// Tag Schema
export interface ITagDoc extends Document {
  workspaceId: string;
  name: string;
  color: string;
}

export const TagSchema = new Schema<ITagDoc>({
  workspaceId: { type: String, required: true, index: true },
  name: { type: String, required: true, index: true }, // unique per workspace (index below)
  color: { type: String, required: true }
}, { timestamps: true });

TagSchema.index({ workspaceId: 1, name: 1 }, { unique: true });
export const TagModel = mongoose.model<ITagDoc>('Tag', TagSchema);

// Agent Settings Schema
export interface ISettingsDoc extends Document {
  workspaceId: string;
  agentId: string;
  theme: 'light' | 'dark';
  notifications: {
    desktop: boolean;
    sound: boolean;
    browser: boolean;
  };
  timezone: string;
  language: string;
  autoAssign: boolean;
  businessHours: {
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
    days: number[];
  };
}

export const SettingsSchema = new Schema<ISettingsDoc>({
  workspaceId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, unique: true, index: true },
  theme: { type: String, enum: ['light', 'dark'], default: 'light' },
  notifications: {
    desktop: { type: Boolean, default: true },
    sound: { type: Boolean, default: true },
    browser: { type: Boolean, default: true }
  },
  timezone: { type: String, default: 'America/New_York' },
  language: { type: String, default: 'en' },
  autoAssign: { type: Boolean, default: false },
  businessHours: {
    enabled: { type: Boolean, default: false },
    start: { type: String, default: '09:00' },
    end: { type: String, default: '17:00' },
    timezone: { type: String, default: 'America/New_York' },
    days: { type: [Number], default: [1, 2, 3, 4, 5] }
  }
}, { timestamps: true });

export const SettingsModel = mongoose.model<ISettingsDoc>('Settings', SettingsSchema);
