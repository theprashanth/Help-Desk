import { AiCollect, AiTraining } from '../../../../../shared/src/types';

/**
 * Starter replies for a video streaming (OTT) app. They're added switched off: the team fills in the
 * {{parts}}, checks each one and turns it on.
 */
const OTT: [question: string, answer: string][] = [
  // Sign-in
  ['OTP not coming, didn’t get the code', 'Please check that the number is right and that you have signal, then wait a minute and tap Resend. Also check your SMS spam folder. If it still doesn’t come, tell me and I’ll pass it to the team. Please don’t share any OTP here.'],
  ['OTP is wrong or expired', 'Codes work for {{how long, e.g. 5 minutes}} and only the newest one works. Please ask for a new code and enter it right away. Don’t share the code with anyone, including us.'],
  ['How do I sign in, can’t log in', 'Open the app and sign in with {{how people sign in, e.g. your mobile number and the code we send}}. Use the same one you signed up with, because your plan is linked to it.'],
  ['Changed my phone number, lost my old number', 'Your plan stays with your old number. {{How you move an account to a new number}}'],
  ['Logged out by itself, too many devices', 'One account can be signed in on {{number}} devices. {{How to sign out of other devices}}'],
  ['Delete my account, remove my data', 'You can delete your account from {{where in the app}}. This removes your watch history and can’t be undone. {{What happens to an active plan}}'],
  // Plans and payments
  ['What plans do you have, how much does it cost', '{{Your plans, prices and how long each lasts}}. You can see today’s prices in {{where in the app}}.'],
  ['Which ways can I pay, UPI, card', 'You can pay with {{payment methods}}.'],
  ['Is there a free trial, free episodes', '{{What is free, and what needs a plan}}'],
  ['Payment failed', 'If no money was taken, please try again or use another way to pay. If money was taken but the payment failed, it’s usually returned automatically within {{number}} working days by your bank.'],
  ['Paid but still locked, premium not active, money deducted but no subscription', 'Please close the app fully and open it again, and check you’re signed in with the same account you paid with. {{How to restore a purchase, if your app has it}}'],
  ['Charged twice, double payment', '{{What you do about double payments, and how long it takes}}'],
  ['How do I cancel my subscription, turn off auto-renewal, stop autopay (Android, Google Play)', 'If you paid through Google Play: open the Play Store, tap your profile picture, then Payments & subscriptions › Subscriptions, choose our app and tap Cancel. {{What happens to the time already paid for}}'],
  ['How do I cancel my subscription, turn off auto-renewal (iPhone, App Store)', 'If you paid through the App Store: open Settings, tap your name, then Subscriptions, choose our app and tap Cancel Subscription. {{What happens to the time already paid for}}'],
  ['How do I cancel UPI autopay or a direct payment', '{{How to cancel a plan paid directly: in your app, or in the UPI app’s autopay section}}'],
  ['Refund, can I get my money back', '{{Your refund policy: who can get one, how to ask, how long it takes}}'],
  ['Renewed without asking, charged automatically', 'Plans renew automatically unless auto-renewal is turned off before the renewal date. {{Your policy on renewals people didn’t want}}'],
  ['Coupon or offer not working', '{{How coupons work, where to enter them, and common reasons they fail}}'],
  ['Invoice, GST bill, receipt', '{{Where to find the receipt, or how to get an invoice}}'],
  // Watching
  ['Video keeps buffering, slow, stops in the middle', 'Please lower the video quality in the player first, and try switching between Wi-Fi and mobile data. If it still buffers, close the app fully and open it again.'],
  ['Video not playing, black screen, error while playing', 'Please close the app fully and open it again, then check for an update in your app store. Tell me if it happens with every video or just one, and what the error says.'],
  ['No sound, audio out of sync', 'Please turn up the media volume while the video plays, and disconnect any Bluetooth device. If other apps have sound, close our app fully and open it again.'],
  ['Change video quality, blurry video', '{{Where to change quality, and the best quality you offer}}'],
  ['Subtitles or language, dubbed version', '{{Which languages and subtitles you have, and where to change them}}'],
  ['Watch on TV, cast, Chromecast, Fire TV', '{{Which TVs and casting you support, and how}}'],
  ['Download to watch offline', '{{Whether downloads are available, where the button is, and how long they last}}'],
  ['Using too much mobile data', 'Lowering the video quality in the player uses less data, and Wi-Fi uses none of your mobile data. {{Your data saver setting, if there is one}}'],
  // App and content
  ['App crashing, not opening, stuck', 'Please check for an update in your app store, then restart your phone and open the app again. If it still doesn’t open, tell me what you see on the screen.'],
  ['When is the next episode coming', '{{When new episodes come out, and how to get notified}}'],
  ['Can’t find a show, show was removed', 'Please try searching for it in the app. Sometimes a show leaves when our rights to it end. {{Where people can see what’s coming or ask for a show}}'],
  ['Stop notifications, too many messages', 'You can turn notifications off in your phone’s settings for our app. {{Notification settings inside your app, if any}}'],
  ['Available in my country, watch abroad', '{{Which countries you’re available in, and what happens when travelling}}'],
];

const COLLECT: [topic: string, details: string][] = [
  ['Money taken but the plan isn’t active, charged twice, refund', 'payment or order ID, date and amount, how they paid, and the registered mobile number or email'],
  ['Video won’t play or the app crashes, after the usual steps didn’t help', 'which show and episode, the error message, and whether it’s Wi-Fi or mobile data'],
  ['Can’t sign in or OTP never arrives, after the usual steps didn’t help', 'the registered mobile number and mobile operator (never the OTP itself)'],
];

const id = () => `t_${Math.random().toString(36).slice(2, 12)}`;
export const sameQuestion = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const ottReplies = (): AiTraining[] => OTT.map(([question, answer]) => ({ id: id(), question, answer, exact: false, enabled: false }));
export const ottCollect = (): AiCollect[] => COLLECT.map(([topic, details]) => ({ id: id(), topic, details }));
export const newId = id;
/** Has {{parts}} still to fill in. */
export const hasBlanks = (t: { question: string; answer: string }) => /\{\{[\s\S]*?\}\}/.test(`${t.question} ${t.answer}`);
