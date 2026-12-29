export type TicketStatus = 'open' | 'waiting' | 'resolved' | 'closed' | 'archived' | 'merged';
export type TicketPriority = 'none' | 'low' | 'medium' | 'high' | 'critical'; // critical is shown as "Urgent"
export type TicketCategory = 'general' | 'bug' | 'payment' | 'subscription' | 'refund' | 'feature_request' | 'other';
/** admin = everything; support_agent = conversations, no workspace settings or data; light = read-only, internal notes only. */
export type UserRole = 'admin' | 'support_agent' | 'light';
/** conversation = customer chat, ticket = customer ticket, issue = internal tracker ticket */
export type ConversationKind = 'conversation' | 'ticket' | 'issue';

/** Categories of conversation events (status changes, assignment, ...) shown inline in the thread */
export type ConversationEventCategory = 'status' | 'assignment' | 'priority' | 'tags' | 'attributes' | 'tickets' | 'other';

/** Weekly opening hours + closures; times are "HH:MM" in the workspace timezone. */
export interface OfficeHours {
  timezone: string;                                   // IANA, e.g. "Asia/Kolkata"
  intervals: { days: number[]; start: string; end: string }[]; // days: 0=Sun..6=Sat; empty list = 24/7
  closures: { date: string; label?: string }[];       // date: YYYY-MM-DD
}

/** What customers are told about reply speed in the Messenger */
export type ReplyTime = 'asap' | 'minutes' | 'hours' | 'day';

export interface Workspace {
  id: string;
  appId?: string;                  // public Messenger App ID, e.g. "x7k2m9pq" (install code, X-Workspace-Id)
  name: string;
  subdomain?: string;
  apiKey: string;
  createdAt: string;
  officeHours?: OfficeHours;
  replyTime?: ReplyTime;
  // Settings > General
  customerFacingName?: string;     // shown to customers in the Messenger; defaults to name
  timezone?: string;               // IANA; office hours use this zone
  showAttribution?: boolean;       // "Powered by Chai Shots" in the Messenger (default true)
  attributionText?: string;        // custom attribution text (default "Powered by Chai Shots")
  showStateToCustomer?: boolean;   // post "Ticket in progress / Waiting on you / Ticket resolved / Conversation closed" lines in the Messenger (default true)
  sla?: SlaPolicy;                 // response-time targets (Settings › SLAs)
  csatEnabled?: boolean;           // ask customers to rate resolved conversations (default true)
  defaultTeamId?: string;          // new customer conversations go to this team inbox (Settings › Teams)
  customerAttributes?: CustomAttributeDef[]; // custom people data (Settings › People data)
  ticketTypes?: TicketTypeDef[];   // Settings › Tickets › Ticket types
  contactSegments?: ContactSegment[]; // Contacts › saved segments
  email?: EmailSettings;           // Settings › Channels › Email (passwords never leave the server)
  snoozeOptions?: SnoozePreset[];  // custom snooze list (default list used when empty)
  // Settings > Office hours
  replyTimeNotice?: boolean;       // auto-tell customers the reply time when they start a conversation (default true)
  // Settings > Integrations (secrets are never sent to the browser)
  integrations?: {
    slack?: SlackIntegration;
    webhook?: WebhookIntegration;
    giphy?: GiphyIntegration;     // GIF search (Messenger, SDKs, reply box); the key stays on the server
  };
  // Settings > Messenger Live Chat
  messenger?: Partial<MessengerAppearance>;
  identitySecret?: string;          // HMAC key for identity verification (server-side only)
  identityEnforced?: boolean;       // reject logged-in users without a valid user_hash
  allowedDomains?: string[];        // empty = the Messenger may load on any site
  installations?: MessengerInstallation[];
  chatFlow?: ChatFlowSettings;
  ai?: AiSettings;                 // Settings › AI assistant (the API key never leaves the server)
  aiAgent?: Partial<AiAgentSettings>; // Settings › AI Agent (off by default)
  security?: WorkspaceSecurity;       // Settings › Security › Workspace
  identitySecrets?: IdentitySecretKey[]; // Settings › Security › Messenger (replaces identitySecret)
  brands?: Brand[];
  /** Settings › Messenger › Mobile: Apple push for the native iOS SDK (the key never leaves the server). */
  mobilePush?: {
    apns?: { teamId: string; keyId: string; bundleId: string; key: string; enabled: boolean; updatedAt?: string; lastError?: string | null; lastSentAt?: string };
    /** Android SDK: Firebase Cloud Messaging with a service account (the private key never leaves the server). */
    fcm?: { projectId: string; clientEmail: string; privateKey: string; enabled: boolean; updatedAt?: string; lastError?: string | null; lastSentAt?: string };
  };                  // Settings › Brands (empty = one brand, the Messenger settings)
  apiTokens?: ApiToken[];            // Settings › Developers › REST API access tokens (hashes only)
  attachmentPolicy?: AttachmentPolicy;   // Settings › Security › Attachments
  assignment?: AssignmentSettings;       // Settings › Inbox › Assignments
  dataImports?: DataImportRecord[]; // Settings › Data › Imports & exports (newest first, last 50)
}

export type DataImportType = 'people' | 'conversations' | 'messages';
export interface DataImportRecord {
  id: string;
  type: DataImportType;
  fileName: string;
  at: string;
  byName?: string;
  rows: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
}

