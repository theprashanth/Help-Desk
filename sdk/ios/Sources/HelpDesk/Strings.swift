import Foundation

/// The Messenger's fixed text in English. With Settings › Multilingual on, the server sends a translation
/// for the device language (same keys as the web Messenger); anything missing stays English.
enum Strings {
    static let english: [String: String] = [
        "hello": "Hello there!",
        "hiUser": "Hi {name} 👋",
        "startChat": "Send us a message",
        "recentConversations": "Recent conversations",
        "allConversations": "All conversations",
        "yourTickets": "Your tickets",
        "submitTicket": "Submit a ticket",
        "ticketTitle": "Title",
        "ticketTitleHint": "A short summary",
        "ticketDetails": "Anything else we should know? (optional)",
        "submit": "Submit",
        "submitting": "Submitting…",
        "choose": "Choose…",
        "stateSubmitted": "Submitted",
        "stateInProgress": "In progress",
        "stateWaiting": "Waiting on you",
        "stateResolved": "Resolved",
        "message": "Message…",
        "sendFailed": "Couldn’t send. Please try again.",
        "searchHelp": "Search for help",
        "help": "Help",
        "home": "Home",
        "messages": "Messages",
        "tickets": "Tickets",
        "noConversations": "No conversations yet",
        "noTickets": "No tickets yet",
        "noResults": "No articles found",
        "wasHelpful": "Did this answer your question?",
        "thanksFeedback": "Thanks for the feedback!",
        "rateTitle": "How would you rate the help you received?",
        "rateThanks": "Thanks for your rating!",
        "rateComment": "Tell us more (optional)",
        "replyAsap": "We’ll reply as soon as we can",
        "replyMinutes": "We usually reply in a few minutes",
        "replyHours": "We usually reply in a few hours",
        "replyDay": "We usually reply in a day",
        "away": "We’re away right now. We’ll reply when we’re back.",
        "continue": "Continue",
        "skip": "Skip",
        "yes": "Yes",
        "no": "No",
        "howCanWeHelp": "How can we help?",
        "cantConnect": "Can’t connect right now",
        "cantConnectHint": "Check your connection. We’ll keep trying.",
        "retry": "Retry",
        "recentMessage": "Recent message",
        "joined": "{name} joined the conversation",
        "waitingTeammate": "Waiting for a teammate",
        "active": "Active",
        "headerActive": "Active now",
        "headerLastSeen": "Active {time} ago",
        "headerClosed": "This conversation has ended",
        "askQuestion": "Ask a question…",
        "justNow": "Just now",
        "knownIssue": "Known issue",
        "updated": "Updated {time}",
        "speak": "Speak your message",
        "listening": "Listening… tap the mic when you’re done",
        "micBlocked": "Allow microphone access to use the mic",
        "micFailed": "Couldn’t hear you. Please try again or type your message.",
        "gif": "GIF",
        "searchGifs": "Search GIFs",
        "noGifs": "No GIFs found",
        "next": "Next",
        "stepOf": "{n} of {total}",
        "notLikely": "Not likely",
        "veryLikely": "Very likely",
        "typeAnswer": "Type your answer…",
        "surveyThanks": "Thanks for your feedback!",
        "checklistProgress": "{done} of {total} done",
        "markDone": "Mark as done",
        "allDone": "All done! 🎉",
        "hideChecklist": "Hide",
        "done": "Done",
    ]
}

/// Translated Messenger text, filled from GET /api/messenger/i18n.
@MainActor
final class Localizer: ObservableObject {
    @Published private var strings: [String: String] = [:]

    /// The owner's own text (Settings › Messenger › Chat header), translated when the server sent a translation.
    func own(_ key: String?, _ text: String) -> String { key.flatMap { strings[$0] } ?? text }

    /// A chat header line: nil when switched off; the owner's text, else the built-in wording.
    func headerLine(_ ws: HDWorkspace?, _ state: String, builtIn: String, showByDefault: Bool = true) -> String? {
        let line = ws?.chatHeader?[state]
        guard line?.show ?? showByDefault else { return nil }
        let text = (line?.text ?? "").trimmingCharacters(in: .whitespaces)
        return text.isEmpty ? builtIn : own(line?.key, text)
    }

    func t(_ key: String, _ vars: [String: String] = [:]) -> String {
        var s = strings[key] ?? Strings.english[key] ?? key
        for (k, v) in vars { s = s.replacingOccurrences(of: "{\(k)}", with: v) }
        return s
    }

    private struct Response: Decodable { let lang: String; let strings: [String: String]? }

    func load(api: APIClient) async {
        guard let lang = Locale.preferredLanguages.first?.split(separator: "-").first.map(String.init), lang != "en" else {
            strings = [:]
            return
        }
        if let r: Response = try? await api.get("/api/messenger/i18n?lang=\(lang)") { strings = r.strings ?? [:] }
    }
}
