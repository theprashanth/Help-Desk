import { getChatFlow, saveChatFlowDraft, publishChatFlow, discardChatFlowDraft, startChatFlow, chatFlowAction, passToChatFlow } from '../controllers/chatFlow';
import { searchGifs, messengerGifs } from '../controllers/gifs';
import { uploadMessengerLogo, importStyle } from '../controllers/messengerLook';
import { getAssignment, updateAssignment } from '../controllers/assignment';
import {
  loginSecondFactor, authMethods, googleSignIn, twoFactorStatus, twoFactorSetup, twoFactorEnable, twoFactorDisable,
  twoFactorNewBackupCodes, resetTeammateTwoFactor, getSecurity, updateSecurity, signOutEveryone, listIdentityKeys,
  createIdentityKey, revealIdentityKey, deleteIdentityKey, getAttachmentPolicy, updateAttachmentPolicy,
} from '../controllers/security';
import { Router, text as textBody } from 'express';
import { authenticateJWT, optionalJWT, requireFullSeat, requireAdmin } from '../middleware/auth';
import { getEmailSettings, saveEmailSettings, sendTestEmail, pollNow, inboundWebhook } from '../controllers/emailChannel';
import { listHelpAdmin, searchHelpAdmin, createCollection, updateCollection, deleteCollection, createArticle, updateArticle, deleteArticle, helpHome, helpSearch, helpCollection, helpArticle, helpFeedback, importArticles } from '../controllers/help';
import { listOutbound, createOutbound, updateOutbound, deleteOutbound, matchOutbound, outboundEvent, surveyAnswers, listSurveyResponses, checklistTaskDone, listChecklistProgress } from '../controllers/outbound';
import { getBrands, saveBrands } from '../controllers/brands';
import { registerPushToken as registerCustomerPushToken, getMobilePush, saveMobilePush, deleteMobilePush, testMobilePush, getAndroidPush, saveAndroidPush, deleteAndroidPush } from '../controllers/mobilePush';
import { listApiTokens, createApiToken, deleteApiToken } from '../controllers/developers';
import { getTicketTypes, saveTicketTypes, messengerTicketTypes } from '../controllers/ticketTypes';
import { listTeams, createTeam, updateTeam, deleteTeam, setDefaultTeam, getAttributeDefs, saveAttributeDefs, listCompanies, exportCompanies, getCompany, createCompany, updateCompany, deleteCompany, getAuditLog } from '../controllers/org';
import { upload } from '../middleware/upload';
import { rateLimit } from '../middleware/rateLimit';
import { 
  login, changePassword, getProfile, getSettings, updateSettings, getAgents, updateProfile,
  createAgent, updateAgent, deleteAgent, uploadAvatar, deleteAvatar, updateStatus, markMentionsSeen, signup,
  registerPushToken, unregisterPushToken, getWebPush, saveWebPush, deleteWebPush, testWebPush } from '../controllers/auth';
import { getAiSettings, saveAiSettings, testAiSettings, askAi, suggestRepliesHandler, summarizeHandler, translateHandler, composeHandler } from '../controllers/ai';
import { previewImport, runDataImport, listImports, downloadExport } from '../controllers/data';
import { 
  getTickets, getTicket, createTicket, updateTicket, assignTicket, 
  updateCustomerProfile, getSavedReplies, createSavedReply, updateSavedReply, 
  deleteSavedReply, getTags, createTag, deleteTag, getCustomerTickets, mergeTickets,
  createManualTicket, getInboxCounts, searchCustomers, directorySearch,
  importSavedReplies, convertToTicket, linkIssue, getLinkedConversations, broadcastIssueUpdate, draftIssueBroadcast
} from '../controllers/tickets';
import { setParticipants, getSideConversations, createSideConversation, replySide } from '../controllers/participants';
import { getAiAgentSettings, saveAiAgentSettings, testAiAgent, getLearning, runLearning, decideSuggestion, parseTrainingFile, aiAgentStats, takeOverFromAi, aiFeedback } from '../controllers/aiAgent';
import { listContacts, exportContacts, getContact, deleteContact, mergeContacts, listSegments, createSegment, updateSegment, deleteSegment, bulkContacts } from '../controllers/contacts';
import { 
  getMessages, createMessage, rateConversation, addReaction, deleteMessage, uploadFiles, markSeen, updateMessageTags
} from '../controllers/messages';
import { getAnalytics, getUserCounts } from '../controllers/analytics';
import { getOfficeHours, updateOfficeHours, getPublicWorkspace, getWorkspace, updateWorkspace } from '../controllers/workspace';
import {
  getIntegrations, updateSlack, disconnectSlack, testSlack, updateWebhook, disconnectWebhook, testWebhook, updateGiphy, disconnectGiphy
} from '../controllers/integrations';
import { resetDatabase, seedData, simulateActivity } from '../controllers/simulation';

