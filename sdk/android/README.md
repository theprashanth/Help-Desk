# HelpDesk Android SDK

A native Messenger for your Android app, built with Kotlin and Jetpack Compose and talking to your help desk.

- **Home, Messages, Help and Tickets tabs** in your Messenger colours, logo and texts (Settings › Messenger, branded per Settings › Brands)
- **Chat** with live replies, typing indicators, Markdown, photos, and read receipts
- **Chat flow** (Settings › Chat flow): the details form, then the bot's menu as native buttons, with hand-off to your team
- **Tickets:** your ticket forms (Settings › Ticket types) and each ticket's state
- **Help center:** search, collections and articles, with "Did this answer your question?"
- **Ratings (CSAT)** after a conversation is resolved
- **Push notifications** through Firebase Cloud Messaging; tapping one opens the conversation
- **Translations:** with Settings › Multilingual on, the Messenger's text follows the device language
- **Proactive messages** (Settings › Proactive messages, "Show on" Android): chat messages and banners over your app, full-screen carousels, and push notifications sent to everyone in an audience
- **Known issues** ("We're aware of…") on the home screen
- **Mic** (speech to text in the message box, through the system's recognizer) and **GIFs** (search and send; teammates' GIFs play)
- Signed-in users with identity verification, an unread count, and device details on the contact (OS, model, app and SDK version)

It needs Android 7.0 (API 24) or later. Its dependencies are OkHttp, kotlinx.serialization, Coil and Jetpack Compose. It doesn't depend on Firebase: your app keeps its own FCM setup and passes the token to the SDK.

## Install

Add the `helpdesk` module to your project (or publish it to your Maven repository), then:

```kotlin
dependencies {
    implementation(project(":helpdesk"))
}
```

## Use

```kotlin
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.HelpDeskUser

// 1. Application.onCreate: your App ID from Settings › Messenger › Install, and your help desk's address
HelpDesk.setup(this, appId = "abc123", server = "https://help.example.com")

// 2. When someone signs in (userHash: see "Identity verification")
HelpDesk.loginUser(HelpDeskUser(userId = user.id, email = user.email, name = user.name, userHash = hashFromYourServer))

// 3. Open the Messenger
HelpDesk.present(context)

// 4. Badge your help button
HelpDesk.onUnreadCountChange = { count -> helpBadge.number = count }

// 5. When they sign out
HelpDesk.logout()
```

People who aren't signed in can chat too, as a lead kept on the device. When they sign in, their conversations move to their account. Call `loginUser` on every launch for signed-in users.

### Identity verification

When Settings › Security › Messenger enforces identity verification, `userHash` must be the HMAC-SHA256 of `userId`, made on **your server** with one of the secret keys listed there. Never put the secret key in your app.

## Push notifications

1. In the Firebase console, open Project settings › Service accounts, click **Generate new private key**, and upload that JSON in the dashboard: Settings › Messenger › Mobile SDKs › Push notifications (Android).
2. Set up Firebase Cloud Messaging in your app as usual (`google-services.json`, `firebase-messaging`).
3. Pass the token to the SDK, and open the Messenger when a help desk notification is tapped:

```kotlin
class MyMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = HelpDesk.setPushToken(token)
}

// At launch, after setup: the current token
FirebaseMessaging.getInstance().token.addOnSuccessListener { HelpDesk.setPushToken(it) }

// In your launcher activity (onCreate and onNewIntent): a tapped notification's data arrives as extras
val data = intent.extras?.let { e -> e.keySet().associateWith { e.getString(it).orEmpty() } }.orEmpty()
if (HelpDesk.isHelpDeskPush(data)) HelpDesk.handlePush(this, data)
```

Help desk notifications carry `helpdesk = "1"` and `conversationId` in their data.

## API

| Call | What it does |
|---|---|
| `HelpDesk.setup(context, appId, server)` | Start the SDK. Call once at launch. |
| `HelpDesk.loginUser(user)` | Sign in a user (your user id, plus optional email, name, phone and userHash). |
| `HelpDesk.loginUnidentifiedUser()` | Continue without a signed-in user (the default). |
| `HelpDesk.updateUser(email, name, phone, attributes)` | Change the signed-in user's details, and/or set custom attributes, e.g. `HelpDesk.updateUser(attributes = mapOf("plan" to "pro", "seats" to 5))`. Attributes also work for anonymous visitors; only ones set up in Settings › People data are kept. |
| `HelpDesk.logEvent(name)` | Record that something happened, e.g. `HelpDesk.logEvent("checkout_failed")`. The contact shows each event's count and last time. |
| `HelpDesk.logout()` | Forget this person on this device. |
| `HelpDesk.present(context)` | Open the Messenger. |
| `HelpDesk.unreadCount` / `onUnreadCountChange` | Unread replies across this person's conversations. |
| `HelpDesk.setPushToken(token)` | Register the FCM token for push notifications. |
| `HelpDesk.isHelpDeskPush(data)` / `handlePush(context, data)` | Recognise a help desk notification: a reply opens its conversation; a push message opens its link (a web page or your app's deep link). |

## Try it

`demo/` is a small app that uses the library from this folder.

1. Start the help desk on your computer.
2. Open `sdk/android` in Android Studio and run **demo** on an emulator.
3. The emulator reaches your computer at `http://10.0.2.2:3000`. Enter your App ID and tap **Set up**.

To try a tapped notification without Firebase:

```bash
adb shell am start -n com.helpdesk.demo/.MainActivity --es helpdesk 1 --es conversationId <id>
```

## Build and test

```bash
./gradlew :helpdesk:testDebugUnitTest :demo:assembleDebug
```
