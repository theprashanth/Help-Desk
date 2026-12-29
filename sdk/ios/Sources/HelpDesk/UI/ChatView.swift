import SwiftUI
import PhotosUI

/// One conversation (or a new one: `conversationId == nil` until the first message is sent).
struct ChatView: View {
    @ObservedObject var store: MessengerStore
    @State var conversationId: String?
    let close: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var pending: [HDAttachment] = []
    @State private var sending = false
    @State private var uploading = false
    @State private var error: String?
    @State private var photo: PhotosPickerItem?
    @State private var showGifs = false
    /// Chat flow details asked in the chat: the answers so far (nil = skipped), in order.
    @State private var intake: [(question: HDFlowQuestion, answer: String?)] = []
    @State private var intakeQuestionsLeft: [HDFlowQuestion] = []
    @State private var intakeError: String?
    @State private var cardText = ""
    /// Country for the phone question (the chat flow's default until the visitor picks another).
    @State private var intakeCountry: String?
    private var phoneCountry: Countries.Country {
        Countries.find(intakeCountry ?? store.workspace?.liveFlow?.defaultCountry) ?? Countries.find("IN")!
    }
    @FocusState private var cardFocused: Bool
    private var inIntake: Bool { conversationId == nil && !intakeQuestionsLeft.isEmpty }
    /// Until then, pictures that finish loading keep the chat scrolled to the bottom.
    @State private var pinUntil = Date.distantPast
    /// Hidden until the chat has scrolled to its last message, so opening it doesn't flash the top first
    @State private var settled = false
    /// The chat's messages took over a second to arrive: show the loading animation
    @State private var slow = false
    private var loadingMessages: Bool { conversationId.map { store.messages[$0] == nil } ?? false }
    @StateObject private var dictation = Dictation()
    /// The message box's text when the mic started: heard words go after it.
    @State private var dictationBase = ""
    @FocusState private var focused: Bool

    private var theme: Theme { Theme(store.workspace, store.localizer) }
    private var l: Localizer { store.localizer }
    @State private var flowBusy = false
    /// The chat flow's buttons under the bot's latest message (nil = no bot, or it handed over).
    private var flowButtons: [FlowButton] {
        guard let bot = conversation?.bot, let flow = store.workspace?.liveFlow else { return [] }
        return flow.buttons(for: bot)
    }
    private var conversation: HDConversation? { store.conversations.first { $0.id == conversationId } }
    private var messages: [HDMessage] { conversationId.flatMap { store.messages[$0] } ?? [] }

