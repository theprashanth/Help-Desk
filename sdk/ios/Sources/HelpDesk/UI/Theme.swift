import SwiftUI

extension Color {
    /// "#0E7C66" → Color (falls back to the default violet).
    init(hex: String?) {
        var s = (hex ?? "").trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt64(s, radix: 16) else {
            self = Color(red: 0.545, green: 0.361, blue: 0.965)
            return
        }
        self = Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

/// Colours and texts from Settings › Messenger (and the brand, when there is one).
struct Theme {
    static func isLight(_ hex: String?) -> Bool {
        let s = (hex ?? "").replacingOccurrences(of: "#", with: "")
        guard s.count == 6, let v = UInt64(s, radix: 16) else { return false }
        let r = Double((v >> 16) & 0xFF), g = Double((v >> 8) & 0xFF), b = Double(v & 0xFF)
        return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.7
    }

    let accent: Color
    /// The customer's own bubbles (Settings › Messenger › Chat bubble colors): brand colour, sky blue or violet
    let bubble: Color
    /// Classic: white teammate bubbles with a thin border
    let bubbleClassic: Bool
    /// A light brand colour (yellow, pale tints): text on it or in it should be dark
    let accentIsLight: Bool
    /// Home screen background (Settings › Messenger › Home background), else the brand colour
    let home: Color
    /// Dark text on a light home background, white otherwise
    let onHome: Color
    let brandName: String
    let greeting: String
    let welcome: String

    @MainActor init(_ ws: HDWorkspace?, _ l: Localizer) {
        accent = Color(hex: ws?.messenger?.themeColor)
        accentIsLight = Theme.isLight(ws?.messenger?.themeColor)
        switch ws?.messenger?.bubbleStyle {
        case "sky-blue": bubble = Color(hex: "#0284c7")
        case "classic": bubble = Color(hex: "#7c3aed")
        default: bubble = accent
        }
        bubbleClassic = ws?.messenger?.bubbleStyle == "classic"
        let homeHex = ws?.messenger?.homeColor ?? ws?.messenger?.themeColor
        // Neutral grey until the workspace has loaded (no flash of a default colour behind the skeleton)
        home = ws == nil ? Color(white: 0.9) : Color(hex: homeHex)
        onHome = ws == nil || Theme.isLight(homeHex) ? Color(white: 0.1) : .white
        brandName = ws?.messenger?.brandName ?? ws?.name ?? "Support"
        welcome = ws?.messenger?.welcome ?? "Ask us anything, or share your feedback."
        // Chat header › 5 (outside office hours) or 4 (waiting for a teammate): the reply time if switched on, else your own text
        if ws?.isOpenNow == false {
            greeting = l.headerLine(ws, "away", builtIn: l.t("away")) ?? ""
        } else if let waiting = l.headerLine(ws, "waiting", builtIn: ws?.chatHeader == nil ? (ws?.messenger?.greeting ?? l.t("replyAsap")) : l.t("replyAsap")) {
            let replyTimeOn = ws?.chatHeader?["waiting"]?.replyTime ?? (ws?.messenger?.conversation?.showReplyTime != false)
            switch replyTimeOn ? ws?.replyTime : nil {
            case "asap": greeting = l.t("replyAsap")
            case "minutes": greeting = l.t("replyMinutes")
            case "hours": greeting = l.t("replyHours")
            case "day": greeting = l.t("replyDay")
            default: greeting = waiting
            }
        } else {
            greeting = ""
        }
    }
}

extension Theme {
    /// The solid circle behind a teammate's initial: near-black, a lighter grey in dark mode
    static let avatarFill = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.32, alpha: 1) : UIColor(red: 16 / 255, green: 18 / 255, blue: 22 / 255, alpha: 1) })
    /// Intercom's soft grey for times and previews
    static let softText = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.6, alpha: 1) : UIColor(white: 0.61, alpha: 1) })
}

/// A teammate's photo, or their initial.
struct Avatar: View {
    let name: String
    let url: URL?
    var size: CGFloat = 32
    var tint: Color = .gray
    /// Solid circle with a white letter (chat bubbles), instead of a pale tint
    var filled = false

    var body: some View {
        Group {
            if let url {
                // On a pale circle like Android, so transparent logos don't float on nothing
                AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { initial }
                    .background(Circle().fill(filled ? tint : tint.opacity(0.18)))
            } else {
                initial
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }

    private var initial: some View {
        ZStack {
            Circle().fill(filled ? tint : tint.opacity(0.18))
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: filled ? .regular : .semibold))
                .foregroundStyle(filled ? .white : tint)
        }
    }
}

enum RelativeTime {
    static func short(_ date: Date) -> String {
        let s = Date().timeIntervalSince(date)
        if s < 60 { return "now" }
        if s < 3600 { return "\(Int(s / 60))m" }
        if s < 86_400 { return "\(Int(s / 3600))h" }
        if s < 7 * 86_400 { return "\(Int(s / 86_400))d" }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}