/** Settings › AI assistant: the model teammates use in the "Ask AI" panel. */
export type AiProvider = 'anthropic' | 'openai' | 'openai_compatible';
export interface AiSettings {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  baseUrl?: string;        // openai_compatible only, e.g. https://generativelanguage.googleapis.com/v1beta/openai
  apiKey?: string;         // stored server-side only
  instructions?: string;   // extra guidance added to every request (tone, policies, product facts)
  features?: AiFeatures;
  backup?: AiBackup;
  updatedAt?: string;
  updatedBy?: string;
}

/** The model used when the main one is busy, slow or failing. */
export interface AiBackup {
  provider: AiProvider;
  model: string;
  baseUrl?: string;
  apiKey?: string;         // stored server-side only; empty = the main key, only for the same provider and address
}

/** AI that runs on its own (Settings › AI assistant › Automations). */
export interface AiFeatures {
  handoffSummary: boolean;   // summarize a chat as an internal note when the bot hands it to the team
  suggestedReplies: boolean; // suggest replies above the composer when the customer is waiting
  autoTriage: boolean;       // set priority and add matching tags to new conversations
  translation: boolean;      // translate customers' messages into the team language, and replies into theirs
  teamLanguage: string;      // e.g. "English"
}

/** How the Messenger looks for customers (saved on the server, applied everywhere it's installed). */
export interface MessengerAppearance {
  brandName: string;
  themeColor: string;
  greeting: string;      // header subtitle when no reply time is set
  welcome: string;       // home screen message
  launcherPosition: 'right' | 'left';
  showLauncher: boolean; // false = open it from your own button via ChaiShots('show')
  autoLanguage?: boolean; // Settings › Multilingual: show the Messenger in each visitor's browser language
  // ── Appearance (Settings › Messenger › Widget › Appearance). Unset = how the Messenger always looked ──
  colorScheme?: 'light' | 'dark' | 'system'; // light (default) · dark · follow the customer's device
  themeColorDark?: string;   // primary colour in the dark theme (default: themeColor)
  bubbleStyle?: 'brand' | 'sky-blue' | 'classic'; // chat bubbles in the Inbox and every Messenger (default: brand colour)
  homeColor?: string;        // home screen background, e.g. black (default: themeColor); chats keep themeColor
  logoUrl?: string;          // header logo, instead of the first letter
  launcherLogoUrl?: string;  // image on the launcher, instead of the icon
  launcherIcon?: 'chat' | 'question' | 'headset';
  launcherLabel?: string;    // text pill next to the launcher, e.g. "Chat with us"
  launcherSize?: 'standard' | 'small';
  launcherSide?: number;     // px from the left/right edge on computers and tablets (default 12)
  launcherBottom?: number;   // px from the bottom (default 12)
  unreadBadge?: boolean;     // red count on the launcher when the team replied
  font?: MessengerFont;
  headerStyle?: 'gradient' | 'solid';
  headerGradient?: { to?: string; angle?: number }; // second colour + direction; unset = today's soft gradient
  corners?: 'rounded' | 'soft' | 'square';
  avatars?: { mode: 'online' | 'chosen' | 'none'; ids?: string[] }; // teammates in the header
  // Widget › Content (round 2); unset = today's Messenger
  home?: MessengerHome;
  /** allowNewWhileOpen false = one open chat per customer; otherwise maxOpen (1–20) caps open chats, unset = no limit.
   *  At the cap, "Send us a message" continues their latest open chat (enforced by the server). */
  /** messageLimit: most messages one customer may send per minute / per hour (0 or unset = no limit); over it the
   *  server answers 429 "You're sending messages too fast". Teammates aren't limited. */
  /** newChatsPerDay: most chats visitors who aren't signed in may start from one internet address in 24 hours (unset = no limit). */
  conversation?: { showReplyTime?: boolean; allowNewWhileOpen?: boolean; maxOpen?: number; messageLimit?: { perMinute?: number; perHour?: number }; newChatsPerDay?: number };
  visibility?: MessengerVisibility;
  chatHeader?: ChatHeaderSettings;
}
/** Settings › Messenger › Chat header: the line under the name at the top of a chat (website, iOS, Android).
 *  Empty text = the built-in wording, translated with the rest of the Messenger. Unset = carried over from the old settings. */
export interface ChatHeaderLine { show?: boolean; text?: string }
export interface ChatHeaderSettings {
  bot?: ChatHeaderLine;       // 1 · the chat flow bot is answering (was Chat flow › Subtitle)
  active?: ChatHeaderLine;    // 2 · the teammate who replied is online (or left < 5 minutes ago): "Active now"
  lastSeen?: ChatHeaderLine & { handBack?: number }; // 3 · the teammate who replied went offline: "Active {time} ago"; the customer
                              //     waiting that many minutes after they left → your company and line 4/5 instead (default 30, 0 = never)
  waiting?: ChatHeaderLine & { replyTime?: boolean }; // 4 · no teammate has replied yet (was Chat header text + Show reply time)
  away?: ChatHeaderLine;      // 5 · as 4, outside office hours
  closed?: ChatHeaderLine;    // 6 · the conversation is closed or resolved
}
export type MessengerHomeCard = 'issues' | 'start' | 'tickets' | 'help' | 'recent' | 'links';
export interface MessengerHome {
  cards?: MessengerHomeCard[];      // shown, in this order
  heading?: string;                 // replaces "Hello there!"
  subheading?: string;              // a second line under it, e.g. "How can we help?" (mobile SDKs: replaces it)
  showHeading?: boolean;            // false hides the heading (and its icon)
  greetUser?: boolean;              // "Hi Priya 👋" for logged-in users
  logo?: 'left' | 'center' | 'greeting' | 'hidden'; // iOS/Android home: where the logo goes (default top left)
  logoSize?: 'small' | 'medium' | 'large' | 'custom'; // iOS/Android home: logo height (default medium: 32pt, 48pt above the greeting)
  logoHeight?: number;                                // logoSize 'custom': the height in points (dp), 16–96
  startLabel?: string;              // replaces "Start a New Chat"
  links?: { label: string; url: string }[];
}
export interface MessengerVisibility {
  pages?: 'all' | 'only' | 'except';
  patterns?: string[];              // parts of the page address, e.g. /help or checkout
  audience?: 'everyone' | 'users' | 'visitors';
  schedule?: 'always' | 'office' | 'office-launcher';
  devices?: 'all' | 'desktop' | 'mobile';
}

