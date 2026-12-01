import { Router } from 'express';
import { requireFullSeat } from '../middleware/auth';
import { authenticateApiToken, ApiRequest } from '../middleware/apiToken';
import { rateLimit } from '../middleware/rateLimit';
import { getTickets, getTicket, createManualTicket, getTags, updateCustomerProfile } from '../controllers/tickets';
import { getMessages } from '../controllers/messages';
import { listContacts, getContact } from '../controllers/contacts';
import { getAgents } from '../controllers/auth';
import { listTeams } from '../controllers/org';
import { v1Me, v1Reply, v1UpdateConversation, v1UpsertContact, conversationParam } from '../controllers/developers';

/**
 * Public REST API, version 1 (Settings › Developers). Every request needs an access token and runs
 * as that token's teammate, so the same permissions, events and notifications apply as in the inbox.
 */
const v1 = Router();

v1.use(authenticateApiToken);
// 600 requests a minute per token
v1.use(rateLimit({ windowMs: 60_000, max: 600, key: req => `api|${(req as ApiRequest).apiToken?.id}`, message: 'Rate limit reached (600 requests a minute). Wait a moment and try again.' }));

v1.get('/me', v1Me);

v1.get('/conversations', getTickets);                    // ?status=open,waiting &assignedAgentId= &tag= &search= &kind=ticket
v1.post('/conversations', requireFullSeat, createManualTicket); // { kind, customer: { id | externalId }, title, message: { content } }
v1.get('/conversations/:id', getTicket);
v1.put('/conversations/:id', requireFullSeat, v1UpdateConversation);
v1.get('/conversations/:id/messages', conversationParam, getMessages);
v1.post('/conversations/:id/reply', requireFullSeat, v1Reply);   // { body, type: "reply" | "note" }

v1.get('/contacts', listContacts);                        // ?search= &segment= &page=
v1.post('/contacts', requireFullSeat, v1UpsertContact);   // create, or update by externalId / email
v1.get('/contacts/:id', getContact);
v1.put('/contacts/:customerId', requireFullSeat, updateCustomerProfile);

v1.get('/tags', getTags);
v1.get('/teammates', getAgents);
v1.get('/teams', listTeams);

v1.use((_req, res) => res.status(404).json({ error: 'No such endpoint. See Settings › Developers for the list.', code: 'not_found' }));

export default v1;
