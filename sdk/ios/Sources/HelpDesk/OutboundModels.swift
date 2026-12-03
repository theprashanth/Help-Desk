import Foundation

/// A proactive message from Settings › Proactive messages (POST /api/messenger/outbound, platform "ios").
public struct HDOutbound: Codable, Hashable, Sendable, Identifiable {
    public struct Link: Codable, Hashable, Sendable { public let label: String; public let url: String }
    public struct Sender: Codable, Hashable, Sendable { public let name: String; public let avatar: String? }

    public let id: String
    public let kind: String            // "chat", "banner", "carousel", "survey" or "checklist"
    public let body: String            // survey: optional intro
    public let link: Link?
    public let bannerStyle: String?    // "info" or "promo"
    public let sender: Sender?
    public let screens: [HDCarouselScreen]?
    public let title: String?          // survey: optional heading; checklist: its title
    public let questions: [HDSurveyQuestion]?
    public let thanks: String?         // survey: shown after the last answer
    public var tasks: [HDChecklistTask]? // checklist: the tasks, with this person's progress
}

/// One task of a checklist (on the Messenger home until every task is done).
public struct HDChecklistTask: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let body: String?
    public let action: HDOutbound.Link?
    public let doneWhen: String        // "click" (button or "Mark as done") or "event" (HelpDesk.logEvent)
    public let event: String?
    public var done: Bool?
}

/// One question of a survey, shown one at a time.
public struct HDSurveyQuestion: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let type: String            // "rating" (1–5 stars), "nps" (0–10), "emoji" (1–5), "choice" or "text"
    public let prompt: String
    public let options: [String]?
    public let multiple: Bool?
    public let required: Bool?
}

/// An answer: a score, some text, or the options picked.
enum HDSurveyValue: Encodable, Hashable {
    case number(Int), text(String), list([String])
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .number(let n): try c.encode(n)
        case .text(let t): try c.encode(t)
        case .list(let l): try c.encode(l)
        }
    }
}

/// One full-screen card of a carousel.
public struct HDCarouselScreen: Codable, Hashable, Sendable {
    public struct Button: Codable, Hashable, Sendable { public let label: String; public let url: String? }
    public let title: String
    public let body: String
    public let imageUrl: String?
    public let button: Button?
}

/// GET /api/messenger/known-issues: "We're aware of…" notices on the home screen.
public struct HDKnownIssue: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let notice: String
    public let updatedAt: String
    var date: Date { HDDate.parse(updatedAt) ?? Date() }
}

/// GET /api/messenger/gifs
struct HDGif: Decodable, Hashable, Identifiable {
    let id: String
    let title: String
    let preview: String
    let url: String
    let width: Double?
    let height: Double?
    /// Width ÷ height, so a tile can be the GIF's own shape before it loads.
    var ratio: CGFloat { guard let w = width, let h = height, w > 0, h > 0 else { return 1 } ; return CGFloat(w / h) }
}
struct HDGifResult: Decodable { let enabled: Bool?; let gifs: [HDGif]? }

extension HDAttachment {
    /// A GIF (GIPHY or a .gif file): shown playing, not as a still picture.
    var isGif: Bool {
        guard isImage else { return false }
        let u = url.lowercased()
        return u.contains("giphy.com") || u.split(separator: "?").first?.hasSuffix(".gif") == true
    }
}