export type MessengerFont = 'system' | 'inter' | 'roboto' | 'poppins' | 'lato' | 'open-sans' | 'nunito' | 'montserrat' | 'noto-sans';

/** A website or app where the Messenger has loaded (detected automatically). */
export interface MessengerInstallation {
  id: string;
  kind: 'website' | 'mobile';
  host: string;             // e.g. "shop.example.com" or "com.example.app (iOS)"
  platform?: string;        // web | ios | android | react-native
  firstSeenAt: string;
  lastSeenAt: string;
  lastUrl?: string;
  identifiedAt?: string;    // last time a logged-in (identified) user was seen there
  verifiedAt?: string;      // last time that identity carried a valid user_hash
}

/** A snooze menu entry. kind: hours/days use `amount`; days and the named ones land at 9:00 AM. */
export interface SnoozePreset {
  kind: 'hours' | 'days' | 'tomorrow' | 'next-week' | 'next-month';
  amount?: number;
  label?: string; // optional custom label; otherwise generated
}

export type IntegrationEvent = 'conversation.created' | 'message.customer' | 'message.agent' | 'conversation.state_changed';

/**
 * Settings › Brands: another brand served from this workspace. Its Messenger shows the brand's own name,
 * colour, logo and texts (anything unset falls back to the Messenger settings). The Messenger picks a
 * brand from ChaiShots('boot', { brand_id }) or, failing that, from the website's domain.
 */
export interface Brand {
  id: string;
  name: string;              // shown to customers and on conversations
  themeColor?: string;
  logoUrl?: string;
  greeting?: string;
  welcome?: string;
  domains: string[];         // e.g. ["shop.example.com"]; subdomains match too
  createdAt: string;
}

/** Settings › Developers: a REST API access token. Only a hash of the secret is stored. */
export interface ApiToken {
  id: string;
  name: string;
  hash: string;              // sha256 of the full token (server-side only)
  hint: string;              // last 4 characters, to tell tokens apart
  access: 'read' | 'write';  // read = GET requests only
  actAsId: string;           // the teammate replies and changes are made as
  createdAt: string;
  createdBy: string;
  lastUsedAt?: string;
}

/** Settings › Integrations › GIPHY: the API key for GIF search, kept with the workspace (not in code or .env). */
export interface GiphyIntegration {
  apiKey: string;
  connectedAt?: string;
  connectedBy?: string;
}

export interface SlackIntegration {
  webhookUrl: string;              // https://hooks.slack.com/services/... (server-side only)
  enabled: boolean;
  events: IntegrationEvent[];
  connectedAt?: string;
  connectedBy?: string;
  lastDeliveryAt?: string;
  lastError?: string | null;
}

export interface WebhookIntegration {
  url: string;                     // any https URL (server-side only)
  secret?: string;                 // used to sign payloads (HMAC-SHA256), server-side only
  enabled: boolean;
  events: IntegrationEvent[];
  connectedAt?: string;
  lastDeliveryAt?: string;
  lastError?: string | null;
}

export interface Agent {
  id: string;
  workspaceId?: string;
  email: string;
  name: string;
  avatar?: string;
  role: UserRole;
  status: 'online' | 'offline';
  away?: boolean;        // Away mode: not shown as online to customers, skipped by auto-assignment
  mentionsSeenAt?: string; // last time they opened the Mentions view (newer mentions count as unread)
  lastSeen?: string;
  createdAt?: string;
  // Public profile (Settings > Personal > Details)
  jobTitle?: string;
  department?: string;
  phone?: string;
  bio?: string;          // "Introduce yourself"
  calendarLink?: string;
  location?: string;     // e.g. "Hyderabad, India"
  timezone?: string;     // IANA, e.g. "Asia/Kolkata"
  twoFactorEnabled?: boolean; // signs in with an authenticator-app code too (Profile › Two-factor authentication)
  passwordChangedAt?: string;  // sign-ins from before this moment stop working
  awayReason?: string;        // why they're away (Settings › Inbox › Assignments › Away reasons)
  awayReassign?: boolean;     // "Away and reassigning": new customer replies go to someone else
  autoAway?: boolean;         // set away automatically after inactivity (comes back by itself)
}

// ── Assignments (Settings › Inbox › Assignments) ────────────────────────────

/**
 * Every option defaults to how the help desk already behaved, so turning nothing on changes nothing.
 */
export interface AssignmentSettings {
  /** New inbound conversations not assigned by the chat flow: auto = the default team's rule, or balanced
   *  across everyone (as before); team = that team inbox and its rule; agent = that teammate; none = unassigned */
  defaultAssignee?: { type: 'auto' | 'team' | 'agent' | 'none'; id?: string };
  selfAssignOnReply?: boolean;      // replying to an unassigned conversation assigns it to you (default off)
  showPresence?: boolean;           // "Sarah is viewing" in conversations (default on)
  awayReasons?: string[];           // what teammates can pick when going away
  awayReasonRequired?: boolean;     // they must pick one
  autoAway?: { enabled: boolean; minutes: number; reassign: boolean }; // away after inactivity
  assignmentLimit?: number | null;  // most open conversations a teammate is auto-assigned (null = no limit)
  reassign?: {
    appliesTo: 'all' | 'conversations' | 'tickets';
    onUnsnooze: { atCapacity: boolean; away: boolean; awayMode: 'away' | 'away_reassigning' };
  };
  updatedAt?: string;
}

