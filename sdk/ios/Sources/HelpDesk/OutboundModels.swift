import Foundation

/// A proactive message from Settings › Proactive messages (POST /api/messenger/outbound, platform "ios").
public struct HDOutbound: Codable, Hashable, Sendable, Identifiable {
    public struct Link: Codable, Hashable, Sendable { public let label: String; public let url: String }
    public struct Sender: Codable, Hashable, Sendable { public let name: String; public let avatar: String? }

    public let id: String
    public let kind: String            // "chat", "banner" or "carousel"
    public let body: String
    public let link: Link?
    public let bannerStyle: String?    // "info" or "promo"
    public let sender: Sender?
    public let screens: [HDCarouselScreen]?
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