    /// The teammate helping (the last one who replied), and whether they're online now.
    private var helper: HDSender? { messages.last(where: \.isTeammateReply)?.sender }
    /// When the helper went offline (nil while online, or unknown)
    private var helperLastSeen: Date? {
        guard let h = helper, let iso = store.workspace?.teammates?[h.id]?.lastSeen else { return nil }
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
    /// Online now, or left less than 5 minutes ago ("Active now", like Intercom)
    private var helperActive: Bool {
        guard let h = helper else { return false }
        if let p = store.workspace?.teammates?[h.id] {
            if p.online == true { return true }
            return helperLastSeen.map { Date().timeIntervalSince($0) < 300 } ?? false
        }
        return store.workspace?.onlineAgents?.contains { $0.id == h.id } ?? false
    }
    /// The teammate left long ago (Chat header › 3, "hand back"): show your company and line 4/5 instead of "Active 2h ago"
    private var handedBack: Bool {
        guard helper != nil, !helperActive else { return false }
        let minutes = store.workspace?.chatHeader?["lastSeen"]?.handBack ?? 30
        guard minutes > 0 else { return false }
        return helperLastSeen.map { Date().timeIntervalSince($0) >= Double(minutes * 60) } ?? true
    }

    /// 15m, 2h, 3d
    private func agoShort(_ since: Date) -> String {
        let min = max(1, Int(Date().timeIntervalSince(since) / 60))
        if min < 60 { return "\(min)m" }
        let h = min / 60
        return h < 24 ? "\(h)h" : "\(h / 24)d"
    }
    /// Each teammate's first reply gets "Rishi joined the conversation" above it.
    private var joinedAt: Set<String> {
        var seen = Set<String>()
        return Set(messages.filter { $0.isTeammateReply && seen.insert($0.sender.id).inserted }.map(\.id))
    }
    private var waiting: Bool {
        conversationId != nil && helper == nil && conversation?.botActive != true && conversation?.isOpen != false && messages.contains(where: \.isFromCustomer)
    }

    // Top bar: back · who you're talking to · close
    private var topBar: some View {
        HStack(spacing: 12) {
            RoundButton(systemImage: "chevron.left", label: "Back") { dismiss() }
            // Settings › Messenger › Chat header: the bot, the teammate who replied last, or your logo and company name
            let closed = conversation?.status == "resolved" || conversation?.status == "closed"
            let botChat = conversation.map(\.botActive) ?? (store.workspace?.liveFlow != nil)
            // Closed: your company, not the teammate
            let person = botChat || closed || handedBack ? nil : helper
            ZStack(alignment: .bottomTrailing) {
                if let person {
                    Avatar(name: person.name, url: store.api.absolute(person.avatar), size: 36, tint: Theme.avatarFill, filled: true)
                } else if let logo = store.api.absolute(store.workspace?.messenger?.logoUrl) {
                    Avatar(name: theme.brandName, url: logo, size: 36, tint: theme.accent)
                } else {
                    Avatar(name: theme.brandName, url: nil, size: 36, tint: Theme.avatarFill, filled: true)
                }
                if helperActive && person != nil && !closed {
                    Circle().fill(Color.green).frame(width: 10, height: 10).overlay(Circle().stroke(Color(uiColor: .systemBackground), lineWidth: 2))
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(person?.name ?? theme.brandName).font(.headline).lineLimit(1)
                // 1 bot · 6 closed · 2 teammate online · 3 teammate offline ("Active 15m ago") · 4/5 waiting / away
                TimelineView(.periodic(from: .now, by: 60)) { _ in
                    let ws = store.workspace
                    let sub: String? = botChat ? l.headerLine(ws, "bot", builtIn: ws?.liveFlow?.botSubtitle ?? "")
                        : closed ? l.headerLine(ws, "closed", builtIn: l.t("headerClosed"), showByDefault: false)
                        : helper != nil && !handedBack ? (helperActive ? l.headerLine(ws, "active", builtIn: l.t("headerActive"))
                            : helperLastSeen.flatMap { since in l.headerLine(ws, "lastSeen", builtIn: l.t("headerLastSeen")).map { $0.replacingOccurrences(of: "{time}", with: agoShort(since)) } })
                        : theme.greeting
                    if let sub, !sub.isEmpty { Text(sub).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
                }
            }
            Spacer()
            RoundButton(systemImage: "xmark", label: "Close", action: close)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 12) {
                        Text(theme.welcome.isEmpty ? theme.greeting : theme.welcome)
                            .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity).padding(.bottom, 8)
                        // A tapped proactive message: it opens the conversation; the reply starts it
                        if conversationId == nil, let outbound = store.pendingOutbound {
                            OutboundBubble(outbound: outbound, api: store.api, brand: theme.brandName)
                        }
                        // Chat flow details, asked here before the conversation exists (the server then writes the same transcript)
                        if conversationId == nil, !intake.isEmpty || !intakeQuestionsLeft.isEmpty, let flow = store.workspace?.liveFlow {
                            if let w = flow.welcome, !w.isEmpty { BotLine(name: flow.botName, text: fillDetails(w, intake.count + intakeQuestionsLeft.count), api: store.api) }
                            ForEach(Array(intake.enumerated()), id: \.offset) { _, step in
                                BotLine(name: flow.botName, text: step.question.label, api: store.api)
                                HStack { Spacer(minLength: 48); MineLine(text: step.answer ?? l.t("skip"), accent: theme.bubble) }
                            }
                            // The question being asked: a card with its own box, so it's clear an answer is needed
                            if let q = intakeQuestionsLeft.first {
                                IntakeCard(question: q, text: $cardText, focused: $cardFocused, error: intakeError,
                                           country: phoneCountry, onCountry: { intakeCountry = $0 },
                                           accent: theme.accent, busy: sending, l: l,
                                           onContinue: { answerIntake(cardText) }, onSkip: { answerIntake(nil) })
                                    .id("intake")
                            }
                        }
                        ForEach(messages) { m in
                            VStack(spacing: 12) {
                                if joinedAt.contains(m.id) { JoinedLine(sender: m.sender, api: store.api, accent: theme.accent, l: l) }
                                if m.metadataType == "csat_request", let conv = conversation {
                                    RatingCard(store: store, conversation: conv, accent: theme.accent)
                                } else {
                                    MessageRow(message: m, accent: theme.bubble, api: store.api, l: l, classic: theme.bubbleClassic)
                                    // Help articles shared in this message: open in the app's help center
                                    if !m.linkedArticles.isEmpty { ArticleLinks(articles: m.linkedArticles, accent: theme.accent) }
                                }
                            }
                            .id(m.id)
                        }
                        if !flowButtons.isEmpty, let id = conversationId {
                            FlowButtonsView(buttons: flowButtons, accent: theme.accent, accentIsLight: theme.accentIsLight, busy: flowBusy) { b in
                                Task {
                                    flowBusy = true
                                    do { try await store.flowAction(b, in: id) } catch { self.error = error.localizedDescription }
                                    flowBusy = false
                                }
                            }
                            .id("flow")
                        }
                        if let id = conversationId, let who = store.typing[id] {
                            TypingRow(name: who).id("typing")
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                }
                .scrollDismissesKeyboard(.interactively)
                .opacity(settled || conversationId == nil ? 1 : 0)
                .overlay {
                    if store.offline && loadingMessages { OfflineNotice(store: store).padding(16).frame(maxHeight: .infinity, alignment: .top) }
                    else if slow && loadingMessages { LoadingDots(color: theme.accentIsLight ? .secondary : theme.accent) }
                }
                .onChange(of: messages.count) { _ in
                    pinUntil = Date().addingTimeInterval(4)
                    // Messages arriving after the loading animation: jump to the end, don't scroll through them
                    if slow { slow = false; settled = false; settle(proxy) } else if settled { scrollToBottom(proxy) } else { settle(proxy) }
                }
                // Pictures and GIFs grow as they load: keep the end in view just after opening or a new message
                .onReceive(NotificationCenter.default.publisher(for: .helpDeskImageLoaded)) { _ in
                    if Date() < pinUntil { scrollToBottom(proxy, animated: false) }
                }
                .onChange(of: conversationId.flatMap { store.typing[$0] }) { _ in scrollToBottom(proxy) }
                .onChange(of: flowButtons.count) { _ in scrollToBottom(proxy) }
                .onAppear {
                    pinUntil = Date().addingTimeInterval(4)
                    if !messages.isEmpty { settle(proxy) }
                    // Never stay hidden (e.g. a chat whose messages don't load)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { settled = true; slow = loadingMessages }
                }
            }
            if waiting {
                HStack(spacing: 8) {
                    Avatar(name: theme.brandName, url: store.api.absolute(store.workspace?.messenger?.logoUrl), size: 22, tint: theme.accent)
                    Text(l.t("waitingTeammate")).font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(.vertical, 8)
            }
            composer
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: conversationId) {
            guard let id = conversationId else {
                // Chat flow on and nothing to ask: the bot starts the conversation with its menu
                // (not when answering a proactive message: that conversation is with its teammate)
                // Opened by presentMessageComposer: their text is in the box, so no bot menu first
                if let text = store.composerDraft {
                    store.composerDraft = nil
                    draft = text
                    focused = true
                } else if store.workspace?.liveFlow != nil && store.pendingOutbound == nil {
                    let qs = intakeQuestions(store)
                    if !qs.isEmpty && intake.isEmpty { intakeQuestionsLeft = qs; cardFocused = true; return }
                    do { conversationId = try await store.startChatFlow(answers: [:]).id } catch { self.error = error.localizedDescription }
                } else {
                    focused = true
                }
                return
            }
            await store.loadMessages(id)
            store.markSeen(id)
        }
        .onChange(of: messages.count) { _ in if let id = conversationId { store.markSeen(id) } }
        // Back online: load what was missed in this chat
        .onChange(of: store.offline) { off in if !off, let id = conversationId { Task { await store.loadMessages(id) } } }
        .onChange(of: photo) { item in if let item { Task { await attach(item) } } }
        .onDisappear {
            dictation.cancel()
            // Left without replying: the proactive message isn't carried into the next new conversation
            if conversationId == nil { store.pendingOutbound = nil }
        }
        .sheet(isPresented: $showGifs) {
            GifPicker(store: store) { gif in
                Task { await send(attachments: [HDAttachment(name: gif.title.isEmpty || gif.title == "GIF" ? "GIF" : "\(gif.title.prefix(60)).gif", url: gif.url, type: "image", size: nil)]) }
            }
        }
    }

    /// The composer's tools (paperclip, GIF, mic): one neutral grey, like Android, whatever the brand colour.
    static let toolGray = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0xCA / 255, green: 0xC4 / 255, blue: 0xD0 / 255, alpha: 1)    // Android's onSurfaceVariant, dark
        : UIColor(red: 0x49 / 255, green: 0x45 / 255, blue: 0x4F / 255, alpha: 1) }) // and light


    private var showMic: Bool { store.workspace?.messengerInputs?.mic != false && Dictation.available && !inIntake }
    private var showGifButton: Bool { store.workspace?.messengerInputs?.gifs == true && !inIntake }

    /// An answer to the current details question (nil = skipped). After the last one the conversation starts.
    private func answerIntake(_ raw: String?) {
        guard let q = intakeQuestionsLeft.first else { return }
        var value = raw?.trimmingCharacters(in: .whitespacesAndNewlines)
        if value?.isEmpty == true { value = nil }
        if value == nil && q.required { intakeError = "Please fill this in"; return }
        if let v = value, q.type == "phone" {
            var digits = v.replacingOccurrences(of: "[\\s()-]", with: "", options: .regularExpression)
            // Typed without "+": it's a local number in the chat flow's default country
            // Typed without "+": a local number in the country chosen in the card
            if !digits.hasPrefix("+") {
                digits = "+" + phoneCountry.dial + (digits.hasPrefix("0") ? String(digits.dropFirst()) : digits)
            }
            guard digits.range(of: "^\\+[1-9][0-9]{7,14}$", options: .regularExpression) != nil else {
                intakeError = "Enter a valid mobile number"; return
            }
            value = digits
        }
        if let v = value, q.type == "email", v.range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$", options: .regularExpression) == nil {
            intakeError = "Enter a valid email address"; return
        }
        intakeError = nil; cardText = ""
        intake.append((q, value))
        intakeQuestionsLeft.removeFirst()
        guard intakeQuestionsLeft.isEmpty else { return }
        let answers = Dictionary(uniqueKeysWithValues: intake.compactMap { s in s.answer.map { (s.question.id, $0) } })
        Task {
            sending = true
            do { conversationId = try await store.startChatFlow(answers: answers).id }
            catch {
                // The server refused an answer: ask from the first question again
                intakeError = error.localizedDescription
                intakeQuestionsLeft = intake.map(\.question); intake = []
            }
            sending = false
        }
    }

    private func toggleMic() {
        if !dictation.listening {
            dictationBase = draft.isEmpty || draft.hasSuffix(" ") ? draft : draft + " "
            dictation.onText = { heard in draft = dictationBase + heard }
        }
        dictation.toggle()
    }

    private var composer: some View {
        VStack(spacing: 6) {
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading)
            }
            if dictation.listening || dictation.errorKey != nil {
                Text(dictation.listening ? l.t("listening") : l.t(dictation.errorKey ?? "micFailed"))
                    .font(.footnote).foregroundStyle(dictation.errorKey != nil ? .red : .secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !pending.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(pending, id: \.url) { a in
                            HStack(spacing: 4) {
                                Image(systemName: a.isImage ? "photo" : "doc").font(.caption)
                                Text(a.name).font(.caption).lineLimit(1)
                                Button { pending.removeAll { $0.url == a.url } } label: { Image(systemName: "xmark.circle.fill") }
                                    .accessibilityLabel("Remove \(a.name)")
                            }
                            .padding(.horizontal, 8).padding(.vertical, 5)
                            .background(Color(uiColor: .secondarySystemBackground), in: Capsule())
                        }
                    }
                }
            }
            // A rounded box: the text on top, the tools below
            VStack(alignment: .leading, spacing: 4) {
                // Locked while a details question is open: it's answered in its card above
                TextField(inIntake ? (store.workspace?.liveFlow?.detailsPlaceholder ?? "") : botWaiting ? (store.workspace?.liveFlow?.menuPlaceholder ?? "") : l.t("askQuestion"), text: $draft, axis: .vertical)
                    .disabled(botWaiting || inIntake)
                    .lineLimit(1...5)
                    .focused($focused)
                    .padding(.horizontal, 14).padding(.top, 12)
                    .onChange(of: draft) { _ in
                        if let id = conversationId, !draft.isEmpty { store.userIsTyping(in: id) }
                    }
                HStack {
                    if store.workspace?.messengerInputs?.files != false && !inIntake {
                        PhotosPicker(selection: $photo, matching: .images) {
                            Image(systemName: uploading ? "hourglass" : "paperclip").font(.system(size: 20)).foregroundStyle(Self.toolGray)
                                .frame(width: 36, height: 36)
                        }
                        .buttonStyle(.plain)
                        .disabled(uploading || botWaiting)
                        .accessibilityLabel("Attach a photo")
                    }
                    if showGifButton {
                        Button { showGifs = true } label: {
                            Text(l.t("gif")).font(.system(size: 11, weight: .heavy)).foregroundStyle(Self.toolGray)
                                .padding(.horizontal, 4).padding(.vertical, 2)
                                .overlay(RoundedRectangle(cornerRadius: 4).stroke(Self.toolGray, lineWidth: 1.5))
                                .frame(width: 36, height: 36)
                        }
                        .buttonStyle(.plain)
                        .disabled(botWaiting || sending)
                        .accessibilityLabel(l.t("searchGifs"))
                    }
                    if showMic {
                        Button(action: toggleMic) {
                            Image(systemName: "mic.fill").font(.system(size: 19))
                                .foregroundStyle(dictation.listening ? Color.red : Self.toolGray)
                                .frame(width: 36, height: 36)
                                .background(dictation.listening ? Color.red.opacity(0.12) : .clear, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .disabled(botWaiting)
                        .accessibilityLabel(l.t("speak"))
                        .accessibilityAddTraits(dictation.listening ? .isSelected : [])
                    }
                    Spacer()
                    Button(action: { Task { await send() } }) {
                        Image(systemName: "arrow.up").font(.system(size: 16, weight: .bold)).foregroundStyle(canSend ? .white : Color(uiColor: .tertiaryLabel))
                            .frame(width: 36, height: 36)
                            .background(canSend ? theme.accent : Color(uiColor: .secondarySystemBackground), in: Circle())
                    }
                    .disabled(!canSend)
                    .accessibilityLabel("Send")
                }
                .padding(.horizontal, 8).padding(.bottom, 8)
            }
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color(uiColor: .separator).opacity(0.7), lineWidth: 1))
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    /// The bot is showing its buttons: customers pick one instead of typing.
    private var botWaiting: Bool { conversation?.botActive == true }

    private var canSend: Bool {
        !botWaiting && !sending && !uploading && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty)
    }

    /// Send the message box, or just `attachments` (a picked GIF) leaving the typed text where it is.
    private func send(attachments only: [HDAttachment]? = nil) async {
        if inIntake && only == nil { return }
        let text = only == nil ? draft.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        let files = only ?? pending
        guard !text.isEmpty || !files.isEmpty else { return }
        sending = true; error = nil
        if only == nil {
            dictation.cancel() // sent: stop listening, and late words don't start the next message
            draft = ""; pending = []
        }
        do {
            if let id = conversationId {
                try await store.send(text: text, attachments: files, in: id)
            } else {
                let conv = try await store.startConversation(text: text, attachments: files)
                conversationId = conv.id
            }
        } catch {
            self.error = error.localizedDescription
            if only == nil { draft = text; pending = files }
        }
        sending = false
    }

    private func attach(_ item: PhotosPickerItem) async {
        uploading = true; error = nil
        defer { uploading = false; photo = nil }
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else { return }
            // Send a JPEG (HEIC from the camera roll isn't viewable everywhere)
            let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.85) ?? data
            let name = "photo-\(Int(Date().timeIntervalSince1970)).jpg"
            pending.append(try await store.upload(data: jpeg, filename: name, mimeType: "image/jpeg"))
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Scroll after SwiftUI has laid out the new rows (scrolling right away can stop short of a new card).
    private func scrollToBottom(_ proxy: ScrollViewProxy, animated: Bool = true) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { scrollNow(proxy, animated: animated) }
    }

    /// First jump to the end, without animation, then show the chat.
    private func settle(_ proxy: ScrollViewProxy) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
            scrollNow(proxy, animated: false)
            DispatchQueue.main.async { settled = true }
        }
    }

    private func scrollNow(_ proxy: ScrollViewProxy, animated: Bool) {
        let target: String? = (conversationId.flatMap { store.typing[$0] } != nil) ? "typing" : !flowButtons.isEmpty ? "flow" : messages.last?.id
        guard let target else { return }
        if animated { withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(target, anchor: .bottom) } }
        else { proxy.scrollTo(target, anchor: .bottom) }
    }
}

