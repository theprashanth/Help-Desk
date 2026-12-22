# Adding the Messenger to your website and apps

For your app developers and tech team. It covers the website, the iOS app and the Android app, how
signed-in users' details reach the help desk, and why we use our own SDKs instead of Intercom's.

Everything here needs two values from the dashboard:

| Value | Where to find it |
|---|---|
| **Server address** | `https://helpdesk.chaishots.in` |
| **App ID** | Settings › Messenger Live Chat › Install |

## 1. How signed-in users' details are collected

There are three kinds of people in the Messenger:

| Who | How the help desk knows them | What the team sees |
|---|---|---|
| **Guest** (not signed in) | A random id kept on that browser or phone | "Guest #c4af" until they fill in the details form |
| **Signed-in user** | Your product's user id, proved by a `user_hash` | Their real name, phone and email |
| **Guest who then signs in** | Both of the above | Their earlier guest chats move onto their account automatically |

### Step by step, for a signed-in user

1. **The person signs in to your website or app** as usual. Nothing changes in your login.
2. **Your server makes a `user_hash`** for that person: an HMAC-SHA256 of their user id, made with the
   secret key from **Settings › Security › Messenger**. Node.js:
   ```js
   const crypto = require('crypto');
   const userHash = crypto.createHmac('sha256', process.env.HELPDESK_SECRET).update(String(user.id)).digest('hex');
   ```
   Send `userHash` to your page or app with the rest of the signed-in user's data (for example, in your
   login or "me" API response).
3. **Your page or app gives the Messenger** the user id and the hash (sections 2 to 4 below).
4. **The help desk checks the hash.** If it matches, it trusts the user id. If it doesn't, the person is
   treated as a guest, so nobody can read someone else's chats by typing in their user id.
5. **The help desk fills in their details** in one of two ways:
   - **From your user database (recommended):** the help desk server looks the user id up in your product's
     database, read-only, and copies their phone, name and email onto the contact. Your page and app don't
     need to send any personal details. Set up with the `USER_DIRECTORY_*` lines in the server's `.env`
     (DEPLOY.md › "Your signed-in users"). Settings › Security shows whether it's connected.
   - **From your page or app:** pass `name`, `email` and `phone` along with the user id. They're copied onto
     the contact whenever they change.
6. **The same conversations follow them** on the website, iPhone and Android, because all three use the
   same user id.

**Never put the secret key in your website's code or in an app.** Anyone could read it there and pretend to
be any user. It lives only on your own server.

### What else is collected automatically

- **Device:** browser or phone model, operating system, app version and SDK version.
- **Location:** city and country, worked out from the internet address.
- **First seen and last seen.**
- **Only if your app sends them:** custom attributes (plan, seats…) and events (`checkout_failed`…).
  Attributes are kept only if they're set up in Settings › People data.

All of it is stored in your help desk's own MongoDB, never with a third party.

## 2. Website

Paste the code from **Settings › Messenger Live Chat › Install** before `</body>` on every page. For
signed-in users, add their id and hash:

```html
<script>
  window.ChaiShotsSettings = {
    app_id: "YOUR_APP_ID",
    // Only when someone is signed in:
    user_id: "<their id in your database>",
    user_hash: "<from your server, step 2 above>",
    // Optional when the user directory is set up:
    name: "…", email: "…", phone: "…"
  };
</script>
<script src="https://helpdesk.chaishots.in/messenger.js" async></script>
```

In a single-page app (React and similar), when the person signs in, switches account or signs out:

```js
window.ChaiShots('boot', { app_id: "YOUR_APP_ID", user_id, user_hash });  // signed in / switched account
window.ChaiShots('shutdown');                                              // signed out
```

## 3. iPhone and iPad app (iOS 16+)

**Add the SDK:** in Xcode, File › Add Package Dependencies › Add Local, and choose the `sdk/ios` folder
from the zip. Add the `HelpDesk` library to your app. Full details: `sdk/ios/README.md`.

