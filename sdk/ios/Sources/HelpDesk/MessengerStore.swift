import Foundation
import SwiftUI

/// Everything the Messenger shows, kept up to date from the server and live events.
@MainActor
final class MessengerStore: ObservableObject {
    @Published private(set) var workspace: HDWorkspace?
    @Published private(set) var conversations: [HDConversation] = []
    @Published private(set) var messages: [String: [HDMessage]] = [:]
    @Published private(set) var typing: [String: String] = [:]   // conversationId → teammate name
    @Published private(set) var blocked = false
    @Published private(set) var connected = false
    @Published private(set) var unreadCount = 0 {
        didSet { if unreadCount != oldValue { onUnreadCountChange?(unreadCount) } }
    }

    var onUnreadCountChange: ((Int) -> Void)?
    private(set) var user: HelpDeskUser?

    let appId: String
    let api: APIClient
    private var realtime: Realtime?
    private var customerId: String { didSet { api.customerId = customerId } }
    private let defaults = UserDefaults.standard
    private var typingTimers: [String: Task<Void, Never>] = [:]
    private var lastTypingSent: Date = .distantPast

    private var idKey: String { "helpdesk.\(appId).customerId" }
    private var userKey: String { "helpdesk.\(appId).userId" }

    init(appId: String, server: URL) {
        self.appId = appId
        let stored = UserDefaults.standard.string(forKey: "helpdesk.\(appId).customerId")
        let id = stored ?? UUID().uuidString.lowercased()
        self.api = APIClient(server: server, appId: appId, customerId: id)
        self.customerId = id
        if stored == nil { defaults.set(id, forKey: idKey) }
    }

    // MARK: - Lifecycle

    func boot() {
        realtime = Realtime(server: api.server, onConnect: { [weak self] in
            Task { @MainActor in self?.joinRoom() }
        }, onEvent: { [weak self] name, payload, raw in
            Task { @MainActor in self?.handle(event: name, payload: payload, raw: raw) }
        })
        realtime?.start()
        Task { await refresh(ping: true) }
    }

    func shutdown() {
        realtime?.stop()
        realtime = nil
    }

    func login(_ user: HelpDeskUser?) {
        self.user = user
        if let user { defaults.set(user.userId, forKey: userKey) } else { defaults.removeObject(forKey: userKey) }
        Task { await refresh(ping: true) }
    }

    /// Forget this person on this device: a new visitor id, no conversations.
    func logout() {
        user = nil
        defaults.removeObject(forKey: userKey)
        customerId = UUID().uuidString.lowercased()
        defaults.set(customerId, forKey: idKey)
        conversations = []
        messages = [:]
        typing = [:]
        recountUnread()
        joinRoom()
        Task { await refresh(ping: true) }
    }

    /// Reload everything (on open, and after sign-in changes).
    func refresh(ping: Bool = false) async {
        if ping { await sendPing() }
        async let ws: HDWorkspace? = try? api.get("/api/workspace/public")
        async let convs: [HDConversation]? = try? api.get("/api/messenger/conversations")
        if let w = await ws { workspace = w }
        if let c = await convs { conversations = c; recountUnread() }
    }

    private struct Ping: Encodable {
        let host: String, kind: String, platform: String
        let customerId: String
        let userId: String?, userHash: String?, name: String?, email: String?, phone: String?
        let device: DeviceInfo
    }

    private func sendPing() async {
        let body = Ping(host: DeviceInfo.appHost, kind: "mobile", platform: "ios", customerId: customerId,
                        userId: user?.userId, userHash: user?.userHash, name: user?.name, email: user?.email, phone: user?.phone,
                        device: DeviceInfo.current)
        guard let result: HDPingResult = try? await api.post("/api/messenger/ping", body) else { return }
        if result.allowed == false { blocked = true; return }
        blocked = false
        if result.identity == "rejected" {
            print("[HelpDesk] Identity verification failed (missing or wrong userHash). Continuing as an anonymous visitor.")
        }
        // A signed-in person has one contact on every device: use its id from now on
        if let canonical = result.customerId, canonical != customerId {
            customerId = canonical
            defaults.set(canonical, forKey: idKey)
            joinRoom()
        }
    }

    private func joinRoom() {
        realtime?.emit("messenger:join", ["customerId": customerId, "appId": appId])
        connected = true
    }

    // MARK: - Conversations

    func loadMessages(_ conversationId: String) async {
        guard let list: [HDMessage] = try? await api.get("/api/messages/\(conversationId)") else { return }
        messages[conversationId] = list.filter(Self.visible)
    }

    private struct NewConversation: Encodable {
        let customerId: String
        let externalUserId: String?, userHash: String?, name: String?, email: String?, phone: String?
        let initialMessage: String
        let initialAttachments: [HDAttachment]?
        let messageMetadata: [String: String]
        let session: [String: String]
    }

