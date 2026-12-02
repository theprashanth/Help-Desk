# HelpDesk iOS SDK

A native Messenger for your iOS app, built in SwiftUI and talking to your help desk. It has no third-party dependencies.

- **Home, Messages, Help and Tickets tabs** in your Messenger colours, logo and texts (Settings › Messenger, branded per Settings › Brands)
- **Chat** with live replies, typing indicators, Markdown, photos and files, and read receipts
- **Chat flow** (Settings › Chat flow): the details form, then the bot's menu as native buttons, with hand-off to your team
- **Tickets:** your ticket forms (Settings › Ticket types) and each ticket's state
- **Help center:** search, collections and articles from your knowledge base, with "Did this answer your question?"
- **Ratings (CSAT)** after a conversation is resolved
- **Push notifications** for teammate replies; tapping one opens the conversation
- **Translations:** with Settings › Multilingual on, the Messenger's text follows the device language
- Signed-in users with identity verification, so the same conversations follow them on every device
- **Proactive messages** (Settings › Proactive messages, "Show on" iOS): chat messages and banners over your app, full-screen carousels, and push notifications sent to everyone in an audience
- **Known issues** ("We're aware of…") on the home screen
- **Mic** (speech to text in the message box) and **GIFs** (search and send; teammates' GIFs play)
- An unread count for badging your own help button, and device details on the contact (OS, model, app and SDK version)

Requires iOS 16 or later.

## Install

**Swift Package Manager:** in Xcode, choose File › Add Package Dependencies and enter the SDK's repository URL. Or add it to `Package.swift`:

```swift
.package(url: "https://github.com/<you>/helpdesk-ios", from: "0.1.0")
```

Then add the `HelpDesk` library to your app target.

## Use

```swift
import HelpDesk

// 1. At launch: your App ID from Settings › Messenger › Install, and your help desk's address
HelpDesk.setup(appId: "abc123", server: URL(string: "https://help.example.com")!)

// 2. When someone signs in to your app (userHash: see "Identity verification" below)
HelpDesk.loginUser(HelpDeskUser(userId: user.id, email: user.email, name: user.name, userHash: hashFromYourServer))

// 3. Open the Messenger
HelpDesk.present()                 // over whatever is on screen
// or, in SwiftUI:
.sheet(isPresented: $showHelp) { HelpDeskMessenger() }

// 4. Badge your help button
HelpDesk.onUnreadCountChange = { count in helpButton.badge = count }

// 5. When they sign out
HelpDesk.logout()
```

People who aren't signed in can chat too. They're kept on the device as a lead, and when they sign in with `loginUser`, their conversations move to their account.

### Identity verification

When Settings › Security › Messenger enforces identity verification, `userHash` must be the HMAC-SHA256 of `userId`, made on your server with one of the secret keys listed there. Never put the secret key in your app.

```js
// Node.js, on your server
const userHash = crypto.createHmac('sha256', SECRET_KEY).update(userId).digest('hex');
```

## Mic

The message box's mic turns speech into text. It shows only when your app's Info.plist explains why it needs the microphone and speech recognition (iOS asks the person with these words):

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Speak your message instead of typing it.</string>
<key>NSSpeechRecognitionUsageDescription</key>
<string>Turns what you say into text in the message box.</string>
```

Settings › Security › Attachments › Messenger input types turns the mic (and GIFs) on or off for everyone.

## Push notifications

1. In your Apple Developer account, create an APNs key (Certificates, IDs & Profiles › Keys) and turn on the Push Notifications capability for your app.
2. In the dashboard, open Settings › Messenger › Mobile SDKs › Push notifications (iOS). Enter your Team ID, Key ID and bundle ID, and upload the `.p8` file.
3. In your app:

```swift
// AppDelegate
func application(_ application: UIApplication, didFinishLaunchingWithOptions …) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
        if granted { DispatchQueue.main.async { application.registerForRemoteNotifications() } }
    }
    return true
}

func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    HelpDesk.setDeviceToken(deviceToken)
}

func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    let info = response.notification.request.content.userInfo
    if HelpDesk.isHelpDeskPush(info) { await MainActor.run { _ = HelpDesk.handlePush(info) } }
}
```

Debug builds register with Apple's sandbox, and App Store or TestFlight builds with production. The help desk sends each device to the right one.

## API

| Call | What it does |
|---|---|
| `HelpDesk.setup(appId:server:)` | Start the SDK. Call once at launch. |
| `HelpDesk.loginUser(_:)` | Sign in a user (your user id, plus optional email, name, phone and userHash). |
| `HelpDesk.loginUnidentifiedUser()` | Continue without a signed-in user (the default). |
| `HelpDesk.updateUser(email:name:phone:attributes:)` | Change the signed-in user's details, and/or set custom attributes, e.g. `HelpDesk.updateUser(attributes: ["plan": "pro", "seats": 5])`. Attributes also work for anonymous visitors; only ones set up in Settings › People data are kept. |
| `HelpDesk.logEvent(_:)` | Record that something happened, e.g. `HelpDesk.logEvent("checkout_failed")`. The contact shows each event's count and last time. |
| `HelpDesk.logout()` | Forget this person on this device. |
| `HelpDesk.present()` / `present(from:)` | Open the Messenger. |
| `HelpDesk.messengerViewController()` | The Messenger as a view controller, to present or embed yourself. |
| `HelpDeskMessenger()` | The Messenger as a SwiftUI view. |
| `HelpDesk.unreadCount` / `onUnreadCountChange` | Unread replies across this person's conversations. |
| `HelpDesk.setDeviceToken(_:)` | Register for push notifications (APNs device token). |
| `HelpDesk.isHelpDeskPush(_:)` / `handlePush(_:)` | Recognise a help desk notification: a reply opens its conversation; a push message opens its link (a web page or your app's deep link). |

## Try it

`Demo/HelpDeskDemo.xcodeproj` is a small app that uses the package from this folder.

1. Start the help desk on your Mac.
2. Open the project in Xcode and run it on a Simulator.
3. Enter `http://localhost:3000` and your App ID, then tap **Set up**.

The demo is allowed to reach `localhost` over plain HTTP. Your own app should use `https`.

## Notes

- Call `loginUser` on every launch for signed-in users (the SDK doesn't store your user's details).
- The demo app can show a notification with `xcrun simctl push booted com.helpdesk.demo payload.apns`, using a payload like `{"aps":{"alert":{"title":"Rishi","body":"Hi"}},"helpdesk":{"conversationId":"<id>"}}`.

## Tests

```bash
xcodebuild test -scheme HelpDesk -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
```