// MARK: - Rows

/// Help article cards under a message; tapping one opens the article inside the Messenger.
struct ArticleLinks: View {
    let articles: [HDArticleLink]
    let accent: Color

    var body: some View {
        VStack(spacing: 6) {
            ForEach(articles) { a in
                NavigationLink(value: Route.article(a.id)) {
                    HStack(spacing: 10) {
                        Image(systemName: "book.closed.fill").font(.system(size: 14))
                            .foregroundStyle(accent).frame(width: 32, height: 32)
                            .background(accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                        Text(a.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(.primary).lineLimit(2)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(10)
                    .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.primary.opacity(0.1), lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
        }
        .frame(maxWidth: 300, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 36) // under the bubble, not the avatar
    }
}

struct MessageRow: View {
    let message: HDMessage
    let accent: Color
    let api: APIClient
    let l: Localizer
    /// Classic bubble colours: white teammate bubbles with a thin border
    var classic = false

    var body: some View {
        if message.isSystemLine {
            Text(message.metadataType == "csat_request" ? "How would you rate the help you received?" : message.content)
                .font(.footnote).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity).padding(.vertical, 4)
        } else if message.isFromCustomer {
            HStack { Spacer(minLength: 48); bubble(mine: true) }
        } else {
            HStack { bubble(mine: false); Spacer(minLength: 32) }
        }
    }

    /// Dark text on light brand colours (e.g. yellow), white on dark ones.
    private var onAccent: Color { UIColor(accent).isLight ? .black : .white }

    private func bubble(mine: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !mine {
                HStack(spacing: 8) {
                    Avatar(name: message.sender.name, url: api.absolute(message.sender.avatar), size: 24, tint: Theme.avatarFill, filled: true)
                    Text("\(message.sender.name) • \(timeLabel(message.date, l))").font(.system(size: 15, weight: .medium))
                }
            }
            ForEach(message.attachments ?? [], id: \.url) { a in
                if a.isImage, let url = api.absolute(a.url) {
                    // GIFs play (AsyncImage would show only their first frame)
                    RemoteImage(url: url)
                        .frame(maxWidth: 240, maxHeight: 280)
                        .clipShape(RoundedRectangle(cornerRadius: pictureOnly ? 18 : 12))
                } else if let url = api.absolute(a.url) {
                    Link(destination: url) { Label(a.name, systemImage: "doc").font(.subheadline).lineLimit(1) }
                        .foregroundStyle(mine ? onAccent : accent)
                }
            }
            if !message.content.isEmpty {
                Text(Self.rich(message.content))
                    .font(.system(size: 17))
                    .lineSpacing(3)
                    .foregroundStyle(mine ? onAccent : .primary)
                    .tint(mine ? onAccent : accent)
                    .textSelection(.enabled)
            }
        }
        // Only pictures or GIFs: shown on their own, without the coloured bubble around them
        .padding(.horizontal, pictureOnly ? 0 : 18).padding(.vertical, pictureOnly ? 0 : 14)
        .background(pictureOnly ? Color.clear : mine ? accent : classic ? Color(uiColor: .systemBackground) : Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.17, alpha: 1) : UIColor(white: 0.955, alpha: 1) }),
                    in: RoundedRectangle(cornerRadius: 22))
        .overlay { if classic && !mine && !pictureOnly { RoundedRectangle(cornerRadius: 22).stroke(Color(uiColor: .separator)) } }
    }