import { resolveTenant } from '../middleware/tenant.middleware';
import { getStateCounts, bulkUpdate } from '../controllers/bulk';
import { searchConversations } from '../controllers/search';
import {
  requireKnownWorkspace, getMessengerSettings, updateMessengerSettings, getIdentitySecret,
  rotateIdentitySecret, removeInstallation, messengerPing, myConversations, knownIssues, messengerI18n, logCustomerEvent
} from '../controllers/messenger';

const router = Router();

// Apply tenant context resolution to all API paths
router.use(resolveTenant);

// ── Abuse limits (per IP) ──
// Password guessing: 10 tries per email per 15 minutes, and 40 per network
const loginPerEmail = rateLimit({ windowMs: 15 * 60_000, max: 10, key: req => `${req.ip}|${String(req.body?.email || '').toLowerCase()}`, message: 'Too many sign-in attempts. Wait 15 minutes and try again.' });
const loginPerIp = rateLimit({ windowMs: 15 * 60_000, max: 40, message: 'Too many sign-in attempts from this network. Wait 15 minutes and try again.' });
// What visitors can send without signing in (chats, messages, button taps): generous for people, not for scripts
const publicWrites = rateLimit({ windowMs: 60_000, max: 60 });
const publicUploads = rateLimit({ windowMs: 10 * 60_000, max: 30, message: 'Too many files. Wait a few minutes and try again.' });
/** A teammate (signed in) or a Messenger visitor of a real workspace (X-Workspace-Id + their X-Customer-Id). */
const uploader = (req: any, res: any, next: any) => {
  if (req.user) return next();
  if (typeof req.headers['x-workspace-id'] !== 'string' || typeof req.headers['x-customer-id'] !== 'string' || !req.headers['x-customer-id']) {
    return res.status(401).json({ error: 'Not allowed to upload files' });
  }
  return publicUploads(req, res, next);
};
/** One file, with a readable error when it's too big or a type that can't be attached. */
const singleFile = (req: any, res: any, next: any) => upload.single('file')(req, res, (err: any) => {
  if (!err) return next();
  const tooBig = err?.code === 'LIMIT_FILE_SIZE';
  return res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That file is too big (20 MB at most).' : err.message || 'Upload failed' });
});

// --- Root API status ---
router.get('/', (req, res) => {
  res.json({ status: 'healthy', message: 'Help Desk API root' });
});

