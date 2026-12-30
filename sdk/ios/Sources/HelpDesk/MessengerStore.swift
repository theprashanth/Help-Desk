import Foundation
import SwiftUI
import UIKit
import Network

/// Everything the Messenger shows, kept up to date from the server and live events.
@MainActor
final class MessengerStore: ObservableObject {
    @Published private(set) var workspace: HDWorkspace?
    @Published private(set) var conversations: [HDConversation] = []
    @Published private(set) var messages: [String: [HDMessage]] = [:]
    @Published private(set) var typing: [String: String] = [:]   // conversationId → teammate name
    @Published private(set) var blocked = false
    /// The first load (workspace and conversations) has finished: until then the screens show skeletons
    @Published private(set) var loaded = false
    @Published private(set) var connected = false
    /// The server can't be reached (for a few seconds now): screens show "Can't connect right now" with Retry.
    /// What was cached from the last visit (logo, colours, chats) still shows meanwhile.
    @Published private(set) var offline = false
    @Published private(set) var unreadCount = 0 {
        didSet { if unreadCount != oldValue { onUnreadCountChange?(unreadCount) } }
    }

    @Published private(set) var ticketTypes: [HDTicketType] = []
    /// A teammate's new reply to show as a banner over the app while the Messenger is closed.
    @Published var banner: HDMessage?
    /// A conversation to open (a tapped notification or banner).
    @Published var openRequest: String?
    /// True while the Messenger is on screen (no banner or proactive message over the app then).
    @Published var messengerVisible = false
    /// Open tracker issues' public notices, on the home screen.
    @Published private(set) var knownIssues: [HDKnownIssue] = []
    /// Proactive messages (Settings › Proactive messages) for this person, shown over the app.
    @Published var outboundChat: HDOutbound?
    @Published var outboundBanner: HDOutbound?
    @Published var carousel: HDOutbound?
    @Published var survey: HDOutbound?
    /// A checklist on the home screen, until every task is done or it's hidden.
    @Published var checklist: HDOutbound?
    /// Survey answers go out one after another, so a step never overtakes the one before it.
    private var surveySend: Task<Void, Never>?
    /// A proactive chat message the person tapped: the new conversation starts with it.
    @Published var pendingOutbound: HDOutbound?
    /// Text to put in the message box of the next new conversation (HelpDesk.presentMessageComposer).
    @Published var composerDraft: String?
    var onUnreadCountChange: ((Int) -> Void)?
    private(set) var user: HelpDeskUser?
    let localizer = Localizer()
    private var pushToken: String?

    let appId: String
    let api: APIClient
    private var realtime: Realtime?
    private var customerId: String { didSet { api.customerId = customerId } }
    private let defaults = UserDefaults.standard
    private var typingTimers: [String: Task<Void, Never>] = [:]
    private var lastTypingSent: Date = .distantPast
    private var foregroundObserver: NSObjectProtocol?
    /// Retrying a failed load: the next try, how many tries so far, and when it started failing
    private var retryTask: Task<Void, Never>?
    private var offlineTask: Task<Void, Never>?
    private var failures = 0
    private var pingPending = false
    /// When the server last heard from this app: coming back after 30 minutes or more is a new visit (Analytics › active users).
    private var lastPingAt: Date = .distantPast
    private var pathMonitor: NWPathMonitor?

    private var idKey: String { "helpdesk.\(appId).customerId" }
    private var userKey: String { "helpdesk.\(appId).userId" }
    /// Name, email and phone the visitor typed into the details form, so it doesn't ask them again
    private var detailsKey: String { "helpdesk.\(appId).details" }

    init(appId: String, server: URL) {
        self.appId = appId
        let stored = UserDefaults.standard.string(forKey: "helpdesk.\(appId).customerId")
        let id = stored ?? UUID().uuidString.lowercased()
        self.api = APIClient(server: server, appId: appId, customerId: id)
        self.customerId = id
        if stored == nil { defaults.set(id, forKey: idKey) }
        restoreCache()
    }

    // MARK: - Offline cache

    /// The last workspace, chats and their latest messages, so the Messenger still shows them without a connection.
    private struct Snapshot: Codable {
        var customerId: String
        var workspace: HDWorkspace?
        var conversations: [HDConversation]
        var knownIssues: [HDKnownIssue]
        var messages: [String: [HDMessage]]
    }

