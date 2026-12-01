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
    let accent: Color
    let brandName: String
    let greeting: String
    let welcome: String

    init(_ ws: HDWorkspace?) {
        accent = Color(hex: ws?.messenger?.themeColor)
        brandName = ws?.messenger?.brandName ?? ws?.name ?? "Support"
        welcome = ws?.messenger?.welcome ?? "Ask us anything, or share your feedback."
        if ws?.isOpenNow == false {
            greeting = "We’re away right now. We’ll reply when we’re back."
        } else {
            switch ws?.replyTime {
            case "asap": greeting = "We’ll reply as soon as we can"
            case "minutes": greeting = "We usually reply in a few minutes"
            case "hours": greeting = "We usually reply in a few hours"
            case "day": greeting = "We usually reply in a day"
            default: greeting = ws?.messenger?.greeting ?? "We usually reply in a few minutes"
            }
        }
    }
}

/// A teammate's photo, or their initial.
struct Avatar: View {
    let name: String
    let url: URL?
    var size: CGFloat = 32
    var tint: Color = .gray

    var body: some View {
        Group {
            if let url {
                AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { initial }
            } else {
                initial
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }

    private var initial: some View {
        ZStack {
            Circle().fill(tint.opacity(0.18))
            Text(String(name.prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .semibold))
                .foregroundStyle(tint)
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