// --- Auth Routes ---
router.post('/auth/login', loginPerIp, loginPerEmail, login);
// Settings › Security: sign-in steps, two-factor authentication, Google sign-in
const twoFactorTries = rateLimit({ windowMs: 15 * 60_000, max: 10, key: req => `${req.ip}|2fa|${String(req.body?.ticket || '').slice(-24)}`, message: 'Too many code attempts. Wait 15 minutes and try again.' });
router.post('/auth/login/2fa', loginPerIp, twoFactorTries, loginSecondFactor);
router.get('/auth/methods', authMethods);
router.post('/auth/google', loginPerIp, googleSignIn);
router.get('/auth/2fa', authenticateJWT, twoFactorStatus);
router.post('/auth/2fa/setup', authenticateJWT, twoFactorSetup);
router.post('/auth/2fa/enable', authenticateJWT, twoFactorTries, twoFactorEnable);
router.post('/auth/2fa/disable', authenticateJWT, twoFactorTries, twoFactorDisable);
router.post('/auth/2fa/backup-codes', authenticateJWT, twoFactorTries, twoFactorNewBackupCodes);
router.post('/auth/agents/:id/2fa/reset', authenticateJWT, resetTeammateTwoFactor); // admins
router.get('/assignment', authenticateJWT, getAssignment);                           // Settings › Inbox › Assignments
router.put('/assignment', authenticateJWT, updateAssignment);                        // admins
router.get('/security', authenticateJWT, getSecurity);                               // admins
router.put('/security', authenticateJWT, updateSecurity);                            // admins
router.post('/security/sign-out-everyone', authenticateJWT, signOutEveryone);        // admins
router.get('/security/identity-keys', authenticateJWT, listIdentityKeys);            // admins
router.post('/security/identity-keys', authenticateJWT, createIdentityKey);          // admins
router.get('/security/identity-keys/:id/secret', authenticateJWT, revealIdentityKey); // admins
router.delete('/security/identity-keys/:id', authenticateJWT, deleteIdentityKey);    // admins
router.get('/security/attachments', authenticateJWT, getAttachmentPolicy);
router.put('/security/attachments', authenticateJWT, updateAttachmentPolicy);         // admins
router.post('/auth/signup', signup); // public: create a new workspace and its first admin
router.get('/auth/profile', authenticateJWT, getProfile);
router.put('/auth/profile', authenticateJWT, updateProfile);
const passwordTries = rateLimit({ windowMs: 15 * 60_000, max: 10, key: (req: any) => `password|${req.user?.id}`, message: 'Too many tries. Wait 15 minutes and try again.' });
router.put('/auth/password', authenticateJWT, passwordTries, changePassword); // { currentPassword, newPassword }
router.put('/auth/profile/status', authenticateJWT, updateStatus);   // { away }
router.put('/auth/profile/mentions-seen', authenticateJWT, markMentionsSeen);
router.post('/auth/push-token', authenticateJWT, registerPushToken);     // mobile app: { token, platform }
router.delete('/auth/push-token', authenticateJWT, unregisterPushToken); // mobile app sign-out: { token }
router.get('/auth/web-push', authenticateJWT, getWebPush);          // dashboard: web notifications on this browser?
router.post('/auth/web-push', authenticateJWT, saveWebPush);        // { subscription }
router.delete('/auth/web-push', authenticateJWT, deleteWebPush);    // { endpoint }
router.post('/auth/web-push/test', authenticateJWT, testWebPush);
// Settings › AI assistant + the Ask AI panel
router.get('/ai/settings', authenticateJWT, getAiSettings);
router.put('/ai/settings', authenticateJWT, saveAiSettings);
router.post('/ai/test', authenticateJWT, testAiSettings);
router.post('/ai/ask', authenticateJWT, askAi);
router.post('/ai/suggest', authenticateJWT, requireFullSeat, suggestRepliesHandler);
router.post('/ai/summarize', authenticateJWT, summarizeHandler);
router.post('/ai/translate', authenticateJWT, requireFullSeat, translateHandler);
router.post('/ai/compose', authenticateJWT, requireFullSeat, composeHandler);   // reply box ⋯ › AI Compose
router.get('/gifs', authenticateJWT, searchGifs);                              // reply box ⋯ › GIFs (GIPHY_API_KEY)
router.post('/tickets/:id/chat-flow', authenticateJWT, requireFullSeat, passToChatFlow); // reply box ⋯ › Workflows
router.get('/ai-agent/settings', authenticateJWT, getAiAgentSettings); // Settings › AI Agent
router.put('/ai-agent/settings', authenticateJWT, requireAdmin, saveAiAgentSettings);
router.post('/ai-agent/test', authenticateJWT, requireFullSeat, testAiAgent); // what it would answer
router.get('/ai-agent/stats', authenticateJWT, aiAgentStats);
router.get('/ai-agent/learning', authenticateJWT, requireAdmin, getLearning); // Settings › AI Agent › Learn from your chats
router.post('/ai-agent/learning', authenticateJWT, requireAdmin, runLearning);
router.post('/ai-agent/learning/:id', authenticateJWT, requireAdmin, decideSuggestion);
router.post('/tickets/:id/ai-takeover', authenticateJWT, requireFullSeat, takeOverFromAi); // a teammate takes over
router.post('/messenger/ai-feedback', publicWrites, requireKnownWorkspace, aiFeedback); // public: Yes / No / Talk to a person
// Settings › Data › Imports & exports (CSV uploads are sent as text/csv)
const csvUpload = textBody({ type: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'], limit: '25mb' });
router.post('/data/imports/preview', authenticateJWT, csvUpload, previewImport);
router.post('/data/imports', authenticateJWT, csvUpload, runDataImport);
router.get('/data/imports', authenticateJWT, listImports);
router.post('/ai-agent/training/parse', authenticateJWT, requireAdmin, csvUpload, parseTrainingFile); // Settings › AI Agent › Import
router.get('/data/exports/:type', authenticateJWT, downloadExport);
router.post('/auth/profile/avatar', authenticateJWT, uploadAvatar);   // multipart field "avatar", images ≤ 2 MB
router.delete('/auth/profile/avatar', authenticateJWT, deleteAvatar);
router.get('/auth/settings', authenticateJWT, getSettings);
router.put('/auth/settings', authenticateJWT, updateSettings);
router.get('/auth/agents', authenticateJWT, getAgents);
router.post('/auth/agents', authenticateJWT, createAgent);       // admin only (checked in controller)
router.put('/auth/agents/:id', authenticateJWT, updateAgent);    // admin only
router.delete('/auth/agents/:id', authenticateJWT, deleteAgent); // admin only

// --- Workspace settings ---
router.get('/workspace/office-hours', getOfficeHours);           // public: Messenger widget reads it
router.put('/workspace/office-hours', authenticateJWT, updateOfficeHours); // admin only
router.get('/workspace/public', getPublicWorkspace);              // public: Messenger widget
router.get('/workspace', authenticateJWT, getWorkspace);
router.put('/workspace', authenticateJWT, updateWorkspace);         // admin only

// --- Integrations (reads: any teammate; writes: admin only) ---
router.get('/integrations', authenticateJWT, getIntegrations);
router.put('/integrations/slack', authenticateJWT, updateSlack);
router.delete('/integrations/slack', authenticateJWT, disconnectSlack);
router.post('/integrations/slack/test', authenticateJWT, testSlack);
router.put('/integrations/webhook', authenticateJWT, updateWebhook);
router.delete('/integrations/webhook', authenticateJWT, disconnectWebhook);
router.post('/integrations/webhook/test', authenticateJWT, testWebhook);
router.put('/integrations/giphy', authenticateJWT, updateGiphy);                  // admins: GIF search key
router.delete('/integrations/giphy', authenticateJWT, disconnectGiphy);

// --- Ticket / Conversation Routes ---
// Messenger Live Chat (Settings) + the public boot ping the embedded Messenger sends
router.get('/messenger/settings', authenticateJWT, getMessengerSettings);
router.put('/messenger/settings', authenticateJWT, updateMessengerSettings);
// Settings › Messenger › Conversation: the address the server sees for you (to check the per-address limit works behind your proxy)
router.get('/messenger/your-address', authenticateJWT, async (req, res) => {
  const { addressOf } = await import('../services/newChatLimit');
  res.json({ address: (req.ip || '').replace(/^::ffff:/i, ''), usable: !!addressOf(req) });
});
router.post('/messenger/logo', authenticateJWT, uploadMessengerLogo);       // admins: Widget › Appearance logos
router.post('/messenger/import-style', authenticateJWT, importStyle);        // admins: brand colour + logo from your website
router.get('/messenger/identity-secret', authenticateJWT, getIdentitySecret);
router.post('/messenger/identity-secret/rotate', authenticateJWT, rotateIdentitySecret);
router.delete('/messenger/installations/:id', authenticateJWT, removeInstallation);
router.post('/messenger/ping', publicWrites, requireKnownWorkspace, messengerPing);
router.get('/messenger/gifs', publicWrites, requireKnownWorkspace, messengerGifs);  // public: customers' GIF picker
router.post('/messenger/events', publicWrites, requireKnownWorkspace, logCustomerEvent); // public: mobile SDKs' logEvent
router.post('/messenger/push-token', publicWrites, requireKnownWorkspace, registerCustomerPushToken); // public: iOS SDK device tokens
router.get('/messenger/push', authenticateJWT, requireAdmin, getMobilePush);       // Settings › Messenger › Mobile
router.put('/messenger/push', authenticateJWT, requireAdmin, saveMobilePush);
router.delete('/messenger/push', authenticateJWT, requireAdmin, deleteMobilePush);
router.post('/messenger/push/test', authenticateJWT, requireAdmin, testMobilePush);
router.get('/messenger/push/android', authenticateJWT, requireAdmin, getAndroidPush);   // Firebase Cloud Messaging
router.put('/messenger/push/android', authenticateJWT, requireAdmin, saveAndroidPush);
router.delete('/messenger/push/android', authenticateJWT, requireAdmin, deleteAndroidPush);
router.get('/messenger/conversations', requireKnownWorkspace, myConversations); // public: the visitor's own (X-Customer-Id)
router.get('/messenger/known-issues', requireKnownWorkspace, knownIssues);      // public: open issues' notices
router.get('/messenger/i18n', requireKnownWorkspace, messengerI18n);            // public: Messenger text in a language

// Chat flow (Settings › Channels › Chat flow) + the Messenger running it
router.get('/chat-flow', authenticateJWT, getChatFlow);
router.put('/chat-flow', authenticateJWT, saveChatFlowDraft);
router.post('/chat-flow/publish', authenticateJWT, publishChatFlow);
router.post('/chat-flow/discard', authenticateJWT, discardChatFlowDraft);
router.post('/chat-flow/start', publicWrites, requireKnownWorkspace, startChatFlow);     // public: visitor finished the details form
router.post('/chat-flow/action', publicWrites, requireKnownWorkspace, chatFlowAction);   // public: visitor tapped a button
router.get('/search', authenticateJWT, searchConversations); // full search: messages, notes, tickets, customers, tags
router.get('/tickets/state-counts', authenticateJWT, getStateCounts); // counts per state for the list's state menu
router.post('/tickets/bulk', authenticateJWT, requireFullSeat, bulkUpdate); // bulk close/snooze/assign/priority/category/tag/delete
router.get('/tickets', authenticateJWT, getTickets);
router.get('/tickets/:id', optionalJWT, getTicket); // Let guest fetch single ticket details if needed
router.post('/tickets', publicWrites, requireKnownWorkspace, createTicket); // Guest can create conversations
router.post('/tickets/manual', authenticateJWT, requireFullSeat, createManualTicket); // Teammate creates a conversation/ticket/issue
router.get('/inbox/counts', authenticateJWT, getInboxCounts);
router.get('/customers/directory', authenticateJWT, directorySearch); // teammates: your user database, exact match
router.get('/customers', authenticateJWT, searchCustomers);
router.get('/contacts', authenticateJWT, listContacts); // Contacts page: search, filter, sort, page
router.get('/contacts/export.csv', authenticateJWT, requireFullSeat, exportContacts);
router.get('/contacts/segments', authenticateJWT, listSegments);                       // side panel: segments + counts
router.post('/contacts/segments', authenticateJWT, requireFullSeat, createSegment);    // save the current view
router.put('/contacts/segments/:id', authenticateJWT, requireFullSeat, updateSegment);
router.delete('/contacts/segments/:id', authenticateJWT, requireFullSeat, deleteSegment);
router.post('/contacts/bulk', authenticateJWT, requireFullSeat, bulkContacts);         // add/remove tag, new message
router.get('/contacts/:id', authenticateJWT, getContact); // one person: profile, conversations, pages
router.delete('/contacts/:id', authenticateJWT, requireAdmin, deleteContact); // the person and all their conversations
router.post('/contacts/merge', authenticateJWT, requireFullSeat, mergeContacts); // same person known twice
router.put('/tickets/:id', authenticateJWT, requireFullSeat, updateTicket);
router.put('/tickets/:id/assign', authenticateJWT, requireFullSeat, assignTicket);
router.post('/tickets/:id/convert', authenticateJWT, requireFullSeat, convertToTicket); // conversation → customer ticket
router.put('/tickets/:id/issue', authenticateJWT, requireFullSeat, linkIssue); // link to / unlink from a tracker issue
router.get('/tickets/:id/linked', authenticateJWT, getLinkedConversations); // an issue's linked conversations
router.post('/tickets/:id/broadcast', authenticateJWT, requireFullSeat, broadcastIssueUpdate); // message every linked conversation
router.post('/tickets/:id/broadcast/draft', authenticateJWT, requireFullSeat, draftIssueBroadcast); // AI draft of that message
router.put('/tickets/:id/participants', authenticateJWT, requireFullSeat, setParticipants); // CC'd on every reply
router.get('/tickets/:id/side-conversations', authenticateJWT, getSideConversations);
router.post('/tickets/:id/side-conversations', authenticateJWT, requireFullSeat, createSideConversation); // email someone outside the team
router.post('/side-conversations/:sid/reply', authenticateJWT, requireFullSeat, replySide);
router.put('/customers/:customerId', authenticateJWT, requireFullSeat, updateCustomerProfile);
router.get('/customers/:customerId/tickets', authenticateJWT, getCustomerTickets);
router.post('/tickets/:id/merge', authenticateJWT, requireFullSeat, mergeTickets);

// --- Teams, people data, companies, audit log (Phase C) ---
router.get('/teams', authenticateJWT, listTeams);
router.post('/teams', authenticateJWT, requireAdmin, createTeam);
router.put('/teams/default', authenticateJWT, requireAdmin, setDefaultTeam);
router.put('/teams/:id', authenticateJWT, requireAdmin, updateTeam);
router.delete('/teams/:id', authenticateJWT, requireAdmin, deleteTeam);
router.get('/people-attributes', authenticateJWT, getAttributeDefs);
router.get('/ticket-types', authenticateJWT, getTicketTypes);                 // Settings › Ticket types
router.put('/ticket-types', authenticateJWT, requireAdmin, saveTicketTypes);
router.get('/messenger/ticket-types', requireKnownWorkspace, messengerTicketTypes); // public: Messenger ticket forms
router.put('/people-attributes', authenticateJWT, requireAdmin, saveAttributeDefs);
router.get('/companies', authenticateJWT, listCompanies);
router.get('/companies/export.csv', authenticateJWT, requireFullSeat, exportCompanies);
router.get('/companies/:id', authenticateJWT, getCompany);
router.post('/companies', authenticateJWT, requireFullSeat, createCompany);
router.put('/companies/:id', authenticateJWT, requireFullSeat, updateCompany);
router.delete('/companies/:id', authenticateJWT, requireAdmin, deleteCompany);
router.get('/audit-log', authenticateJWT, requireAdmin, getAuditLog);
router.get('/brands', authenticateJWT, getBrands);                                  // Settings › Brands
router.put('/brands', authenticateJWT, requireAdmin, saveBrands);
router.get('/developers/tokens', authenticateJWT, requireAdmin, listApiTokens);       // Settings › Developers
router.post('/developers/tokens', authenticateJWT, requireAdmin, createApiToken);     // shown once
router.delete('/developers/tokens/:id', authenticateJWT, requireAdmin, deleteApiToken);

// --- Phase D: email channel, knowledge base, proactive messages ---
router.get('/email/settings', authenticateJWT, getEmailSettings);
router.put('/email/settings', authenticateJWT, requireAdmin, saveEmailSettings);
router.post('/email/test', authenticateJWT, requireAdmin, sendTestEmail);
router.post('/email/poll', authenticateJWT, requireAdmin, pollNow);
// Public: forwarding / inbound-parse services post incoming mail here (JSON, or the raw message)
router.post('/email/inbound/:token', textBody({ type: ['text/plain', 'message/rfc822'], limit: '10mb' }), inboundWebhook);

router.get('/help/admin', authenticateJWT, listHelpAdmin);
router.get('/help/admin/search', authenticateJWT, searchHelpAdmin);
router.post('/help/collections', authenticateJWT, requireFullSeat, createCollection);
router.put('/help/collections/:id', authenticateJWT, requireFullSeat, updateCollection);
router.delete('/help/collections/:id', authenticateJWT, requireAdmin, deleteCollection);
router.post('/help/articles', authenticateJWT, requireFullSeat, createArticle);
router.post('/help/import', authenticateJWT, requireFullSeat, importArticles); // CSV / Markdown files
router.put('/help/articles/:id', authenticateJWT, requireFullSeat, updateArticle);
router.delete('/help/articles/:id', authenticateJWT, requireFullSeat, deleteArticle);
// Public (Messenger): published articles only
router.get('/help/home', requireKnownWorkspace, helpHome);
router.get('/help/search', requireKnownWorkspace, helpSearch);
router.get('/help/collections/:id', requireKnownWorkspace, helpCollection);
router.get('/help/articles/:id', requireKnownWorkspace, helpArticle);
router.post('/help/articles/:id/feedback', publicWrites, requireKnownWorkspace, helpFeedback);

router.get('/outbound', authenticateJWT, listOutbound);
router.post('/outbound', authenticateJWT, requireAdmin, createOutbound);
router.put('/outbound/:id', authenticateJWT, requireAdmin, updateOutbound);
router.delete('/outbound/:id', authenticateJWT, requireAdmin, deleteOutbound);
router.post('/messenger/outbound', requireKnownWorkspace, matchOutbound);          // public
router.post('/messenger/outbound/:id/event', publicWrites, requireKnownWorkspace, outboundEvent); // public
router.post('/messenger/outbound/:id/answers', publicWrites, requireKnownWorkspace, surveyAnswers); // public: a survey's answers
router.get('/outbound/:id/responses', authenticateJWT, listSurveyResponses);
router.post('/messenger/outbound/:id/tasks', publicWrites, requireKnownWorkspace, checklistTaskDone); // public: a checklist task done
router.get('/outbound/:id/progress', authenticateJWT, listChecklistProgress);

// --- Saved Replies Routes ---
router.get('/saved-replies', authenticateJWT, getSavedReplies);
router.post('/saved-replies', authenticateJWT, requireFullSeat, createSavedReply);
router.post('/saved-replies/import', authenticateJWT, requireFullSeat, importSavedReplies); // CSV of macros
router.put('/saved-replies/:id', authenticateJWT, requireFullSeat, updateSavedReply);
router.delete('/saved-replies/:id', authenticateJWT, requireFullSeat, deleteSavedReply);

// --- Tags Routes ---
router.get('/tags', authenticateJWT, getTags);
router.post('/tags', authenticateJWT, requireFullSeat, createTag);
router.delete('/tags/:id', authenticateJWT, requireFullSeat, deleteTag);

// --- Message Routes ---
router.get('/messages/:conversationId', optionalJWT, getMessages); // Open for guest testing
router.post('/messages', requireKnownWorkspace, optionalJWT, (req: any, res: any, next: any) => (req.user ? next() : publicWrites(req, res, next)), createMessage); // Guest & Agent can post messages
router.post('/conversations/:id/rating', publicWrites, requireKnownWorkspace, optionalJWT, rateConversation); // CSAT from the Messenger
router.put('/messages/:messageId/react', authenticateJWT, addReaction);
router.put('/messages/:messageId/tags', authenticateJWT, requireFullSeat, updateMessageTags);
router.delete('/messages/:messageId', authenticateJWT, requireFullSeat, deleteMessage);
router.post('/messages/upload', requireKnownWorkspace, optionalJWT, uploader, singleFile, uploadFiles); // File attachments
router.post('/attachments/upload', requireKnownWorkspace, optionalJWT, uploader, singleFile, uploadFiles); // Alias for widget file attachments
router.put('/messages/seen/:conversationId', optionalJWT, markSeen); // Mark conversation as read

// --- Analytics Route ---
router.get('/analytics', authenticateJWT, getAnalytics);
router.get('/analytics/users', authenticateJWT, getUserCounts);

// --- Seeding & Simulation Routes ---
// Testing panel: admins only (reset wipes the workspace's data)
// Off in production: "seed" creates the well-known test login and "reset" wipes the workspace.
// ALLOW_TESTING_TOOLS=true turns them back on (a staging server, never the live one).
const testingToolsOn = () => process.env.NODE_ENV !== 'production' || process.env.ALLOW_TESTING_TOOLS === 'true';
const adminOnly = (req: any, res: any, next: any) => {
  if (!testingToolsOn()) return res.status(404).json({ error: 'The testing tools are turned off on this server' });
  return req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Only admins can use the testing tools' });
};
router.post('/simulation/reset', authenticateJWT, adminOnly, resetDatabase);
router.post('/simulation/seed', authenticateJWT, adminOnly, seedData);
router.post('/simulation/activity', authenticateJWT, adminOnly, simulateActivity);

export default router;
