import Foundation
import Combine
import SwiftUI
import UIKit

/// A signed-in user of your app. `userId` is your own id for them; `userHash` is the HMAC-SHA256 of
/// `userId` made on your server with a key from Settings › Security › Messenger (required when
/// identity verification is enforced).
/// A custom attribute value: text, a number or true/false. Literals work: `["plan": "pro", "seats": 5, "trial": false]`.
public enum HelpDeskAttributeValue: Encodable, Sendable, Equatable,
    ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral, ExpressibleByBooleanLiteral {
    case text(String), number(Double), bool(Bool)

    public init(stringLiteral value: String) { self = .text(value) }
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
    public init(floatLiteral value: Double) { self = .number(value) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .text(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        }
    }
}

public struct HelpDeskUser: Sendable, Equatable {
    public var userId: String
    public var email: String?
    public var name: String?
    public var phone: String?
    public var userHash: String?

    public init(userId: String, email: String? = nil, name: String? = nil, phone: String? = nil, userHash: String? = nil) {
        self.userId = userId
        self.email = email
        self.name = name
        self.phone = phone
        self.userHash = userHash
    }
}

/// The help desk Messenger for iOS.
///
/// ```swift
/// // At launch (e.g. in your App's init or application(_:didFinishLaunchingWithOptions:))
/// HelpDesk.setup(appId: "abc123", server: URL(string: "https://help.example.com")!)
///
/// // When someone signs in to your app
/// HelpDesk.loginUser(HelpDeskUser(userId: "42", email: "asha@example.com", name: "Asha", userHash: hash))
///
/// // Open the Messenger
/// HelpDesk.present()
///
/// // When they sign out
/// HelpDesk.logout()
/// ```
@MainActor
public enum HelpDesk {
    nonisolated public static let sdkVersion = "0.1.0"

    static var store: MessengerStore?
    private static var banner: InAppBanner?

    static let inAppVisible = CurrentValueSubject<Bool, Never>(true)

    /// Show or hide in-app messages (a teammate's new reply at the bottom, proactive banners and carousels) over your app.
    /// Visible by default, on every screen. Hide them on screens where they'd get in the way (checkout, a video player…)
    /// and show them again when the person leaves: anything that arrived meanwhile then appears.
    public static func setInAppMessageVisibility(_ visible: Bool) { inAppVisible.send(visible) }

    /// Call once at launch with your App ID (Settings › Messenger › Install) and your help desk's address.
    public static func setup(appId: String, server: URL) {
        store?.shutdown()
        let s = MessengerStore(appId: appId, server: server)
        store = s
        s.boot()
        // New replies while the Messenger is closed show as a card over the app
        banner?.hide()
        banner = InAppBanner(store: s)
    }

    /// Someone signed in to your app: their conversations follow them across devices.
    public static func loginUser(_ user: HelpDeskUser) {
        requireSetup()?.login(user)
    }

    /// Use the Messenger without a signed-in user (a lead, kept on this device). This is the default after `setup`.
    public static func loginUnidentifiedUser() {
        requireSetup()?.login(nil)
    }

    /// Update the signed-in user's name, email or phone, and/or custom attributes.
    ///
    /// Attributes work for signed-in users and anonymous visitors. Only attributes set up in the dashboard
    /// (Settings › People data) are kept, e.g. `HelpDesk.updateUser(attributes: ["plan": "pro", "seats": 5])`.
    public static func updateUser(email: String? = nil, name: String? = nil, phone: String? = nil,
                                  attributes: [String: HelpDeskAttributeValue]? = nil) {
        guard let store = requireSetup() else { return }
        if let attributes, !attributes.isEmpty { store.updateAttributes(attributes) }
        guard email != nil || name != nil || phone != nil, var user = store.user else { return }
        if let email { user.email = email }
        if let name { user.name = name }
        if let phone { user.phone = phone }
        store.login(user)
    }