    /// No text, only pictures or GIFs.
    private var pictureOnly: Bool {
        let files = message.attachments ?? []
        return message.content.isEmpty && !files.isEmpty && files.allSatisfy(\.isImage)
    }

    /// Replies may use **bold**, _italic_ and links.
    static func rich(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}

/// The details question being asked, as a card in the chat: the question, a box to answer in, Continue (and
/// Skip when optional). Like the website Messenger's question card.
struct IntakeCard: View {
    let question: HDFlowQuestion
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    let error: String?
    let country: Countries.Country
    let onCountry: (String) -> Void
    let accent: Color
    let busy: Bool
    let l: Localizer
    let onContinue: () -> Void
    let onSkip: () -> Void
    @State private var picking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(question.label + (question.required ? " *" : "")).font(.system(size: 17, weight: .semibold))
            HStack(spacing: 0) {
                if question.type == "phone" {
                    // Country code: the chat flow's default, any country in the world on tap
                    Button { picking = true } label: {
                        HStack(spacing: 4) {
                            Text(Countries.flag(country.code))
                            Text("+\(country.dial)").foregroundStyle(.primary)
                            Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                        }
                        .font(.system(size: 17))
                        .padding(.leading, 14).padding(.trailing, 10)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Country code +\(country.dial), \(country.name)")
                    Divider().frame(height: 24)
                }
                TextField(question.placeholder ?? "", text: $text)
                    .font(.system(size: 17))
                    .keyboardType(question.type == "phone" ? .phonePad : question.type == "email" ? .emailAddress : .default)
                    .textContentType(question.type == "phone" ? .telephoneNumber : question.type == "email" ? .emailAddress : question.type == "name" ? .name : nil)
                    .textInputAutocapitalization(question.type == "email" ? .never : .words)
                    .autocorrectionDisabled(question.type != "text")
                    .submitLabel(.continue)
                    .focused(focused)
                    .onSubmit(onContinue)
                    .padding(.horizontal, 14).padding(.vertical, 12)
            }
            .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(error != nil ? Color.red : text.isEmpty ? Color(uiColor: .separator) : accent, lineWidth: 1.5))
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            HStack(spacing: 12) {
                Button(action: onContinue) {
                    Text(busy ? l.t("submitting") : l.t("continue")).font(.headline)
                        .foregroundStyle(UIColor(accent).isLight ? Color.black : .white)
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                        .background(accent, in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .disabled(busy)
                if !question.required {
                    Button(l.t("skip"), action: onSkip).font(.headline).foregroundStyle(.secondary).disabled(busy)
                }
            }
        }
        .padding(16)
        .background(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.17, alpha: 1) : UIColor(white: 0.955, alpha: 1) }),
                    in: RoundedRectangle(cornerRadius: 20))
        .sheet(isPresented: $picking) {
            CountryPicker(selected: country.code) { onCountry($0); picking = false }
        }
    }
}