    /// Start a conversation with its first message. Returns the new conversation.
    func startConversation(text: String, attachments: [HDAttachment] = []) async throws -> HDConversation {
        let device = DeviceInfo.current
        let body = NewConversation(
            customerId: customerId, externalUserId: user?.userId, userHash: user?.userHash,
            name: user?.name, email: user?.email, phone: user?.phone,
            initialMessage: text, initialAttachments: attachments.isEmpty ? nil : attachments,
            messageMetadata: ["platform": "ios", "channel": "ios", "os": device.os],
            session: ["os": device.os, "device": device.model, "currentPage": DeviceInfo.appName,
                      "timezone": TimeZone.current.identifier]
        )
        let conv: HDConversation = try await api.post("/api/tickets", body)
        upsert(conv)
        await loadMessages(conv.id)
        await sendPing() // the contact exists now: record the app version, OS and visit
        return conv
    }

    private struct NewMessage: Encodable {
        struct Sender: Encodable { let id: String; let name: String; let type = "customer" }
        let conversationId: String
        let sender: Sender
        let content: String
        let attachments: [HDAttachment]
        let metadata: [String: String]
    }

    func send(text: String, attachments: [HDAttachment] = [], in conversationId: String) async throws {
        let body = NewMessage(conversationId: conversationId,
                              sender: .init(id: customerId, name: user?.name ?? "Visitor"),
                              content: text, attachments: attachments,
                              metadata: ["platform": "ios", "channel": "ios", "os": DeviceInfo.current.os])
        let msg: HDMessage = try await api.post("/api/messages", body)
        append(msg)
    }

    func upload(data: Data, filename: String, mimeType: String) async throws -> HDAttachment {
        try await api.upload(data: data, filename: filename, mimeType: mimeType)
    }

    /// The customer read this conversation: clears its unread count (and tells the team "Seen").
    func markSeen(_ conversationId: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }), conversations[idx].unread > 0 else { return }
        Task { try? await api.postIgnoringResult("/api/messages/seen/\(conversationId)", ["role": "customer"], method: "PUT") }
    }

    func userIsTyping(in conversationId: String) {
        guard Date().timeIntervalSince(lastTypingSent) > 2 else { return }
        lastTypingSent = Date()
        realtime?.emit("customer:typing", ["conversationId": conversationId])
    }

    // MARK: - Live events

    private func handle(event: String, payload: JSONValue, raw: Data) {
        let decoder = JSONDecoder()
        switch event {
        case "message:new", "message:update":
            if let msg = try? decoder.decode(HDMessage.self, from: raw) {
                if event == "message:new" { typing[msg.conversationId] = nil }
                append(msg)
            }
        case "message:deleted":
            if let id = payload["messageId"]?.stringValue, let conv = payload["conversationId"]?.stringValue {
                messages[conv]?.removeAll { $0.id == id }
            }
        case "conversation:new", "conversation:update":
            if let conv = try? decoder.decode(HDConversation.self, from: raw) { upsert(conv) }
        case "conversation:deleted":
            if let id = payload.stringValue {
                conversations.removeAll { $0.id == id }
                messages[id] = nil
                recountUnread()
            }
        case "agent:typing":
            guard let conv = payload["conversationId"]?.stringValue else { return }
            if case .bool(true)? = payload["isTyping"] {
                typing[conv] = payload["agentName"]?.stringValue ?? "Someone"
                typingTimers[conv]?.cancel()
                typingTimers[conv] = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 6_000_000_000)
                    if !Task.isCancelled { self?.typing[conv] = nil }
                }
            } else {
                typing[conv] = nil
            }
        case "chatflow:updated", "availability:changed":
            Task { if let w: HDWorkspace = try? await api.get("/api/workspace/public") { workspace = w } }
        default:
            break
        }
    }

    private func append(_ msg: HDMessage) {
        guard Self.visible(msg) else { return }
        var list = messages[msg.conversationId] ?? []
        if let i = list.firstIndex(where: { $0.id == msg.id }) { list[i] = msg } else { list.append(msg) }
        messages[msg.conversationId] = list
    }

    private func upsert(_ conv: HDConversation) {
        if let i = conversations.firstIndex(where: { $0.id == conv.id }) { conversations[i] = conv } else { conversations.insert(conv, at: 0) }
        conversations.sort { $0.updated > $1.updated }
        recountUnread()
    }

    private func recountUnread() {
        unreadCount = conversations.reduce(0) { $0 + $1.unread }
    }

    /// What a customer sees: never notes, and of server lines only the ones meant for them.
    nonisolated static func visible(_ m: HDMessage) -> Bool {
        if m.isInternalNote == true { return false }
        if m.sender.type == "system" { return ["customer_event", "csat_request"].contains(m.metadataType ?? "") }
        return true
    }
}