    /// Record that something happened in your app, e.g. `HelpDesk.logEvent("checkout_failed")`. The contact
    /// in the dashboard shows each event's count and when it last happened.
    public static func logEvent(_ name: String) {
        requireSetup()?.logEvent(name)
    }

    /// Someone signed out of your app: forget them on this device and start over as a new visitor.
    public static func logout() {
        requireSetup()?.logout()
    }

    /// Open the Messenger over whatever is on screen.
    public static func present() {
        guard let top = topViewController() else { return }
        present(from: top)
    }

    /// Open the Messenger from a view controller.
    public static func present(from viewController: UIViewController) {
        guard requireSetup() != nil else { return }
        viewController.present(messengerViewController(), animated: true)
    }

    /// Open the Messenger straight on a new message, with `message` already typed in the box (the person
    /// can edit it before sending). Like Intercom's presentMessageComposer.
    public static func presentMessageComposer(_ message: String = "") {
        guard let store = requireSetup() else { return }
        store.composerDraft = message
        store.openRequest = MessengerStore.newConversation
        if !store.messengerVisible { present() }
    }

    /// The Messenger as a view controller, to present or embed yourself.
    public static func messengerViewController() -> UIViewController {
        let host = UIHostingController(rootView: HelpDeskMessenger())
        host.modalPresentationStyle = .pageSheet
        return host
    }

    /// Unread replies across this person's conversations (badge your help button with it).
    public static var unreadCount: Int { store?.unreadCount ?? 0 }

    /// Called on the main thread whenever `unreadCount` changes.
    public static var onUnreadCountChange: ((Int) -> Void)? {
        get { store?.onUnreadCountChange }
        set { store?.onUnreadCountChange = newValue }
    }

    // MARK: Push notifications

    /// Pass the token from `application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`.
    /// Replies from the team then arrive as notifications while the Messenger is closed.
    public static func setDeviceToken(_ deviceToken: Data) {
        requireSetup()?.setPushToken(deviceToken.map { String(format: "%02x", $0) }.joined())
    }

    /// Is this notification from the help desk? (Check before handling your own.)
    public static func isHelpDeskPush(_ userInfo: [AnyHashable: Any]) -> Bool {
        userInfo["helpdesk"] is [String: Any]
    }

    /// Handle a tapped help desk notification: a reply opens the Messenger at its conversation; a push message
    /// from Settings › Proactive messages opens its link (a web page or your app's own deep link), if it has one.
    /// Returns false for other notifications.
    @discardableResult
    public static func handlePush(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let info = userInfo["helpdesk"] as? [String: Any] else { return false }
        if let outboundId = info["outboundId"] as? String {
            store?.outboundEvent(outboundId, "opened")
            if let link = (info["url"] as? String).flatMap(URL.init(string:)) { UIApplication.shared.open(link) }
            return true
        }
        let conversationId = info["conversationId"] as? String
        Task { @MainActor in
            store?.openRequest = conversationId
            if store?.messengerVisible != true { present() }
            await store?.refresh()
        }
        return true
    }

    private static func requireSetup() -> MessengerStore? {
        if store == nil { print("[HelpDesk] Call HelpDesk.setup(appId:server:) first.") }
        return store
    }

    static func topViewController() -> UIViewController? {
        // The app's own window (never an overlay such as the message banner)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let windows = scenes.flatMap(\.windows).filter { $0.windowLevel == .normal && !$0.isHidden }
        let window = windows.first { $0.isKeyWindow } ?? windows.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

/// The Messenger as a SwiftUI view (`.sheet { HelpDeskMessenger() }`). Requires `HelpDesk.setup` first.
public struct HelpDeskMessenger: View {
    public init() {}
    public var body: some View {
        if let store = HelpDesk.store {
            MessengerRoot(store: store)
        } else {
            Text("Call HelpDesk.setup(appId:server:) first.").padding()
        }
    }
}