/// Every country with its calling code, searchable by name, code or number.
struct CountryPicker: View {
    let selected: String
    let onPick: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "+", with: "")
        let list = q.isEmpty ? Countries.all : Countries.all.filter {
            $0.name.lowercased().contains(q) || $0.code.lowercased() == q || $0.dial.hasPrefix(q)
        }
        NavigationStack {
            List(list) { c in
                Button { onPick(c.code) } label: {
                    HStack(spacing: 12) {
                        Text(Countries.flag(c.code)).font(.title3)
                        Text(c.name).foregroundStyle(.primary)
                        Spacer()
                        Text("+\(c.dial)").foregroundStyle(.secondary)
                        if c.code == selected { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
            }
            .listStyle(.plain)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search country or code")
            .navigationTitle("Country code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") } }
        }
    }
}

/// {details} in the chat flow welcome: how many questions this person is asked (details the app passed are skipped).
func fillDetails(_ text: String, _ count: Int) -> String {
    let phrase = count == 1 ? "1 quick detail" : count > 1 ? "\(count) quick details" : "a few quick details"
    return text.replacingOccurrences(of: "{details}", with: phrase)
}

/// A chat flow line from the bot, drawn like its messages (details questions asked in the chat).
struct BotLine: View {
    let name: String
    let text: String
    let api: APIClient
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Avatar(name: name, url: nil, size: 24, tint: Theme.avatarFill, filled: true)
                    Text(name).font(.system(size: 15, weight: .medium))
                }
                Text(MessageRow.rich(text)).font(.system(size: 17)).lineSpacing(3)
            }
            .padding(.horizontal, 18).padding(.vertical, 14)
            .background(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.17, alpha: 1) : UIColor(white: 0.955, alpha: 1) }),
                        in: RoundedRectangle(cornerRadius: 22))
            Spacer(minLength: 32)
        }
    }
}

