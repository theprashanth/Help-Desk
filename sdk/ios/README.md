# HelpDesk iOS SDK

A native Messenger for your iOS app, built in SwiftUI and talking to your help desk. It has no third-party dependencies.

- Home screen in your Messenger colours, logo and texts (from Settings › Messenger, branded per Settings › Brands)
- Conversation list and chat with live replies, typing indicators, Markdown, photos and files
- Signed-in users with identity verification, so the same conversations follow them on every device
- Unread count for badging your own help button
- Device details on the contact (OS, device model, app version, SDK version)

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

## API

| Call | What it does |
|---|---|
| `HelpDesk.setup(appId:server:)` | Start the SDK. Call once at launch. |
| `HelpDesk.loginUser(_:)` | Sign in a user (your user id, plus optional email, name, phone and userHash). |
| `HelpDesk.loginUnidentifiedUser()` | Continue without a signed-in user (the default). |
| `HelpDesk.updateUser(email:name:phone:)` | Change the signed-in user's details. |
| `HelpDesk.logout()` | Forget this person on this device. |
| `HelpDesk.present()` / `present(from:)` | Open the Messenger. |
| `HelpDesk.messengerViewController()` | The Messenger as a view controller, to present or embed yourself. |
| `HelpDeskMessenger()` | The Messenger as a SwiftUI view. |
| `HelpDesk.unreadCount` / `onUnreadCountChange` | Unread replies across this person's conversations. |

## Try it

`Demo/HelpDeskDemo.xcodeproj` is a small app that uses the package from this folder.

1. Start the help desk on your Mac.
2. Open the project in Xcode and run it on a Simulator.
3. Enter `http://localhost:3000` and your App ID, then tap **Set up**.

The demo is allowed to reach `localhost` over plain HTTP. Your own app should use `https`.

## Not in this version yet

Push notifications, tickets and ticket forms, the help center, chat flow buttons, CSAT ratings and translations. These come in the next phase.

## Tests

```bash
xcodebuild test -scheme HelpDesk -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
```