    private var cacheURL: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("HelpDesk", isDirectory: true)
            .appendingPathComponent("messenger-\(appId.filter { $0.isLetter || $0.isNumber }).json")
    }

    private func restoreCache() {
        guard let url = cacheURL, let data = try? Data(contentsOf: url),
              let snap = try? JSONDecoder().decode(Snapshot.self, from: data) else { return }
        workspace = snap.workspace
        knownIssues = snap.knownIssues
        // Chats belong to one person: only theirs
        if snap.customerId == customerId {
            conversations = snap.conversations
            messages = snap.messages
            recountUnread()
        }
        loaded = workspace != nil
    }

    private func saveCache() {
        guard let url = cacheURL, workspace != nil else { return }
        // Messages of the latest few chats only (the home's Recent message and what was opened last)
        let keep = Set(conversations.prefix(10).map(\.id))
        let snap = Snapshot(customerId: customerId, workspace: workspace, conversations: conversations,
                            knownIssues: knownIssues, messages: messages.filter { keep.contains($0.key) })
        guard let data = try? JSONEncoder().encode(snap) else { return }
        Task.detached(priority: .utility) {
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: .atomic)
        }
    }

    // MARK: - Retry

    /// A load failed: try again after 2, 4, 8, 16, then every 30 seconds; after 3 seconds say so on screen.
    private func loadFailed(ping: Bool) {
        if ping { pingPending = true }
        failures += 1
        if offlineTask == nil && !offline {
            offlineTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                guard !Task.isCancelled, let self else { return }
                self.offline = true
                self.offlineTask = nil
            }
        }
        guard retryTask == nil else { return }
        let delay = min(30.0, pow(2.0, Double(min(failures, 5))))
        retryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled, let self else { return }
            self.retryTask = nil
            await self.refresh(ping: self.pingPending)
        }
    }

    private func loadSucceeded() {
        failures = 0
        retryTask?.cancel(); retryTask = nil
        offlineTask?.cancel(); offlineTask = nil
        offline = false
    }

    /// Try again now (the Retry button, the app coming back, the network or live connection returning).
    func retryNow() {
        guard failures > 0 || offline else { return }
        retryTask?.cancel(); retryTask = nil
        Task { await refresh(ping: pingPending) }
    }

    // MARK: - Lifecycle

    func boot() {
        realtime = Realtime(server: api.server, onConnect: { [weak self] in
            // Connected again after the server was down: load what was missed
            Task { @MainActor in self?.joinRoom(); self?.retryNow() }
        }, onEvent: { [weak self] name, payload, raw in
            Task { @MainActor in self?.handle(event: name, payload: payload, raw: raw) }
        })
        // Dropped: check the server now, so "Can't connect" shows (and retries start) while the Messenger is open
        realtime?.onDisconnect = { [weak self] in Task { @MainActor in await self?.refresh() } }
        realtime?.start()
        Task { await refresh(ping: true) }
        // Back from the background: catch up on replies (the unread count) and proactive messages, and check in
        // again after 30 minutes away so the person counts as active that day
        foregroundObserver = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                await self.refresh(ping: self.pingPending || Date().timeIntervalSince(self.lastPingAt) >= 30 * 60)
                await self.checkOutbound()
            }
        }
        // The network came back: don't wait for the next retry
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in self?.retryNow() }
        }
        monitor.start(queue: DispatchQueue(label: "helpdesk.network"))
        pathMonitor = monitor
    }

    func shutdown() {
        realtime?.stop()
        realtime = nil
        if let o = foregroundObserver { NotificationCenter.default.removeObserver(o) }
        foregroundObserver = nil
        pathMonitor?.cancel(); pathMonitor = nil
        retryTask?.cancel(); retryTask = nil
        offlineTask?.cancel(); offlineTask = nil
    }

    func login(_ user: HelpDeskUser?) {
        self.user = user
        if let user { defaults.set(user.userId, forKey: userKey) } else { defaults.removeObject(forKey: userKey) }
        Task { await refresh(ping: true) }
    }

    /// Forget this person on this device: a new visitor id, no conversations.
    func logout() {
        let previous = customerId
        Task { await unregisterPushToken(for: previous) }
        user = nil
        defaults.removeObject(forKey: userKey)
        defaults.removeObject(forKey: detailsKey)
        customerId = UUID().uuidString.lowercased()
        defaults.set(customerId, forKey: idKey)
        conversations = []
        messages = [:]
        typing = [:]
        outboundChat = nil; outboundBanner = nil; carousel = nil; survey = nil; checklist = nil; pendingOutbound = nil
        recountUnread()
        saveCache()
        joinRoom()
        Task { await refresh(ping: true) }
    }

    /// Reload everything (on open, and after sign-in changes).
    /// Sent with each message: from the app (not a browser), on this phone.
    private var messageMeta: [String: String] {
        let d = DeviceInfo.current
        return ["platform": "ios", "channel": "app", "os": d.os, "device": d.model, "appName": DeviceInfo.appName]
    }

    /// City and country from the IP (as the website Messenger does), for the dashboard's Location.
    private var locationInfo: [String: String] {
        (defaults.dictionary(forKey: "helpdesk.geo") as? [String: String]) ?? [:]
    }

    /// Looks the location up on ipapi.co (like the website Messenger), at most once a day.
    private func loadLocation() async {
        if Date().timeIntervalSince1970 < defaults.double(forKey: "helpdesk.geoUntil") { return }
        guard let url = URL(string: "https://ipapi.co/json/"),
              let (data, _) = try? await URLSession.shared.data(from: url),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let country = o["country_name"] as? String else { return }
        var geo = ["country": (o["city"] as? String).map { $0.isEmpty ? country : "\($0), \(country)" } ?? country]
        if let ip = o["ip"] as? String { geo["ip"] = ip }
        defaults.set(geo, forKey: "helpdesk.geo")
        defaults.set(Date().timeIntervalSince1970 + 86_400, forKey: "helpdesk.geoUntil")
    }

    func refresh(ping: Bool = false) async {
        if ping { pingPending = !(await sendPing()) }
        Task { await loadLocation() }
        async let ws: HDWorkspace? = try? api.get("/api/workspace/public")
        async let convs: [HDConversation]? = try? api.get("/api/messenger/conversations")
        async let types: [HDTicketType]? = try? api.get("/api/messenger/ticket-types")
        async let issues: [HDKnownIssue]? = try? api.get("/api/messenger/known-issues")
        if let w = await ws {
            let languageChanged = w.messenger?.autoLanguage != workspace?.messenger?.autoLanguage
            workspace = w
            if languageChanged || ping {
                if w.messenger?.autoLanguage == true { await localizer.load(api: api) }
            }
        }
        let w = await ws, c = await convs
        if let c { conversations = c; recountUnread() }
        if let k = await issues { knownIssues = k }
        // Nothing came back: the server is down or unreachable; keep what's on screen and try again
        if w == nil || c == nil { loadFailed(ping: ping) } else { loadSucceeded() }
        // The header and greeting show as soon as the workspace is in; the cards wait for this
        if workspace != nil && !loaded { loaded = true }
        if let t = await types { ticketTypes = t }
        // The home screen's "Recent message" shows who wrote last: have that conversation's messages
        if !offline, let latest = conversations.first, messages[latest.id] == nil { await loadMessages(latest.id) }
        saveCache()
        if ping {
            await registerPushToken()
            await checkOutbound()
        }
    }

    private struct Ping: Encodable {
        let host: String, kind: String, platform: String
        let customerId: String
        let userId: String?, userHash: String?, name: String?, email: String?, phone: String?
        let device: DeviceInfo
        let attributes: [String: HelpDeskAttributeValue]?
    }

    /// Custom attributes not yet sent (updateUser(attributes:)); they go with the next ping.
    private var pendingAttributes: [String: HelpDeskAttributeValue] = [:]

    func updateAttributes(_ attributes: [String: HelpDeskAttributeValue]) {
        pendingAttributes.merge(attributes) { _, new in new }
        Task { await sendPing() }
    }

    private struct EventBody: Encodable { let customerId: String; let name: String }
    private struct OK: Decodable { let ok: Bool? }

    func logEvent(_ name: String) {
        let event = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !event.isEmpty else { return }
        Task {
            do { let _: OK = try await api.post("/api/messenger/events", EventBody(customerId: customerId, name: event)) }
            catch { print("[HelpDesk] logEvent(\"\(event)\") failed: \(error.localizedDescription)") }
            if checklist != nil { await refreshChecklist() } // the event may have ticked off a checklist task
        }
    }

    @discardableResult
    private func sendPing() async -> Bool {
        let body = Ping(host: DeviceInfo.appHost, kind: "mobile", platform: "ios", customerId: customerId,
                        userId: user?.userId, userHash: user?.userHash, name: user?.name, email: user?.email, phone: user?.phone,
                        device: DeviceInfo.current, attributes: pendingAttributes.isEmpty ? nil : pendingAttributes)
        let sent = pendingAttributes
        guard let result: HDPingResult = try? await api.post("/api/messenger/ping", body) else { return false }
        lastPingAt = Date()
        // Sent: drop them, unless they changed while the ping was on its way
        if !sent.isEmpty && pendingAttributes == sent { pendingAttributes = [:] }
        if result.allowed == false { blocked = true; return true }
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
        return true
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
        let outboundId: String?
    }

    /// Start a conversation with its first message. Returns the new conversation.
    /// After a tapped proactive chat message, that message opens the conversation (from its teammate).
    func startConversation(text: String, attachments: [HDAttachment] = []) async throws -> HDConversation {
        let outbound = pendingOutbound
        let device = DeviceInfo.current
        let body = NewConversation(
            customerId: customerId, externalUserId: user?.userId, userHash: user?.userHash,
            name: user?.name, email: user?.email, phone: user?.phone,
            initialMessage: text, initialAttachments: attachments.isEmpty ? nil : attachments,
            messageMetadata: messageMeta,
            session: ["os": device.os, "device": device.model, "currentPage": DeviceInfo.appName,
                      "timezone": TimeZone.current.identifier].merging(locationInfo) { a, _ in a },
            outboundId: outbound?.id
        )
        let conv: HDConversation = try await api.post("/api/tickets", body)
        if outbound != nil { pendingOutbound = nil }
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
                              metadata: messageMeta)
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

    // MARK: - Chat flow

    private struct FlowStart: Encodable {
        let customerId: String
        let externalUserId: String?, userHash: String?
        let answers: [String: String]
        let known: [String: String]
        let session: [String: String]
    }

    /// Details the app already gave (the bot doesn't ask for them again).
    var knownDetails: [String: String] {
        // What the visitor typed before on this device, then what your app passed (which wins)
        var k = (defaults.dictionary(forKey: detailsKey) as? [String: String]) ?? [:]
        if let n = user?.name, !n.isEmpty { k["name"] = n }
        if let e = user?.email, !e.isEmpty { k["email"] = e }
        if let p = user?.phone, !p.isEmpty { k["phone"] = p }
        return k
    }

    /// The details form is finished (or not needed): the bot greets and shows its menu.
    func startChatFlow(answers: [String: String]) async throws -> HDConversation {
        let device = DeviceInfo.current
        let body = FlowStart(customerId: customerId, externalUserId: user?.userId, userHash: user?.userHash,
                             answers: answers, known: knownDetails,
                             session: ["os": device.os, "device": device.model, "currentPage": DeviceInfo.appName,
                                       "timezone": TimeZone.current.identifier].merging(locationInfo) { a, _ in a })
        let conv: HDConversation = try await api.post("/api/chat-flow/start", body)
        rememberDetails(answers)
        upsert(conv)
        await loadMessages(conv.id)
        await sendPing()
        return conv
    }

    /// Keep the name, email and phone just typed so the next new conversation skips those questions.
    private func rememberDetails(_ answers: [String: String]) {
        var saved = (defaults.dictionary(forKey: detailsKey) as? [String: String]) ?? [:]
        for q in workspace?.liveFlow?.questions ?? [] where ["name", "email", "phone"].contains(q.type) {
            if let v = answers[q.id], !v.isEmpty { saved[q.type] = v }
        }
        defaults.set(saved, forKey: detailsKey)
    }

    private struct FlowAction: Encodable { let conversationId: String; let action: String; let optionId: String? }

    /// A tap on one of the bot's buttons.
    func flowAction(_ button: FlowButton, in conversationId: String) async throws {
        let conv: HDConversation = try await api.post("/api/chat-flow/action",
            FlowAction(conversationId: conversationId, action: button.action, optionId: button.optionId))
        upsert(conv)
        await loadMessages(conversationId)
    }

    // MARK: - CSAT

    private struct Rate: Encodable { let score: Int; let comment: String? }

    func rate(_ conversationId: String, score: Int, comment: String?) async throws {
        try await api.postIgnoringResult("/api/conversations/\(conversationId)/rating", Rate(score: score, comment: comment))
        if let conv: [HDConversation] = try? await api.get("/api/messenger/conversations") { conversations = conv; recountUnread() }
    }

    // MARK: - Tickets

    private struct NewTicket: Encodable {
        let customerId: String
        let externalUserId: String?, userHash: String?, name: String?, email: String?, phone: String?
        let ticketTypeId: String
        let title: String
        let ticketFields: [String: JSONValue]
        let initialMessage: String?
        let messageMetadata: [String: String]
    }

    func submitTicket(type: HDTicketType, title: String, fields: [String: JSONValue], details: String?) async throws -> HDConversation {
        let body = NewTicket(customerId: customerId, externalUserId: user?.userId, userHash: user?.userHash,
                             name: user?.name, email: user?.email, phone: user?.phone,
                             ticketTypeId: type.id, title: title, ticketFields: fields,
                             initialMessage: (details?.isEmpty ?? true) ? nil : details,
                             messageMetadata: messageMeta)
        let conv: HDConversation = try await api.post("/api/tickets", body)
        upsert(conv)
        await sendPing()
        return conv
    }

    // MARK: - Help center

    func helpHome() async throws -> HDHelpHome { try await api.get("/api/help/home") }
    func helpCollection(_ id: String) async throws -> HDCollectionDetail { try await api.get("/api/help/collections/\(id)") }
    func helpArticle(_ id: String) async throws -> HDArticle { try await api.get("/api/help/articles/\(id)") }
    func helpSearch(_ q: String) async throws -> [HDArticleSummary] {
        let query = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        return try await api.get("/api/help/search?q=\(query)")
    }
    func helpFeedback(_ id: String, helpful: Bool) async {
        try? await api.postIgnoringResult("/api/help/articles/\(id)/feedback", ["helpful": helpful])
    }

    // MARK: - Push notifications

    /// The device token from didRegisterForRemoteNotificationsWithDeviceToken (hex).
    func setPushToken(_ token: String) {
        pushToken = token
        Task { await registerPushToken() }
    }

    private struct PushRegistration: Encodable {
        let customerId: String; let token: String; let platform: String; let bundleId: String; let sandbox: Bool
    }

    private func registerPushToken() async {
        guard let token = pushToken else { return }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        try? await api.postIgnoringResult("/api/messenger/push-token", PushRegistration(
            customerId: customerId, token: token, platform: "ios", bundleId: DeviceInfo.appHost, sandbox: sandbox))
    }

    private func unregisterPushToken(for oldCustomerId: String) async {
        guard let token = pushToken else { return }
        try? await api.postIgnoringResult("/api/messenger/push-token", ["customerId": oldCustomerId, "token": token, "remove": "true"])
    }

    // MARK: - Proactive messages, GIFs

    private struct OutboundQuery: Encodable { let customerId: String; let url: String; let platform: String }
    private struct OutboundEvent: Encodable { let customerId: String; let event: String }

    /// Live proactive messages for this person in the iOS app (on launch, sign-in and return to the app).
    func checkOutbound() async {
        guard !blocked,
              let list: [HDOutbound] = try? await api.post("/api/messenger/outbound", OutboundQuery(customerId: customerId, url: "", platform: "ios"))
        else { return }
        if outboundChat == nil, let chat = list.first(where: { $0.kind == "chat" }), pendingOutbound?.id != chat.id { outboundChat = chat }
        if outboundBanner == nil, let banner = list.first(where: { $0.kind == "banner" }) { outboundBanner = banner }
        if carousel == nil, let c = list.first(where: { $0.kind == "carousel" && !($0.screens ?? []).isEmpty }) { carousel = c }
        if survey == nil, let sv = list.first(where: { $0.kind == "survey" && !($0.questions ?? []).isEmpty }) { survey = sv }
        applyChecklist(list)
    }

    /// The Messenger opened: the checklist's progress may have moved on (an event, another device).
    func refreshChecklist() async {
        guard !blocked,
              let list: [HDOutbound] = try? await api.post("/api/messenger/outbound", OutboundQuery(customerId: customerId, url: "", platform: "ios"))
        else { return }
        applyChecklist(list)
    }

    private func applyChecklist(_ list: [HDOutbound]) {
        checklist = list.first(where: { $0.kind == "checklist" && !($0.tasks ?? []).isEmpty })
    }

    private struct TaskDone: Encodable { let customerId: String; let taskId: String }
    private struct TaskList: Decodable { let tasks: [HDChecklistTask] }

    /// A checklist task finished (its button or "Mark as done").
    func checklistTaskDone(_ taskId: String) {
        guard let c = checklist else { return }
        checklist?.tasks = c.tasks?.map { var t = $0; if t.id == taskId { t.done = true }; return t }
        Task {
            if let r: TaskList = try? await api.post("/api/messenger/outbound/\(c.id)/tasks", TaskDone(customerId: customerId, taskId: taskId)), checklist?.id == c.id {
                checklist?.tasks = r.tasks
            }
        }
    }

    /// "Hide": the checklist goes away for good (counted as dismissed unless it was finished).
    func hideChecklist() {
        guard let c = checklist else { return }
        if !(c.tasks ?? []).allSatisfy({ $0.done == true }) { outboundEvent(c.id, "dismissed") }
        checklist = nil
    }

    private struct SurveyBody: Encodable { let customerId: String; let answers: [String: HDSurveyValue]; let done: Bool }

    /// Save a survey's answers so far (after each step); `done` once they reach the end.
    func sendSurveyAnswers(_ id: String, _ answers: [String: HDSurveyValue], done: Bool) {
        let body = SurveyBody(customerId: customerId, answers: answers, done: done)
        let previous = surveySend
        surveySend = Task { [api] in
            await previous?.value
            try? await api.postIgnoringResult("/api/messenger/outbound/\(id)/answers", body)
        }
    }

    /// "opened" (tapped, or a carousel finished) or "dismissed".
    func outboundEvent(_ id: String, _ event: String) {
        let body = OutboundEvent(customerId: customerId, event: event)
        Task { try? await api.postIgnoringResult("/api/messenger/outbound/\(id)/event", body) }
    }

    /// The proactive chat message was tapped: open the Messenger on a new conversation that starts with it.
    func openOutboundChat() {
        guard let chat = outboundChat else { return }
        outboundEvent(chat.id, "opened")
        pendingOutbound = chat
        outboundChat = nil
        openRequest = Self.newConversation
    }

    /// `openRequest` value for "a new conversation".
    static let newConversation = "__new__"

    /// Open-chat limit (Settings › Messenger › Conversation): the chat to continue when this customer may not
    /// start another, else nil. Tickets and resolved or closed chats don't count.
    var chatToContinue: HDConversation? {
        let look = workspace?.messenger?.conversation
        let limit = look?.allowNewWhileOpen == false ? 1 : (look?.maxOpen ?? 0)
        guard limit > 0 else { return nil }
        let open = conversations
            .filter { ($0.kind ?? "conversation") == "conversation" && !["resolved", "closed", "archived"].contains($0.status) }
            .sorted { $0.updated > $1.updated }
        return open.count >= limit ? open.first : nil
    }

    /// GIF search (trending when `query` is empty). Nil when GIFs are off.
    func searchGifs(_ query: String) async -> [HDGif]? {
        let q = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        guard let r: HDGifResult = try? await api.get("/api/messenger/gifs?q=\(q)"), r.enabled != false else { return nil }
        return r.gifs ?? []
    }

    // MARK: - Live events

    private func handle(event: String, payload: JSONValue, raw: Data) {
        let decoder = JSONDecoder()
        switch event {
        case "message:new", "message:update":
            if let msg = try? decoder.decode(HDMessage.self, from: raw) {
                if event == "message:new" {
                    typing[msg.conversationId] = nil
                    if !messengerVisible && Self.visible(msg) && msg.isTeammateReply { banner = msg }
                }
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
        case "chatflow:updated", "availability:changed", "messenger:updated":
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