/// The visitor's answer to a details question, drawn like their messages.
struct MineLine: View {
    let text: String
    let accent: Color
    var body: some View {
        Text(text).font(.system(size: 17))
            .foregroundStyle(UIColor(accent).isLight ? Color.black : .white)
            .padding(.horizontal, 18).padding(.vertical, 14)
            .background(accent, in: RoundedRectangle(cornerRadius: 22))
    }
}

/// The proactive message a new conversation answers, drawn like a teammate's reply.
struct OutboundBubble: View {
    let outbound: HDOutbound
    let api: APIClient
    let brand: String

    var body: some View {
        let name = outbound.sender?.name ?? brand
        HStack {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Avatar(name: name, url: api.absolute(outbound.sender?.avatar), size: 24, tint: Theme.avatarFill, filled: true)
                    Text(name).font(.system(size: 15, weight: .medium))
                }
                Text(MessageRow.rich(outbound.body)).font(.system(size: 17)).lineSpacing(3)
            }
            .padding(.horizontal, 18).padding(.vertical, 14)
            .background(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.17, alpha: 1) : UIColor(white: 0.955, alpha: 1) }),
                        in: RoundedRectangle(cornerRadius: 22))
            Spacer(minLength: 32)
        }
    }
}

/// "(R) Rishi joined the conversation"
struct JoinedLine: View {
    let sender: HDSender
    let api: APIClient
    let accent: Color
    let l: Localizer