// ── Security (Settings › Security) ──────────────────────────────────────────

export interface WorkspaceSecurity {
  require2fa?: boolean;           // every teammate must set up two-factor authentication
  contactEmail?: string;          // gets security alerts (2FA turned off, settings changed)
  ipAllowlist?: { enabled: boolean; ranges: string[] }; // dashboard + API only from these IPs / CIDR ranges
  sessionHours?: number | null;   // sign teammates out after this many hours (null = 7 days)
  sessionsRevokedAt?: string;     // "Sign everyone out": tokens issued before this stop working
  google?: { enabled: boolean; domains: string[] }; // Sign in with Google (GOOGLE_CLIENT_ID on the server)
  updatedAt?: string;
}

/** A key your server uses to sign user_hash (several, so one can be replaced without downtime). */
export interface IdentitySecretKey {
  id: string;
  name: string;
  secret: string;                 // server-side only; never sent to browsers except by "reveal"
  createdAt: string;
  createdBy?: string;
  lastUsedAt?: string;
}

/** What customers may send in the Messenger. */
export interface AttachmentPolicy {
  customerUploads: boolean;       // false = customers can't attach anything
  extraTypes: string[];           // extensions on top of the standard list, e.g. [".dwg", ".psd"]
  inputs: { files: boolean; mic: boolean; gifs?: boolean }; // Messenger buttons: paperclip, mic (speech to text), GIFs (unset = on)
}

export interface CustomerSession {
  country?: string;
  browser?: string;
  os?: string;
  device?: string;
  ip?: string;
  currentPage?: string;
  sessionDuration?: number; // in seconds
  firstSeen?: string;
  lastSeen?: string;
  totalConversations?: number;
  timezone?: string; // IANA zone from the Messenger's geo lookup, for the customer's local time
  sessions?: number;  // Messenger loads at least 30 minutes apart
  platform?: string;  // where the Messenger last loaded: web, ios, android…
  appVersion?: string; // mobile SDKs: the host app's version, e.g. "2.4.1 (118)"
  sdkVersion?: string; // mobile SDKs: e.g. "ios 0.1.0"
}

export interface Customer {
  id: string;            // User id: a UUID (e.g. 47f1664a-c15e-42fc-b74e-5046559f92db) for every new customer
  externalId?: string;   // your own system's user id for logged-in users (window.HelpDesk.userId)
  workspaceId?: string;
  name: string;
  email?: string;
  phone?: string;
  session: CustomerSession;
  tags: string[]; // tag names
  notes: string[]; // local inline notes or note IDs
  blocked?: boolean;     // can't send messages or start conversations (Block user)
  blockedAt?: string;
  companyId?: string;    // the company this person belongs to
  attributes?: Record<string, string | number | boolean>; // custom attributes (Settings › People data)
  events?: Record<string, CustomerEvent>; // things your app logged (mobile SDKs: logEvent), by name
}

/** One kind of event a contact did in your app, e.g. "checkout_failed": how often, first and last time. */
export interface CustomerEvent { count: number; first: string; last: string }

/** Contacts: one rule of a filter, e.g. { field: 'lastSeen', op: 'within', value: 30 } (days). */
export interface ContactFilter { field: string; op: string; value?: string | number | boolean }
/** Contacts › a saved segment: a name and its filters, shared with the team. */
export interface ContactSegment { id: string; name: string; base: 'everyone' | 'users' | 'leads'; filters: ContactFilter[]; createdBy?: string; createdAt: string }

/** Settings › Tickets › Ticket types: a kind of ticket with its own fields (like Intercom's ticket types). */
export type TicketFieldType = 'text' | 'longtext' | 'number' | 'list' | 'boolean' | 'date';
export interface TicketFieldDef {
  key: string;               // stable id, e.g. "order_number"
  label: string;             // "Order number"
  type: TicketFieldType;
  options?: string[];        // list type: the choices
  required?: boolean;        // must be filled in when the ticket is created
  customerVisible?: boolean; // customers fill it in on the Messenger form (otherwise teammates only)
}
export interface TicketTypeDef {
  id: string;
  name: string;              // "Bug report"
  emoji?: string;
  description?: string;      // shown to customers above the form
  customerCanCreate?: boolean; // offered in the Messenger as a form
  fields: TicketFieldDef[];
  archived?: boolean;        // no new tickets of this type; existing ones keep it
}
export type TicketFieldValues = Record<string, string | number | boolean>;

/** A custom field on people, defined once in Settings › People data and filled in per person. */
export interface CustomAttributeDef {
  key: string;           // stable id, e.g. "plan" (letters, digits, underscores)
  label: string;         // "Plan"
  type: 'text' | 'number' | 'boolean' | 'date' | 'list';
  options?: string[];    // list type: the choices
  archived?: boolean;    // hidden from the profile, values kept
}

