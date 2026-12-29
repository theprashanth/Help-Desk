/**
 * "How it works" banners at the top of settings pages that are easy to get wrong (keyed by the page title).
 * Each: one line on what the page is for, the steps in order, and the mistake to avoid. Closing one hides it
 * for that browser; the "How it works" button in the page header brings it back.
 */
export type HowItWorksInfo = { lead: string; steps: string[]; tip?: string };

export const HOW_IT_WORKS: Record<string, HowItWorksInfo> = {
  'AI Agent': {
    lead: 'The AI Agent answers customers first and hands the chat to your team when it can’t help.',
    steps: [
      'A customer writes. It answers from your replies, routine notes, guidance and knowledge base, in that order.',
      'Not sure enough, a hand-over topic (like refund), or the customer asks for a person: it hands over, and Assignments decides who gets it.',
      'It knows the customer’s device and country, and politely declines questions that aren’t about your business.',
    ],
    tip: 'Teach it your top questions under “The team’s replies” first, then try them in the Test AI Agent box at the bottom. Nothing reaches a customer.',
  },
  Assignments: {
    lead: 'Decides who gets each new conversation.',
    steps: [
      'A new chat arrives. If the AI Agent is on, it answers first.',
      'Then it goes to the default assignee: one teammate or a team inbox.',
      'A team inbox shares chats out by its rule (Balanced, Round robin or Manual, in Teams). Teammates at their limit or away are skipped.',
    ],
    tip: 'Pick a team inbox rather than one teammate: a teammate set here gets every chat, even when away.',
  },
  Teams: {
    lead: 'Groups of teammates with their own inbox and their own way of sharing out chats.',
    steps: [
      'Balanced: to the available teammate with the fewest open chats.',
      'Round robin: teammates take turns in the order listed. Manual: chats wait in the team inbox until someone picks one.',
      'Teammates at capacity are skipped; if everyone is busy, the chat waits unassigned in the team inbox.',
    ],
    tip: 'Without any teams, new chats are balanced across everyone online. Light seats never get chats automatically.',
  },
  SLAs: {
    lead: 'Targets for how fast customers hear back, set per priority.',
    steps: [
      'First response: time to the first teammate reply. Next response: time to each reply after the customer writes again.',
      'Each open chat shows a countdown. A missed target is noted in the chat and the assignee is notified.',
      'The clock pauses while a chat is snoozed, and stops when it’s waiting on the customer, resolved or closed.',
    ],
    tip: 'The clock runs day and night, not just in office hours, and AI Agent replies don’t count. Start with generous targets.',
  },
  'People data': {
    lead: 'Extra fields on every customer, beyond name, email and phone.',
    steps: [
      'Add a field and pick its type: text, number, date, list and so on.',
      'Teammates fill it in from the User data panel beside a conversation.',
      'Filter the Contacts page by it, for example everyone paying by UPI AutoPay.',
    ],
    tip: 'A “Paid via” field (UPI AutoPay, App Store, Play Store, card) tells your team which cancellation steps a customer needs. Archive a field to hide it without losing its values.',
  },
  'Ticket types': {
    lead: 'Forms for problems that need follow-up, like a payment issue.',
    steps: [
      'Every ticket has a title. Add the fields you need, such as transaction ID or amount.',
      'Mark fields Required, and choose which ones customers fill in and which only your team sees.',
      'Turn on “Customers can submit this from the Messenger” to let customers report it themselves.',
    ],
    tip: 'Keep customer forms to 2–3 fields. Long forms make people give up and start a chat instead.',
  },
  Security: {
    lead: 'Who can sign in to your dashboard, from where, and how signed-in app users are verified.',
    steps: [
      'Sign-in: require two-factor, or use Google or your company’s single sign-on.',
      'IP allowlist: the dashboard only opens from listed addresses. It won’t save a list that leaves out your own address.',
      'Messenger identity verification: your server signs each signed-in user’s ID, so no one can pose as another user.',
    ],
    tip: 'Turn on two-factor for admins first. Identity verification needs your tech team: turn on enforcement only after your app sends user_hash.',
  },
  Developers: {
    lead: 'Access tokens let your own systems use the help desk without signing in.',
    steps: [
      'Create a token for a teammate. Everything done with it shows under their name, and it can only do what their role allows.',
      'Your tech team uses it with the REST API, for example to open a ticket when a payment fails.',
      'Revoke it to stop every app using it at once. Creating and revoking is recorded in the Audit log.',
    ],
    tip: 'Treat a token like a password: give it only to your tech team, never in a chat or shared document.',
  },
  Integrations: {
    lead: 'Connect the help desk to other tools.',
    steps: [
      'Slack: a message in a Slack channel when a new conversation arrives.',
      'Webhooks: a signed message to your own server when conversations and messages arrive.',
      'GIF search: the GIF button in the Messenger and in the reply box.',
    ],
    tip: 'Only add webhook addresses your tech team gives you: what’s sent there includes customer messages.',
  },
  'Messenger Live Chat': {
    lead: 'The chat window on your website and in your iOS and Android apps.',
    steps: [
      'Widget: how it looks and what customers can do, including the spam limits under Conversation.',
      'Install: the code for your website. Mobile SDKs: setup for the apps.',
      'Changes reach customers only when you press “Save and set live”.',
    ],
    tip: 'Before turning on “Limit new conversations from one internet address”, check the address line under it shows your real address.',
  },
  'Chat flow': {
    lead: 'A menu customers go through before reaching your team.',
    steps: [
      'It greets the customer, and asks for their details if you don’t have them yet. Known customers are greeted by name.',
      'They pick from the menu. Options can answer straight away or hand the chat to your team.',
      'Typing, or asking for a person, moves the chat to your team (or to the AI Agent first, if it’s on).',
    ],
    tip: 'Keep the menu to 4–6 options, and give each answer a way to reach a person.',
  },
};

export const howItWorksKey = (title: string) => `howItWorks:closed:${title}`;