    var body: some View {
        let text = l.t("joined", ["name": sender.name])
        var attributed = AttributedString(text)
        if let r = attributed.range(of: sender.name) { attributed[r].font = .subheadline.weight(.semibold); attributed[r].foregroundColor = .primary }
        return HStack(spacing: 8) {
            Avatar(name: sender.name, url: api.absolute(sender.avatar), size: 24, tint: Theme.avatarFill, filled: true)
            Text(attributed).font(.subheadline).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
    }
}

extension UIColor {
    /// Light enough for dark text: relative luminance above 0.6, the same rule as the Android SDK
    /// (so amber or orange bubbles get white text on both).
    var isLight: Bool {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: &a)
        func linear(_ c: CGFloat) -> CGFloat { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return (0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)) > 0.6
    }
}

struct TypingRow: View {
    let name: String
    @State private var phase = 0.0

    var body: some View {
        HStack(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(0..<3) { i in
                    Circle().fill(Color.secondary).frame(width: 6, height: 6)
                        .opacity(0.3 + 0.7 * max(0, sin(phase + Double(i) * 0.9)))
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Color(uiColor: .secondarySystemBackground), in: Capsule())
            Text("\(name) is typing…").font(.caption).foregroundStyle(.secondary)
            Spacer()
        }
        .onAppear { withAnimation(.linear(duration: 1.2).repeatForever(autoreverses: false)) { phase = .pi * 2 } }
        .accessibilityLabel("\(name) is typing")
    }
}