/** A company people belong to (B2B support: see every conversation from the same account). */
export interface Company {
  id: string;
  workspaceId?: string;
  name: string;
  website?: string;
  plan?: string;
  size?: number;         // number of employees
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** How a team inbox hands out new conversations. */
export type AssignmentMethod = 'manual' | 'round_robin' | 'balanced';

/** A team inbox (Settings › Teams). Conversations belong to a team and, optionally, a teammate. */
export interface Team {
  id: string;
  workspaceId?: string;
  name: string;
  emoji?: string;
  memberIds: string[];
  assignment: {
    method: AssignmentMethod;  // manual: stays unassigned; round_robin: take turns; balanced: fewest open conversations
    capacity?: number;         // max open conversations per teammate before they're skipped (empty = no limit)
    lastAssignedId?: string;   // round robin: who got the last one
  };
  createdAt?: string;
  updatedAt?: string;
}

/** Workspace audit log (Settings › Audit log): who changed settings, teammates or data, and when. */
export interface AuditEntry {
  id: string;
  workspaceId?: string;
  action: string;        // e.g. "settings.updated", "teammate.role_changed", "data.exported"
  summary: string;       // "Changed SLA targets"
  actor: { id: string; name: string } | null;
  target?: string;       // what it was done to, e.g. a teammate's name
  details?: Record<string, unknown>;
  ip?: string;
  createdAt?: string;
}

export interface MessageReaction {
  agentId: string;
  agentName: string;
  emoji: string;
}

export interface Attachment {
  name: string;
  url: string;
  type: 'image' | 'pdf' | 'file';
  size?: number;
}

export interface Message {
  id: string;
  workspaceId?: string;
  conversationId: string;
  sender: {
    type: 'customer' | 'agent' | 'system'; // system = conversation event
    id: string;
    name: string;
    avatar?: string;
  };
  content: string;
  attachments?: Attachment[];
  isInternalNote: boolean; // Agent internal comments
  seen: boolean;
  seenAt?: string;
  delivered: boolean;
  reactions?: MessageReaction[];
  tags?: string[]; // tag names applied to this message
  createdAt: string;
  metadata?: any;
}

export interface Conversation {
  id: string;
  workspaceId?: string;
  ticketNumber: string; // TICKET-XXXX
  customer: Customer;
  assignedAgentId?: string;
  status: TicketStatus;
  priority: TicketPriority;
  category: TicketCategory;
  lastMessageSnippet?: string;   // teammates' preview (includes [Note] ...)
  customerSnippet?: string;      // customer-facing preview: last public message only
  unreadCountAgent: number;
  unreadCountCustomer: number;
  starred?: boolean;
  snoozedUntil?: string | null; // ISO time; conversation is snoozed while this is in the future
  ticketSubmitted?: boolean;     // Tickets: "Submitted" (the first state) until a teammate picks one; status stays 'open'
  reopenedAt?: string | null;   // Reopened: back in Open while its state stays Resolved/Closed (cleared by any state change)
  kind?: ConversationKind;        // defaults to 'conversation'
  title?: string;                 // tickets/issues
  description?: string;           // tickets/issues
  createdByAgentId?: string;      // set when a teammate creates it manually
  attributes?: { platforms?: string[]; rootCause?: string };
  ticketTypeId?: string;           // tickets: Settings › Ticket types
  brandId?: string;                // Settings › Brands: the brand the customer wrote to
  ticketFields?: TicketFieldValues; // tickets: values of that type's fields
  sharing?: 'shared' | 'internal'; // tickets: visible to the customer or internal only
  linkedIssueId?: string;          // conversations/tickets: the tracker issue this report belongs to
  reportCount?: number;            // issues (computed, not stored): how many conversations are linked to it
  lastMessageAt?: string;          // when the latest public message was sent (updatedAt also moves on status/assignment changes)
  lastMessageFrom?: 'customer' | 'team'; // who sent the latest public message (↩ avatar when it's the team)
  lastMessageBy?: { id: string; name: string }; // that sender (a teammate, the bot 'bot', the AI Agent…)
  participants?: string[];         // extra people (email addresses) who get every teammate reply by email
  participantThreadIds?: string[]; // Messenger conversations: Message-IDs of the participants' email thread
  aiAgent?: ConversationAiAgent;   // set while/after the AI Agent answered this conversation
  publicNotice?: string;           // issues: shown on the Messenger home while the issue is open ("We're aware of…")
  tags?: string[];                 // conversation tags (separate from the customer's tags)
  bot?: ConversationBotState;      // set while/after the chat-flow bot handled it
  mergedInto?: { id: string; ticketNumber: string; at: string; by?: string }; // set when merged into a primary conversation
  importedFrom?: { source: 'csv'; id: string; url?: string };  // Settings › Data › Imports (e.g. the Intercom conversation id)
  rating?: ConversationRating;     // CSAT: the customer's rating after it was resolved
  csatRequestedAt?: string;        // when the Messenger last asked for a rating
  sla?: ConversationSla;           // the reply the customer is waiting on (Settings › SLAs)
  teamId?: string;                 // team inbox it belongs to (Settings › Teams)
  channel?: 'messenger' | 'email'; // where the customer wrote in (default messenger)
  email?: ConversationEmail;       // email channel: subject + Message-IDs for threading
  language?: string;               // the customer's language when it isn't the team's (AI translation), e.g. "Spanish"
  createdAt: string;
  updatedAt: string;
}

/**
 * SLA clock for the reply the customer is waiting on. "first" = no teammate has replied yet,
 * "next" = the customer wrote again after a teammate's reply. Cleared once a teammate replies.
 */
export interface ConversationSla {
  kind: 'first' | 'next';
  startedAt: string;       // when the customer started waiting
  dueAt: string;           // startedAt + the target for the conversation's priority
  targetMinutes: number;
  breachedAt?: string;     // set once when the target is missed
}

/** Response-time targets per priority, in minutes (Settings › SLAs). */
export interface SlaPolicy {
  enabled: boolean;
  enabledAt?: string;      // only conversations waiting since then are measured
  firstResponseMinutes: Record<TicketPriority, number>;
  nextResponseMinutes: Record<TicketPriority, number>;
}

/** Email threading for a conversation that came in (or continues) by email. */
export interface ConversationEmail {
  subject: string;
  address: string;          // the customer's email address
  threadIds: string[];      // Message-IDs in this thread (ours and theirs), newest last
}

/**
 * Settings › Channels › Email. SMTP sends agent replies, missed-reply alerts and transcripts;
 * inbound mail arrives by IMAP polling or by a forwarding webhook and is threaded into tickets.
 */
export interface EmailSettings {
  enabled: boolean;
  fromName?: string;
  fromAddress?: string;
  smtp?: { host: string; port: number; secure: boolean; user?: string; password?: string };
  inbound?: {
    mode: 'none' | 'imap' | 'webhook';
    imap?: { host: string; port: number; secure: boolean; user: string; password?: string; mailbox?: string };
    webhookToken?: string;
    lastPolledAt?: string;
    lastError?: string | null;
  };
  missedReplyAlerts?: boolean;       // email customers replies they haven't seen (default true)
  missedReplyDelayMinutes?: number;  // wait this long first (default 5)
  transcripts?: boolean;             // email the transcript when a conversation is closed (default true)
  ticketUpdates?: boolean;           // email customers about their tickets: opened, waiting on you, resolved (default true)
  lastSentAt?: string;
  lastError?: string | null;
  enabledAt?: string;
}

/** Knowledge base: a group of articles (e.g. "Billing"). */
export interface HelpCollection {
  id: string;
  workspaceId?: string;
  name: string;
  description?: string;
  emoji?: string;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

/** Knowledge base article. Published ones show in the Messenger and inform Ask AI. */
export interface HelpArticle {
  id: string;
  workspaceId?: string;
  title: string;
  body: string;               // markdown
  collectionId?: string;
  state: 'draft' | 'published';
  authorId?: string;
  authorName?: string;
  views: number;
  helpful: number;
  notHelpful: number;
  publishedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Where an outbound message shows: the website Messenger, or the iOS / Android SDK. */
export type OutboundPlatform = 'web' | 'ios' | 'android';

/** One screen of a mobile carousel. */
export interface CarouselScreen {
  title: string;
  body: string;               // markdown
  imageUrl?: string;          // https
  button?: { label: string; url?: string }; // url: a web link or the app's own deep link (myapp://…); none = next screen / done
}

/** One question of a survey. */
export interface SurveyQuestion {
  id: string;                 // stable across edits, so answers stay matched to their question
  type: 'rating' | 'nps' | 'emoji' | 'choice' | 'text'; // rating 1–5 stars, nps 0–10, emoji 1–5 faces, choice, free text
  prompt: string;
  options?: string[];         // choice: 2–8 options
  multiple?: boolean;         // choice: people may pick several
  required?: boolean;         // can't be skipped
}

/** One task of a checklist (Settings › Proactive messages › Checklist). */
export interface ChecklistTask {
  id: string;                 // stable across edits, so progress stays matched to its task
  title: string;
  body?: string;              // markdown: what to do and why
  action?: { label: string; url: string }; // a button: a web link or the app's own deep link (myapp://…)
  doneWhen: 'click' | 'event'; // click: when they press the button or "Mark as done"; event: when the app or site logs `event`
  event?: string;             // doneWhen 'event': an event name, e.g. "invited_teammate"
}

/** One step of a product tour (website only): a popover pointing at an element of the page, or centred. */
export interface TourStep {
  id: string;
  title: string;
  body?: string;              // plain text, a sentence or two
  selector?: string;          // CSS selector of the element to point at; none = centred on the page
}

/** A person's answers to a survey: by question id; rating/nps/emoji a number, choice a list of options, text a string. */
export type SurveyAnswer = number | string | string[];

/**
 * Proactive (outbound) message: a chat message or a banner (website and apps), or a mobile-only push
 * notification or full-screen carousel.
 */
export interface OutboundMessage {
  id: string;
  workspaceId?: string;
  name: string;               // internal name
  kind: 'chat' | 'banner' | 'push' | 'carousel' | 'survey' | 'checklist' | 'tour';
  body: string;               // markdown (push: plain text; survey: optional intro)
  title?: string;             // push: the notification's title; survey: optional heading
  senderId?: string;          // chat: teammate it comes from
  link?: { label: string; url: string }; // banner: optional button; push: url opened on tap (label unused)
  bannerStyle?: 'info' | 'promo';
  screens?: CarouselScreen[]; // carousel: 1–5 screens
  questions?: SurveyQuestion[]; // survey: 1–10 questions, one per step
  thanks?: string;            // survey: shown after the last answer
  steps?: TourStep[];        // tour: 1–8 steps, website only, shown once
  tasks?: ChecklistTask[];    // checklist: 1–10 tasks, shown on the Messenger home until all are done or it's dismissed
  audience: {
    people: 'everyone' | 'leads' | 'users';
    platforms?: OutboundPlatform[]; // unset = website only (messages made before the apps could show them)
    pageUrl?: { op: 'contains' | 'equals' | 'starts_with'; value: string }; // website only
    attribute?: { key: string; value: string };
  };
  frequency: 'once' | 'every_page';  // once per person, or on every matching page until dismissed
  state: 'live' | 'paused';
  sentAt?: string;            // push: when it went out (sent once, when first set live)
  stats?: { sent: number; opened: number; replied: number; dismissed: number }; // survey: replied = completed; checklist: opened = started, replied = all done; tour: opened = went past step 1, replied = finished
  createdAt?: string;
  updatedAt?: string;
}

/** Customer satisfaction (CSAT): 1 = terrible … 5 = amazing. */
export interface ConversationRating {
  score: 1 | 2 | 3 | 4 | 5;
  comment?: string;
  at: string;
}

/** Where a customer is in the chat-flow bot. menu = choosing; confirm = "Did this solve your issue?"; done = solved; handoff = asked for a person. */
export interface ConversationBotState {
  state: 'menu' | 'confirm' | 'done' | 'handoff';
  node: string | null;   // option id whose sub-menu is showing (null = main menu)
  path: string[];        // labels clicked, e.g. ["My Account Information", "OTP Not Received"]
  version: number;       // flow version this chat started on
}

// ── Chat flow (Settings › Channels › Chat flow) ─────────────────────────────

export type ChatFlowQuestionType = 'name' | 'phone' | 'email' | 'text';
export interface ChatFlowQuestion {
  id: string;
  type: ChatFlowQuestionType;
  label: string;          // "Your mobile number (choose your country code)"
  placeholder: string;
  required: boolean;      // optional questions show "Skip"
}

/** A button in a menu: opens a sub-menu (children), shows an answer, or connects the visitor to an agent. */
export interface ChatFlowOption {
  id: string;
  label: string;
  kind: 'menu' | 'answer' | 'agent';
  prompt?: string;            // menu: message shown above its sub-options
  answer?: string;            // answer: markdown (**bold**, emoji, lists); agent: optional message before connecting (empty = the "Reply to No" text)
  children?: ChatFlowOption[];
  actions?: ChatFlowOptionActions; // answer / agent options: what else happens when tapped
  /**
   * Answer / agent options that hand the chat to the team: also post the reply-time message
   * ("Chai Shots will reply as soon as they can", Settings › Office hours)? Unset = yes for
   * "Connect to agent" (the customer is waiting for a person), no for an answer button whose answer
   * already says what happens next (e.g. "Delete account › Proceed").
   */
  replyNotice?: boolean;
}

/**
 * Extra things a button does when tapped (e.g. "Delete account › Proceed": make an urgent ticket for the
 * accounts team). An answer option with any of these goes to the team right after its answer, instead of
 * asking "Did this solve your issue?".
 */
export interface ChatFlowOptionActions {
  createTicket?: boolean;     // turn the chat into a ticket, titled with the path ("My Account › Delete Account › Proceed")
  priority?: TicketPriority;  // e.g. 'critical' (Urgent)
  tags?: string[];            // conversation tags to add
  teamId?: string;            // team inbox it goes to (a teammate is picked by the team's rule)
  assigneeId?: string;        // or straight to this teammate
}

export interface ChatFlow {
  enabled: boolean;
  botName: string;            // "Chai Shots Support"
  botSubtitle: string;        // "Here to help, anytime."
  welcome: string;            // first message
  askDetails: boolean;        // ask the questions below before the menu
  questions: ChatFlowQuestion[];
  defaultCountry: string;     // ISO code for the phone picker, e.g. "IN"
  detailsPlaceholder: string; // composer text while answering ("Enter details in the input field")
  menuPrompt: string;         // "Thanks, {name}! How can we help you today? Please select an option below."
  /** People whose details we already have (the form is skipped): greet them instead of thanking them. Unset = defaults. */
  knownWelcome?: string;      // "Hey {name} 👋 Welcome back!" (they have chatted before)
  knownFirstWelcome?: string; // "Hey {name} 👋 Welcome!" (their first chat: details came from the app or your user database)
  knownMenuPrompt?: string;   // "How can we help you today? Please select your issue type below." (also after Back)
  options: ChatFlowOption[];  // main categories
  askResolved: boolean;       // after an answer: "Did this solve your issue?"
  resolvedQuestion: string;
  yesLabel: string;
  noLabel: string;
  yesReply: string;
  noReply: string;
  /** After No, also post the reply-time message ("… will reply as soon as they can")? Unset = yes. */
  noReplyNotice?: boolean;
  showBack: boolean;
  backLabel: string;
  showRestart: boolean;
  restartLabel: string;
  restartMessage: string;     // "Let's start again!"
  restartPrompt: string;      // "Please select a support category."
  menuPlaceholder: string;    // composer text while in the menus ("We are here to help you")
}

/** Stored on the workspace: edits go to the draft; Publish copies it live. */
export interface ChatFlowSettings {
  draft: ChatFlow;
  published: ChatFlow | null;
  version: number;            // bumps on every publish
  publishedAt?: string;
  updatedAt?: string;
}

/** What a macro does to the conversation when it's applied (on send, or right away when it has no text). */
export interface MacroActions {
  status?: TicketStatus;
  priority?: TicketPriority;
  assignTo?: string;          // teammate id, 'me', or 'unassigned'
  addTags?: string[];         // tag names
  snoozeMinutes?: number;     // snooze for this long
}

export interface SavedReply {
  id: string;
  workspaceId?: string;
  trigger: string; // e.g. /refund
  title: string;
  content: string; // markdown text; may be empty for an action-only macro
  actions?: MacroActions;
  availableFor?: 'everyone' | 'myself' | 'teams';
  availableWhen?: ('starting_conversations' | 'replying' | 'adding_notes')[];
  creator?: {
    id: string;
    name: string;
    avatar?: string;
  };
  createdAt?: string;
}

export interface Tag {
  id: string;
  workspaceId?: string;
  name: string;
  color: string; // hex or CSS color
}

export interface BusinessHours {
  enabled: boolean;
  start: string; // e.g. "09:00"
  end: string;   // e.g. "17:00"
  timezone: string;
  days: number[]; // [1, 2, 3, 4, 5] (Monday-Friday)
}

export interface AgentSettings {
  agentId: string;
  workspaceId?: string;
  theme: 'light' | 'dark';
  notifications: {
    desktop: boolean;
    sound: boolean;
    browser: boolean;
  };
  timezone: string;
  language: string;
  autoAssign: boolean;
  businessHours: BusinessHours;
}

// WebSocket Event Definitions
export interface ServerToClientEvents {
  'message:new': (message: Message) => void;
  'message:update': (message: Message) => void;
  'message:deleted': (messageId: string, conversationId: string) => void;
  'message:seen': (payload: { conversationId: string; seenAt: string; role: 'customer' | 'agent' }) => void;
  'message:typing': (payload: { conversationId: string; senderType: 'customer' | 'agent'; senderName: string; isTyping: boolean }) => void;
  'conversation:new': (conversation: Conversation) => void;
  'conversation:update': (conversation: Conversation) => void;
  'conversation:deleted': (conversationId: string) => void;
  'conversation:assigned': (payload: { conversationId: string; agentId?: string; agentName?: string }) => void;
  'conversation:closed': (payload: { conversationId: string; closedBy: string }) => void;
  'agent:online': (payload: { agentId: string; name: string }) => void;
  'agent:offline': (payload: { agentId: string }) => void;
}

export interface ClientToServerEvents {
  'join': (room: string) => void;
  'leave': (room: string) => void;
  'typing': (payload: { conversationId: string; senderType: 'customer' | 'agent'; senderName: string; isTyping: boolean }) => void;
  'seen': (payload: { conversationId: string; role: 'customer' | 'agent' }) => void;
}

/**
 * A side conversation: an email thread with someone outside the team (a supplier, another department)
 * started from a conversation. Its messages are internal notes in that conversation (metadata.side),
 * so the customer never sees them.
 */
export interface SideConversation {
  id: string;
  workspaceId?: string;
  conversationId: string;
  number: number;              // 1, 2, … within the conversation (subject tag "[#41153/2]")
  to: string;                  // their email address
  subject: string;
  threadIds: string[];         // Message-IDs, newest last
  createdBy?: { id: string; name: string };
  lastMessageAt?: string;
  messageCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Settings › AI Agent: an AI teammate that answers customers itself (from the knowledge base) and hands
 * the conversation to a person when it can't help. Off by default.
 */
/** Something the team taught the AI Agent: when customers ask this, reply that. */
export interface AiTraining {
  id: string;
  question: string;                   // what customers ask, in one or more wordings
  answer: string;
  exact: boolean;                     // send the answer word for word (else the AI puts it in its own words)
  enabled: boolean;
}

/** Details the AI Agent asks for before it hands this kind of problem to the team. */
export interface AiCollect {
  id: string;
  topic: string;                      // "Paid but still locked, money deducted"
  details: string;                    // "payment ID, date, registered mobile number"
}

/** Something that's true now or every week: "New episodes every Friday at 6 PM", "Today: UPI payments are slow". */
export interface AiNote {
  id: string;
  text: string;
  from?: string;                      // YYYY-MM-DD in the workspace's time zone; empty = already
  until?: string;                     // last day, included; empty = always
}

/** A reply found in finished chats, waiting for an admin to add or skip it. */
export interface AiSuggestion {
  id: string;
  workspaceId?: string;
  question: string;
  answer: string;
  chats: string[];                    // conversations it was asked in
  varies?: boolean;                   // teammates answered it differently
  state: 'new' | 'skipped';
  createdAt?: string;
  updatedAt?: string;
}

export interface AiAgentSettings {
  enabled: boolean;
  name: string;                       // shown to customers, e.g. "AI Agent"
  answerFrom: 'knowledge' | 'general'; // only from help articles, or general knowledge too
  minConfidence: number;              // 0–1: below this, hand over instead of answering
  maxReplies: number;                 // per conversation, then hand over
  handoffTopics: string[];            // words/topics that always go to a person (refund, legal…)
  handoffMessage: string;             // what the customer sees when it hands over
  channels: { messenger: boolean; email: boolean };
  afterChatFlow: boolean;             // also answer chats the chat-flow bot hands to the team
  askFeedback: boolean;               // "Did that answer your question?" under each answer
  guidance: string;                   // how it should behave: tone, rules, facts about the business
  training: AiTraining[];             // taught replies; they win over help articles
  notes: AiNote[];                    // the routine and what's going on today; they win over everything else
  learnDaily: boolean;                // look for new replies in finished chats once a day
  when: 'always' | 'away';            // take new conversations any time, or only outside office hours
  awayMessage: string;                // hand-over message outside office hours; {time} = when the team is back
  collect: AiCollect[];               // details to ask for before handing over
  useDevice: boolean;                 // tell it the customer's phone/browser and app version
  useIssues: boolean;                 // tell it about open issues with a public notice
  useCountry?: boolean;               // tell it the customer's country (from their internet address), for steps that differ by country
  onlyOnTopic?: boolean;              // decline questions that aren't about your business, without handing over
  keepHelpingAway: boolean;           // outside office hours, keep answering after handing over
}

export interface ConversationAiAgent {
  state: 'active' | 'resolved' | 'handoff';
  replies: number;
  startedAt: string;
  endedAt?: string;
  reason?: string;                    // why it handed over
  collecting?: { asked: number; must?: string }; // asking for details before handing over; must = why it has to go to a person
  takenOver?: boolean;                // a teammate took it: the AI stays out
  offTopic?: number;                  // questions it declined as not about your business
}
