import Foundation

// MARK: - Chat flow (Settings › Channels › Chat flow)

/// Where the chat-flow bot is in a conversation.
public struct HDBotState: Codable, Hashable, Sendable {
    public let state: String      // "menu", "confirm", "done" or "handoff"
    public let node: String?
    public let version: Int?
    public let path: [String]?    // options tapped so far
}

public struct HDFlowQuestion: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let type: String       // "name", "phone", "email" or "text"
    public let label: String
    public let placeholder: String?
    public let required: Bool
}

public final class HDFlowOption: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let kind: String       // "menu", "answer" or "agent"
    public let children: [HDFlowOption]?

    public static func == (a: HDFlowOption, b: HDFlowOption) -> Bool { a.id == b.id }
    public func hash(into h: inout Hasher) { h.combine(id) }
}

public struct HDChatFlow: Codable, Hashable, Sendable {
    public let enabled: Bool
    public let botName: String
    public let botSubtitle: String?
    public let welcome: String?            // first message, before the details questions
    public let defaultCountry: String?     // ISO code for phone numbers typed without "+", e.g. "IN"
    public let askDetails: Bool
    public let questions: [HDFlowQuestion]
    public let options: [HDFlowOption]
    public let showBack: Bool
    public let backLabel: String
    public let showRestart: Bool
    public let restartLabel: String
    public let yesLabel: String
    public let noLabel: String
    public let menuPlaceholder: String?
    public let detailsPlaceholder: String?

    private func find(_ list: [HDFlowOption], _ id: String?) -> HDFlowOption? {
        guard let id else { return nil }
        for o in list {
            if o.id == id { return o }
            if let hit = find(o.children ?? [], id) { return hit }
        }
        return nil
    }

    /// The buttons under the bot's latest message (same rules as the web Messenger).
    func buttons(for bot: HDBotState) -> [FlowButton] {
        var out: [FlowButton] = []
        switch bot.state {
        case "menu":
            let node = find(options, bot.node)
            let list = (node?.kind == "menu" && !(node?.children ?? []).isEmpty) ? node!.children! : options
            out += list.map { FlowButton(action: "choose", optionId: $0.id, label: $0.label, isNav: false) }
            if bot.node != nil && showBack { out.append(FlowButton(action: "back", optionId: nil, label: backLabel, isNav: true)) }
        case "confirm":
            out += [FlowButton(action: "yes", optionId: nil, label: yesLabel, isNav: false),
                    FlowButton(action: "no", optionId: nil, label: noLabel, isNav: false)]
            if showBack { out.append(FlowButton(action: "back", optionId: nil, label: backLabel, isNav: true)) }
        case "done":
            if showBack { out.append(FlowButton(action: "back", optionId: nil, label: backLabel, isNav: true)) }
        default: break
        }
        if bot.state != "handoff" && showRestart { out.append(FlowButton(action: "restart", optionId: nil, label: restartLabel, isNav: true)) }
        return out
    }
}

struct FlowButton: Hashable, Identifiable {
    let action: String
    let optionId: String?
    let label: String
    let isNav: Bool
    var id: String { "\(action)-\(optionId ?? label)" }
}

// MARK: - CSAT

public struct HDRating: Codable, Hashable, Sendable {
    public let score: Int
    public let comment: String?
}

// MARK: - Tickets (Settings › Ticket types)

public struct HDTicketField: Codable, Hashable, Sendable, Identifiable {
    public let key: String
    public let label: String
    public let type: String       // text, longtext, number, list, boolean, date
    public let options: [String]?
    public let required: Bool?
    public var id: String { key }
}

public struct HDTicketType: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let emoji: String?
    public let description: String?
    public let fields: [HDTicketField]
}

// MARK: - Help center

public struct HDCollection: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let emoji: String?
    public let count: Int?
}

public struct HDArticleSummary: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let snippet: String?
}

public struct HDHelpHome: Codable, Hashable, Sendable {
    public let collections: [HDCollection]
    public let popular: [HDArticleSummary]
    public let total: Int
}

public struct HDCollectionDetail: Codable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let description: String?
    public let emoji: String?
    public let articles: [HDArticleSummary]
}

public struct HDArticle: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let body: String
    public let updatedAt: String?
    public let authorName: String?
}