// MARK: - Chat flow buttons

struct FlowButtonsView: View {
    let buttons: [FlowButton]
    let accent: Color
    /// A light brand colour (e.g. yellow) can't be read as text: dark text on a soft tint of it instead
    var accentIsLight = false
    let busy: Bool
    let onTap: (FlowButton) -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            ForEach(buttons.filter { !$0.isNav }) { b in
                Button { onTap(b) } label: {
                    Text(b.label).font(.subheadline.weight(.medium)).multilineTextAlignment(.trailing)
                        .padding(.horizontal, 14).padding(.vertical, 9)
                        .background(accentIsLight ? accent.opacity(0.18) : .clear, in: RoundedRectangle(cornerRadius: 18))
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(accent, lineWidth: 1.2))
                        .foregroundStyle(accentIsLight ? Color.primary : accent)
                }
                .disabled(busy)
            }
            HStack(spacing: 16) {
                ForEach(buttons.filter(\.isNav)) { b in
                    Button(b.label) { onTap(b) }.font(.footnote).foregroundStyle(.secondary).disabled(busy)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .opacity(busy ? 0.5 : 1)
    }
}

// MARK: - CSAT

/// "How would you rate the help you received?" with five faces, then an optional comment.
struct RatingCard: View {
    @ObservedObject var store: MessengerStore
    let conversation: HDConversation
    let accent: Color
    @State private var picked: Int?
    @State private var comment = ""
    @State private var busy = false
    @State private var sent = false
    @State private var error: String?

    private static let faces = ["😞", "🙁", "😐", "🙂", "😍"]

    var body: some View {
        let l = store.localizer
        let rated = conversation.rating?.score
        VStack(spacing: 10) {
            Text(rated != nil || sent ? l.t("rateThanks") : l.t("rateTitle")).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
            HStack(spacing: 10) {
                ForEach(1...5, id: \.self) { score in
                    let chosen = (rated ?? picked) == score
                    Button { if rated == nil && !sent { picked = score } } label: {
                        Text(Self.faces[score - 1]).font(.system(size: 28))
                            .frame(width: 46, height: 46)
                            .background(chosen ? accent.opacity(0.18) : Color.clear, in: Circle())
                            .opacity(rated != nil && !chosen ? 0.35 : 1)
                    }
                    .disabled(rated != nil || sent)
                    .accessibilityLabel("\(score) out of 5")
                }
            }
            if rated == nil && !sent, let picked {
                TextField(l.t("rateComment"), text: $comment, axis: .vertical).lineLimit(1...4)
                    .padding(10).background(Color(uiColor: .tertiarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                if let error { Text(error).font(.caption).foregroundStyle(.red) }
                Button {
                    Task {
                        busy = true
                        do { try await store.rate(conversation.id, score: picked, comment: comment.isEmpty ? nil : comment); sent = true }
                        catch { self.error = error.localizedDescription }
                        busy = false
                    }
                } label: {
                    Text(busy ? l.t("submitting") : l.t("submit")).bold().frame(maxWidth: .infinity).padding(.vertical, 9)
                        .background(accent, in: RoundedRectangle(cornerRadius: 10)).foregroundStyle(.white)
                }
                .disabled(busy)
            }
        }
        .padding(16)
        .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
        .padding(.vertical, 4)
    }
}
