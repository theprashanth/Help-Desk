import Foundation

/// A file attached to a message.
public struct HDAttachment: Codable, Hashable, Sendable {
    public let name: String
    public let url: String
    public let type: String   // "image", "pdf" or "file"
    public let size: Int?

    public var isImage: Bool { type == "image" }
}

/// Who wrote a message.
public struct HDSender: Codable, Hashable, Sendable {
    public let type: String   // "customer", "agent" or "system"
    public let id: String
    public let name: String
    public let avatar: String?
}

/// One message in a conversation, as the customer sees it.
public struct HDMessage: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let conversationId: String
    public let sender: HDSender
    public let content: String
    public let attachments: [HDAttachment]?
    public let isInternalNote: Bool?
    public let seen: Bool?
    public let createdAt: String
    public let metadata: JSONValue?

    public var isFromCustomer: Bool { sender.type == "customer" }
    /// Written by a person on the team (not the chat-flow bot, the AI Agent or an automatic message).
    var isTeammateReply: Bool {
        sender.type == "agent" && sender.id != "bot" && sender.id != "ai-agent" && !["bot", "auto_reply", "bot_choice"].contains(metadataType ?? "")
    }
    /// Server-made lines such as "Ticket resolved" (shown centred, not as a bubble).
    public var isSystemLine: Bool { sender.type == "system" }
    var metadataType: String? { metadata?["type"]?.stringValue }
    /// Help articles to open from this message: ones a teammate shared, or the AI Agent's sources.
    var linkedArticles: [HDArticleLink] {
        func list(_ key: String) -> [HDArticleLink] {
            guard case .array(let items)? = metadata?[key] else { return [] }
            return items.compactMap { item in
                guard let id = item["id"]?.stringValue, let title = item["title"]?.stringValue else { return nil }
                return HDArticleLink(id: id, title: title)
            }
        }
        return list("articles") + (metadataType == "ai_agent" ? list("sources") : [])
    }
    var date: Date { HDDate.parse(createdAt) ?? Date() }
}

/// A conversation or ticket the customer started.
public struct HDConversation: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let ticketNumber: String?
    public let status: String
    public let kind: String?
    public let title: String?
    public let customerSnippet: String?
    public let lastMessageSnippet: String?
    public let unreadCountCustomer: Int?
    public let createdAt: String
    public let updatedAt: String
    public let ticketSubmitted: Bool?
    public let bot: HDBotState?
    public let rating: HDRating?
    public let csatRequestedAt: String?
    /// A teammate has answered in it (the home's "Recent message" prefers these, even closed)
    public let teammateReplied: Bool?

    public var unread: Int { unreadCountCustomer ?? 0 }
    var preview: String { customerSnippet ?? lastMessageSnippet ?? title ?? "" }
    var updated: Date { HDDate.parse(updatedAt) ?? Date() }
    var isOpen: Bool { status == "open" || status == "waiting" }
    var isTicket: Bool { kind == "ticket" }
    /// Opened from "Send us a message" and left at the bot's menu without tapping or typing anything: not listed.
    var isUntouchedFlow: Bool { !isTicket && bot?.state == "menu" && bot?.node == nil && (bot?.path ?? []).isEmpty }
    /// The bot is still answering (its buttons are showing, the composer waits).
    var botActive: Bool { bot.map { $0.state == "menu" || $0.state == "confirm" } ?? false }
    /// A ticket's state as customers see it.
    var ticketState: String {
        if ticketSubmitted == true && status == "open" { return "submitted" }
        return status == "closed" ? "resolved" : status
    }
}

/// A teammate shown in the Messenger header.
public struct HDTeammate: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let avatar: String?
}

/// Settings › Messenger, as the server sends it to every Messenger (already branded).
public struct HDLook: Codable, Hashable, Sendable {
    public let brandName: String?
    public let themeColor: String?
    public let homeColor: String?
    /// Settings › Messenger › Chat bubble colors: nil/"brand", "sky-blue" or "classic"
    public let bubbleStyle: String?
    public let greeting: String?
    public let welcome: String?
    public let logoUrl: String?
    public let autoLanguage: Bool?
    public let home: HDHome?
    public let conversation: HDConversationLook?
}

/// Settings › Messenger › Conversation.
public struct HDConversationLook: Codable, Hashable, Sendable {
    public let showReplyTime: Bool?
    /// false = one open chat per customer.
    public let allowNewWhileOpen: Bool?
    /// Most open chats per customer (unset = no limit). At the limit, "Send us a message" continues the latest one.
    public let maxOpen: Int?
}

/// Settings › Messenger › Home: the greeting at the top.
public struct HDHome: Codable, Hashable, Sendable {
    public let heading: String?      // replaces "Hello there!"
    public let subheading: String?   // replaces "How can we help?"
    public let showHeading: Bool?
    public let greetUser: Bool?      // "Hi {name} 👋" when we know the name
    public let logo: String?         // where the logo goes: left (default), center, greeting (above it, larger) or hidden
    public let logoSize: String?     // small, medium (default), large or custom
    public let logoHeight: Double?   // custom: the height in points
}

/// Which Messenger inputs customers get (Settings › Security › Attachments).
public struct HDInputs: Codable, Hashable, Sendable {
    public let files: Bool?
    public let mic: Bool?    // speech to text
    public let gifs: Bool?   // GIF search (also false when the server has no GIPHY key)
}

/// GET /api/workspace/public
public struct HDWorkspace: Codable, Hashable, Sendable {
    public let name: String
    public let messenger: HDLook?
    public let replyTime: String?
    public let isOpenNow: Bool?
    public let headerAvatars: [HDTeammate]?
    public let onlineAgents: [HDTeammate]?
    public let showAttribution: Bool?
    public let attributionText: String?
    public let chatFlow: HDChatFlow?
    public let messengerInputs: HDInputs?
    /// Settings › Messenger › Chat header: bot, active, lastSeen, waiting, away, closed
    public let chatHeader: [String: HDHeaderLine]?
    /// Teammates' presence, for "Active now" / "Active 15m ago" (ids and times only)
    public let teammates: [String: HDPresence]?
    var liveFlow: HDChatFlow? { chatFlow?.enabled == true ? chatFlow : nil }
}

/// One line of the chat header: its switch and the owner's text (empty = built-in wording; key = its translation)
public struct HDHeaderLine: Codable, Hashable, Sendable {
    public let show: Bool?
    public let text: String?
    public let key: String?
    public let replyTime: Bool?
    /// Line 3: minutes after which a waiting customer sees your company instead (0 = never)
    public let handBack: Int?
}

public struct HDPresence: Codable, Hashable, Sendable {
    public let online: Bool?
    public let lastSeen: String?
}

/// POST /api/messenger/ping
struct HDPingResult: Decodable {
    let allowed: Bool?
    let identity: String?
    let customerId: String?
}

/// Any JSON value (message metadata varies by message type).
public enum JSONValue: Codable, Hashable, Sendable {
    case string(String), number(Double), bool(Bool), object([String: JSONValue]), array([JSONValue]), null

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .object(let o): try c.encode(o)
        case .array(let a): try c.encode(a)
        case .null: try c.encodeNil()
        }
    }

    public subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }
    public var stringValue: String? { if case .string(let s) = self { return s }; return nil }
}

enum HDDate {
    private static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()
    static func parse(_ s: String) -> Date? { withFraction.date(from: s) ?? plain.date(from: s) }
}


/// A help article linked from a message (shared by a teammate, or an AI Agent source).
public struct HDArticleLink: Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
}