```swift
import HelpDesk

// At launch
HelpDesk.setup(appId: "YOUR_APP_ID", server: URL(string: "https://helpdesk.chaishots.in")!)

// After sign-in, AND on every launch while signed in (the SDK doesn't store your user's details)
HelpDesk.loginUser(HelpDeskUser(userId: user.id, userHash: user.helpdeskHash))
// name/email/phone are optional when the user directory is set up:
// HelpDeskUser(userId: user.id, email: user.email, name: user.name, phone: user.phone, userHash: user.helpdeskHash)

// Your Help button
HelpDesk.present()

// Sign-out
HelpDesk.logout()
```

**Push notifications** (replies reach the phone when the app is closed):
1. Apple Developer account (paid, $99/year) › Certificates, IDs & Profiles › Keys: create an APNs key, and turn
   on Push Notifications for your app.
2. Dashboard › Settings › Messenger › Mobile SDKs › Push notifications (iOS): Team ID, Key ID, bundle ID,
   and the `.p8` file.
3. In the app, pass the device token with `HelpDesk.setDeviceToken(token)` and open the chat when a
   notification is tapped. The code is in `sdk/ios/README.md` › Push notifications.

**Mic button:** add `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` to Info.plist.

## 4. Android app (Android 7.0+)

**Add the SDK:** copy `sdk/android/helpdesk` from the zip into your project as a module, then
`implementation(project(":helpdesk"))`. Full details: `sdk/android/README.md`.

```kotlin
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.HelpDeskUser

// Application.onCreate
HelpDesk.setup(this, appId = "YOUR_APP_ID", server = "https://helpdesk.chaishots.in")

// After sign-in, AND on every launch while signed in
HelpDesk.loginUser(HelpDeskUser(userId = user.id, userHash = user.helpdeskHash))

// Your Help button
HelpDesk.present(context)

// Sign-out
HelpDesk.logout()
```

**Push notifications** (free):
1. Firebase console › Project settings › Service accounts › **Generate new private key**. Upload that JSON in
   Dashboard › Settings › Messenger › Mobile SDKs › Push notifications (Android).
2. Your app keeps its usual Firebase setup. Pass the token with `HelpDesk.setPushToken(token)` and open the chat
   when a notification is tapped. The code is in `sdk/android/README.md` › Push notifications.

## 5. Checklist before release

- [ ] Website, iOS and Android all use the same App ID and the same user ids.
- [ ] `user_hash` is made on your server; the secret key is in no page and no app.
- [ ] Settings › Security › Messenger requires identity verification (so a user id without a valid hash is treated as a guest).
- [ ] Signed in on the website, then on the phone with the same account: the same conversations show on both.
- [ ] The contact in the dashboard shows the right name, phone and email.
- [ ] Signed out: the next person on that phone doesn't see the previous person's chats.
- [ ] Push notifications tested on a real iPhone and a real Android phone (Simulators can't receive them).

## 6. Why our SDKs and not Intercom's

Intercom's mobile SDKs and website script only talk to **Intercom's own servers** (`api-iam.intercom.io`).
They can't be pointed at our help desk, so they can't work with it at all. Our SDKs were built to do the same
job against our own server:

| | Intercom SDK | Our SDKs |
|---|---|---|
| **Works with our help desk** | No: it only connects to Intercom | Yes |
| **Where chats and customer data live** | Intercom's servers (US/EU) | Our own MongoDB |
| **Cost** | Intercom subscription per seat, plus add-ons | No licence fees |
| **Your users' phone, name, email** | You send them to Intercom | Read from your own database by the server; nothing leaves your infrastructure |
| **Changes and fixes** | Only what Intercom ships | We change anything we need |
| **Look and features** | Intercom's | Same layout and features (home, chats, tickets, help center, ratings, push, proactive messages, mic, GIFs), in our colours |
| **App code** | `Intercom.loginUser(…)`, `Intercom.present()` | Nearly the same: `HelpDesk.loginUser(…)`, `HelpDesk.present()` |

If your apps already have Intercom's SDK, switching means: remove the Intercom package, add ours, and rename
the calls (`Intercom.` → `HelpDesk.`). Your `user_hash` code on the server works as it is, because both use
HMAC-SHA256 of the user id; only the secret key changes, to the one in our Settings › Security. Old Intercom
conversations can be brought over as CSV (DEPLOY.md › "Moving existing conversations").
