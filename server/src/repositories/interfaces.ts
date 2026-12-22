import { Agent, Customer, Conversation, Message, SavedReply, Tag, AgentSettings, Workspace } from '../../../shared/src/types';
import type { InboxPage, InboxQuery } from '../services/inboxQuery';

/** What the inbox counts look at, per conversation. */
export type CountFields = Pick<Conversation, 'id' | 'status' | 'snoozedUntil' | 'reopenedAt' | 'assignedAgentId' | 'teamId' | 'brandId' | 'kind' | 'createdByAgentId' | 'unreadCountAgent' | 'bot' | 'aiAgent'>;

export interface IWorkspaceRepository {
  findById(id: string): Promise<Workspace | null>;
  findByApiKey(apiKey: string): Promise<Workspace | null>;
  findByAppId(appId: string): Promise<Workspace | null>;
  findAll(): Promise<Workspace[]>;
  create(workspace: Omit<Workspace, 'id' | 'createdAt'>): Promise<Workspace>;
  update(id: string, updateData: Partial<Workspace>): Promise<Workspace | null>;
}

export interface IUserRepository {
  findById(id: string): Promise<Agent | null>;
  findByEmail(email: string): Promise<Agent | null>;
  verifyPassword(email: string, passwordPlain: string): Promise<{ agent: Agent; token: string } | null>;
  /** Is this email used by a teammate in any workspace? (Login finds people by email across workspaces.) */
  emailInUse(email: string): Promise<boolean>;
  create(agentData: Omit<Agent, 'id'> & { passwordPlain: string }): Promise<Agent>;
  update(id: string, updateData: Partial<Agent>): Promise<Agent | null>;
  /** Change someone's own password. null = the current password is wrong (or the person is gone). */
  changePassword(id: string, currentPlain: string, newPlain: string, changedAt: string): Promise<Agent | null>;
  findAll(): Promise<Agent[]>;
  delete(id: string): Promise<boolean>;
}

export interface ICustomerRepository {
  findById(id: string): Promise<Customer | null>;
  findByExternalId(externalId: string): Promise<Customer | null>;
  findOrCreate(id: string, defaultData: Omit<Customer, 'id'>): Promise<Customer>;
  create(customer: Customer): Promise<Customer>;
  update(id: string, updateData: Partial<Customer>): Promise<Customer | null>;
  findAll(): Promise<Customer[]>;
  delete(id: string): Promise<boolean>;
  count(): Promise<number>;
  findByIds(ids: string[]): Promise<Customer[]>;
  findByCompany(companyId: string): Promise<Customer[]>;
  /** Exact email, any case. */
  findByEmail(email: string): Promise<Customer | null>;
  /** Ids of customers with any of these words (any case) in their name, email, phone, ids or tags (Search). */
  findIdsMatchingAny(words: string[]): Promise<string[]>;
}

/** A customer's conversations (not issues, not merged): how many, how many open, and the latest change. */
export type CustomerConvStats = { n: number; open: number; last?: string };

export interface IConversationRepository {
  findById(id: string): Promise<Conversation | null>;
  findByTicketNumber(ticketNumber: string): Promise<Conversation | null>;
  create(conversation: Omit<Conversation, 'id' | 'ticketNumber' | 'createdAt' | 'updatedAt'>): Promise<Conversation>;
  /** `touch: false` leaves updatedAt alone (bookkeeping that isn't conversation activity, e.g. SLA clocks). */
  update(id: string, updateData: Partial<Conversation>, opts?: { touch?: boolean }): Promise<Conversation | null>;
  findAll(): Promise<Conversation[]>;
  /** The conversations a list asks for, filtered and sorted by the store (one page when `page.limit` is set). */
  query(q: InboxQuery, page?: InboxPage): Promise<Conversation[]>;
  count(q: InboxQuery): Promise<number>;
  /**
   * Just the fields counts need (no customer, no messages), for many conversations at once:
   * the left menu's and the state menu's numbers.
   */
  countFields(q: InboxQuery): Promise<CountFields[]>;
  /** Conversations in an email thread: any of these Message-IDs, in the customer's or a participant's thread. */
  findByEmailThread(messageIds: string[]): Promise<Conversation[]>;
  /** How many conversations are linked to each of these issues. */
  countLinkedToIssues(issueIds: string[]): Promise<Record<string, number>>;
  /** Per customer (Contacts, Companies): conversations, open ones, latest change. Merged ones, and issues unless asked, left out. */
  statsByCustomer(customerIds?: string[], opts?: { includeIssues?: boolean; includeMerged?: boolean }): Promise<Record<string, CustomerConvStats>>;
  /** Ticket types that conversations use. */
  usedTicketTypeIds(): Promise<string[]>;
  /** Once, at start-up: fill in "who wrote last" for conversations from before it was stored. Returns how many. */
  backfillLastMessages(): Promise<number>;
  delete(id: string): Promise<boolean>;
}

export interface IMessageRepository {
  findById(id: string): Promise<Message | null>;
  findByConversationId(conversationId: string, limit?: number, skip?: number): Promise<Message[]>;
  /** Every message in the workspace, oldest first (exports). */
  findAll(): Promise<Message[]>;
  create(message: Omit<Message, 'id' | 'createdAt'>): Promise<Message>;
  update(id: string, updateData: Partial<Message>): Promise<Message | null>;
  delete(id: string): Promise<boolean>;
  deleteByConversationId(conversationId: string): Promise<number>;
  /** Messages (not events) whose text, attachment names or tags contain ANY of the terms (case-insensitive). */
  searchByTerms(terms: string[], limit?: number): Promise<Message[]>;
  markConversationSeen(conversationId: string, role: 'customer' | 'agent'): Promise<void>;
  countMessages(conversationId: string): Promise<number>;
  /** Every message of these conversations, oldest first. */
  findByConversationIds(conversationIds: string[]): Promise<Message[]>;
  /** Internal notes that @mention this teammate. */
  findMentions(agentId: string): Promise<Message[]>;
  /** Teammates' public replies sent in this window (email alerts for unread replies), oldest first. */
  findTeamRepliesBetween(fromIso: string, toIso: string): Promise<Message[]>;
  /** Conversations with a message at or after this moment (Analytics). */
  conversationIdsWithMessagesSince(iso: string): Promise<string[]>;
  /** Messages sent in this window (either end optional), oldest first (exports). */
  findBetween(fromIso?: string, toIso?: string): Promise<Message[]>;
}

export interface ISavedReplyRepository {
  findAll(): Promise<SavedReply[]>;
  findByTrigger(trigger: string): Promise<SavedReply | null>;
  create(reply: Omit<SavedReply, 'id'>): Promise<SavedReply>;
  update(id: string, reply: Partial<SavedReply>): Promise<SavedReply | null>;
  delete(id: string): Promise<boolean>;
}

export interface ITagRepository {
  findAll(): Promise<Tag[]>;
  findByName(name: string): Promise<Tag | null>;
  create(tag: Omit<Tag, 'id'>): Promise<Tag>;
  delete(id: string): Promise<boolean>;
}

export interface ISettingsRepository {
  findByAgentId(agentId: string): Promise<AgentSettings | null>;
  save(settings: AgentSettings): Promise<AgentSettings>;
}
