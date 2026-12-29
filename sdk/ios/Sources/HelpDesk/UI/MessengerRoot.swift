import SwiftUI

/// Where the Messenger is. The home screen is the root; everything else is pushed on top.
enum Route: Hashable {
    case messages
    case tickets
    case help
    case chat(String?)            // nil = a new conversation
    case flowIntake               // chat flow: the details form before the bot's menu
    case ticketForm(HDTicketType)
    case collection(String)
    case article(String)
    case checklist
}

struct MessengerRoot: View {
    @ObservedObject var store: MessengerStore
    @ObservedObject private var l: Localizer
    @State private var path: [Route] = []
    @Environment(\.dismiss) private var dismiss

    init(store: MessengerStore) {
        self.store = store
        self.l = store.localizer
    }

    var body: some View {
        NavigationStack(path: $path) {
            HomeView(store: store, path: $path, close: { dismiss() })
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .messages: ConversationListView(store: store, path: $path)
                    case .tickets: TicketListView(store: store, path: $path, close: { dismiss() })
                    case .help: HelpHomeView(store: store, path: $path, close: { dismiss() })
                    case .chat(let id): ChatView(store: store, conversationId: id, close: { dismiss() })
                    case .flowIntake: FlowIntakeView(store: store, path: $path)
                    case .ticketForm(let type): TicketFormView(store: store, type: type, path: $path)
                    case .collection(let id): CollectionView(store: store, id: id, path: $path)
                    case .article(let id): ArticleView(store: store, id: id)
                    case .checklist: ChecklistView(store: store)
                    }
                }
        }
        .tint(Theme(store.workspace, l).accent)
        .task { await store.refresh(); await store.refreshChecklist() }
        .onAppear {
            store.messengerVisible = true
            // Opened from a banner or notification: go to that conversation once the stack is ready
            if let id = store.openRequest {
                store.openRequest = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { path = [route(for: id)] }
            }
        }
        .onDisappear { store.messengerVisible = false }
        .onReceive(store.$openRequest.compactMap { $0 }) { id in
            guard store.messengerVisible else { return } // the onAppear above handles a closed Messenger
            path = [route(for: id)]
            store.openRequest = nil
        }
    }

    /// A conversation id, or a new conversation (after a tapped proactive message).
    private func route(for request: String) -> Route {
        request == MessengerStore.newConversation ? .chat(nil) : .chat(request)
    }
}

extension Notification.Name {
    static let helpDeskOpenConversation = Notification.Name("HelpDeskOpenConversation")
}

/// Close button for the top of pushed screens.
struct CloseButton: View {
    let close: () -> Void
    var body: some View {
        Button(action: close) { Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)) }
            .accessibilityLabel("Close")
    }
}

/// A round button with a light border (back / close in the chat's top bar).
struct RoundButton: View {
    let systemImage: String
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage).font(.system(size: 17, weight: .medium)).foregroundStyle(.primary)
                .frame(width: 44, height: 44)
                .background(Color(uiColor: .systemBackground), in: Circle())
                .overlay(Circle().stroke(Color(uiColor: .separator).opacity(0.6), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// "New conversation": through the chat flow's details form when it asks anything, otherwise straight to chat.
/// The chat flow's details questions are asked inside the chat (like the website Messenger), not on a form.
/// At the open-chat limit (Settings › Messenger › Conversation) it continues the latest open chat instead;
/// the server enforces the same limit.
@MainActor func newConversationRoute(_ store: MessengerStore) -> Route {
    if let open = store.chatToContinue { return .chat(open.id) }
    return .chat(nil)
}

/// Details questions still to ask before the bot's menu: the ones whose answer we don't have yet.
@MainActor func intakeQuestions(_ store: MessengerStore) -> [HDFlowQuestion] {
    guard let flow = store.workspace?.liveFlow, flow.askDetails else { return [] }
    return flow.questions.filter { !["name", "email", "phone"].contains($0.type) || store.knownDetails[$0.type] == nil }
}

/// Red unread count, e.g. on "Messages".
struct RedCount: View {
    let n: Int
    var body: some View {
        Text(n > 9 ? "9+" : "\(n)").font(.system(size: 13, weight: .bold)).foregroundStyle(.white)
            .frame(minWidth: 24, minHeight: 24).background(Color.red, in: Circle())
    }
}

struct RedDot: View {
    var body: some View { Circle().fill(Color.red).frame(width: 10, height: 10) }
}

@MainActor func timeLabel(_ date: Date, _ l: Localizer) -> String {
    let s = RelativeTime.short(date)
    return s == "now" ? l.t("justNow") : s
}

// MARK: - Home

struct HomeView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    let close: () -> Void
    @State private var helpTotal = 0

    var body: some View {
        let l = store.localizer
        let theme = Theme(store.workspace, l)
        let convs = store.conversations.filter { !$0.isUntouchedFlow }
        let tickets = convs.filter(\.isTicket)
        let showTickets = true
        // The conversation worth showing: an unread reply first, then the latest open one, then the latest of all
        // Unread first, then the latest chat a teammate answered (even closed), then the latest open one
        let recent = convs.first { $0.unread > 0 } ?? convs.first { $0.teammateReplied == true } ?? convs.first(where: \.isOpen) ?? convs.first
        // Unread replies in conversations (tickets show their own dot)
        let unread = convs.filter { !$0.isTicket }.reduce(0) { $0 + $1.unread }
        let home = store.workspace?.messenger?.home
        // The name your app passed, else the one typed into the details form
        let first = home?.greetUser == true ? store.knownDetails["name"]?.split(separator: " ").first.map(String.init) : nil
        let heading = first.map { l.t("hiUser", ["name": $0]) } ?? (home?.heading?.isEmpty == false ? home!.heading! : l.t("hello"))
        let subheading = home?.subheading?.isEmpty == false ? home!.subheading! : l.t("howCanWeHelp")
        // Settings › Messenger › Home › Logo: top left (default), top centre, above the greeting, or hidden
        let logoPlace = home?.logo ?? "left"
        let logo = logoPlace == "hidden" ? nil : store.api.absolute(store.workspace?.messenger?.logoUrl)
        // Logo size: small / medium (default) / large, or a custom height in points (wherever the logo is)
        let custom = home?.logoSize == "custom" ? home?.logoHeight.map { CGFloat(min(96, max(16, $0))) } : nil
        let logoScale: CGFloat = home?.logoSize == "small" ? 0.75 : home?.logoSize == "large" ? 1.375 : 1
        let topLogo = custom ?? 32 * logoScale, bigLogo = custom ?? 48 * logoScale
        ScrollView {
            // Spacing measured from Intercom's iOS home: cards 16pt from the edges and 12pt apart, text 18pt inside
            VStack(alignment: .leading, spacing: 0) {
                // Logo · teammates · close
                HStack {
                    if logoPlace == "left", let logo {
                        CachedImage(url: logo, fill: false) { Color.clear }.frame(height: topLogo).frame(maxWidth: topLogo * 4.7, alignment: .leading)
                    }
                    Spacer()
                    let people = store.workspace?.headerAvatars ?? store.workspace?.onlineAgents ?? []
                    HStack(spacing: -8) {
                        ForEach(people.prefix(3)) { p in Avatar(name: p.name, url: store.api.absolute(p.avatar), size: 32, tint: theme.onHome) }
                    }
                    Button(action: close) {
                        // A dark ✕ on a soft grey circle, like Intercom
                        Image(systemName: "xmark").font(.system(size: 17, weight: .regular)).foregroundStyle(Color(white: 0.08))
                            .frame(width: 42, height: 42).background(Color.white.opacity(0.4), in: Circle())
                    }
                    .accessibilityLabel("Close")
                }
                .padding(.leading, 20)
                .padding(.trailing, 16)
                .padding(.top, 30)
                .overlay(alignment: .bottom) {
                    if logoPlace == "center", let logo {
                        CachedImage(url: logo, fill: false) { Color.clear }.frame(height: topLogo).frame(maxWidth: topLogo * 4.7).padding(.bottom, (42 - topLogo) / 2)
                    }
                }

                if logoPlace == "greeting", let logo, store.workspace != nil {
                    CachedImage(url: logo, fill: false) { Color.clear }.frame(height: bigLogo).frame(maxWidth: bigLogo * 4.2, alignment: .leading)
                        .padding(.horizontal, 34).padding(.top, 36)
                }

                if store.workspace == nil && store.offline {
                    // Never loaded and the server can't be reached: say so instead of loading forever
                    OfflineNotice(store: store).padding(.horizontal, 16).padding(.top, 40)
                } else if store.workspace == nil {
                    // Still loading (a slow connection or server): placeholder lines for the greeting
                    VStack(alignment: .leading, spacing: 12) {
                        SkeletonBar(width: 170, height: 28, color: theme.onHome.opacity(0.25))
                        SkeletonBar(width: 250, height: 28, color: theme.onHome.opacity(0.25))
                    }
                    .padding(.horizontal, 34).padding(.top, 48)
                } else if home?.showHeading != false {
                VStack(alignment: .leading, spacing: 0) {
                    Text(heading)
                    Text(subheading)
                }
                .font(.system(size: 30, weight: .bold))
                .foregroundStyle(theme.onHome)
                .padding(.horizontal, 34) // lines up with the text inside the cards
                .padding(.top, logoPlace == "greeting" && logo != nil ? 18 : 48)
                }
                Spacer().frame(height: 30)

                if store.blocked {
                    Text("The Messenger isn’t available in this app.").foregroundStyle(.secondary).padding()
                } else if !store.loaded && store.offline {
                    EmptyView()
                } else if !store.loaded {
                    // Skeleton of the cards below, until the first load finishes
                    VStack(alignment: .leading, spacing: 12) {
                        card { VStack(alignment: .leading, spacing: 22) { SkeletonBar(width: 110); SkeletonBar(width: 90) }.padding(18).frame(maxWidth: .infinity, alignment: .leading) }
                        card {
                            VStack(alignment: .leading, spacing: 16) {
                                SkeletonBar(width: 140)
                                HStack(spacing: 13) {
                                    Circle().fill(Color.secondary.opacity(0.18)).frame(width: 32, height: 32)
                                    VStack(alignment: .leading, spacing: 8) { SkeletonBar(width: 90, height: 12); SkeletonBar(width: 200, height: 12) }
                                }
                            }
                            .padding(18).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        card { SkeletonBar(width: 150).padding(18).frame(maxWidth: .infinity, alignment: .leading) }
                    }
                    .modifier(Pulse())
                } else {
                  VStack(alignment: .leading, spacing: 12) {
                    // Showing what was saved last time: say the connection is down
                    if store.offline { OfflineNotice(store: store, compact: true).padding(.horizontal, 16) }
                    // Messages · Tickets · Help
                    card {
                        VStack(spacing: 0) {
                            homeRow(l.t("messages")) { path.append(.messages) } trailing: {
                                if unread > 0 { RedCount(n: unread) } else { MessagesIcon() }
                            }
                            if showTickets {
                                Divider().padding(.horizontal, 18)
                                homeRow(l.t("tickets")) { path.append(.tickets) } trailing: {
                                    TicketIcon(size: 20).overlay(alignment: .topTrailing) { if tickets.contains(where: { $0.unread > 0 }) { RedDot().offset(x: 4, y: -2) } }
                                }
                            }
                            if helpTotal > 0 {
                                Divider().padding(.horizontal, 18)
                                homeRow(l.t("help")) { path.append(.help) } trailing: { Image(systemName: "questionmark.circle.fill").font(.system(size: 17)) }
                            }
                        }
                    }
                    // A checklist (Settings › Proactive messages): progress, opens the tasks
                    if let list = store.checklist {
                        card { ChecklistCard(list: list, accent: theme.accent, l: l) { path.append(.checklist) } }
                    }
                    // "We're aware of…" notices of open issues (the team writes them on the issue)
                    ForEach(store.knownIssues) { issue in
                        card {
                            VStack(alignment: .leading, spacing: 6) {
                                Label(l.t("knownIssue").uppercased(), systemImage: "exclamationmark.triangle.fill")
                                    .font(.caption.weight(.bold)).foregroundStyle(Color(red: 0xD9 / 255, green: 0x77 / 255, blue: 0x06 / 255))
                                Text(MessageRow.rich(issue.notice)).font(.subheadline).foregroundStyle(.primary).tint(theme.accent)
                                Text(l.t("updated", ["time": timeLabel(issue.date, l)])).font(.caption).foregroundStyle(.secondary)
                            }
                            .padding(18)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    if let recent {
                        card {
                            Button { path.append(.chat(recent.id)) } label: {
                                VStack(alignment: .leading, spacing: 14) {
                                    Text(l.t("recentMessage")).font(.headline).foregroundStyle(.primary)
                                        .padding(.horizontal, 18)
                                    // Intercom sets the avatar further out than the title
                                    RecentRow(store: store, conversation: recent, theme: theme, l: l)
                                        .padding(.leading, 9).padding(.trailing, 18)
                                }
                                .padding(.top, 17).padding(.bottom, 21)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    card {
                        Button { path.append(newConversationRoute(store)) } label: {
                            HStack {
                                Text(l.t("startChat")).font(.headline).foregroundStyle(.primary)
                                Spacer()
                                SendArrow().fill(Color.primary).frame(width: 16, height: 16)
                            }
                            .padding(.horizontal, 18).padding(.vertical, 16)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                  }
                }
            }
        }
        // "Powered by …" stays at the very bottom of the home screen
        .safeAreaInset(edge: .bottom) {
            if store.workspace?.showAttribution != false {
                Text(store.workspace?.attributionText ?? "Powered by Chai Shots")
                    .font(.caption).foregroundStyle(.tertiary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(Color(uiColor: .systemBackground))
            }
        }
        // Brand colour at the top, fading into the page
        .background(alignment: .top) {
            LinearGradient(stops: [.init(color: theme.home, location: 0), .init(color: theme.home, location: 0.55),
                                   .init(color: Color(uiColor: .systemBackground), location: 1)], startPoint: .top, endPoint: .bottom)
                .frame(height: 460)
                .ignoresSafeArea(edges: .top)
        }
        .background(Color(uiColor: .systemBackground))
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await store.refresh() }
        .task { helpTotal = (try? await store.helpHome().total) ?? 0 }
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        content()
            .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 12))
            // A clear shadow and a hairline edge, so white cards stand out on the pale page below the header
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.14), radius: 10, y: 3)
            .padding(.horizontal, 16)
    }

    private func homeRow<T: View>(_ title: String, action: @escaping () -> Void, @ViewBuilder trailing: () -> T) -> some View {
        Button(action: action) {
            HStack {
                Text(title).font(.headline).foregroundStyle(.primary)
                Spacer()
                trailing().foregroundStyle(.primary)
            }
            .padding(.horizontal, 18).padding(.vertical, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// "R  Rishi  Just now / Hi there! Thanks for…  •" (the teammate who replied, or the brand before anyone has)
struct RecentRow: View {
    @ObservedObject var store: MessengerStore
    let conversation: HDConversation
    let theme: Theme
    let l: Localizer

    var body: some View {
        let who = store.messages[conversation.id]?.last(where: \.isTeammateReply)?.sender
        HStack(spacing: 13) {
            // Intercom: a solid dark circle with a white letter (a lighter grey in dark mode so it stays visible)
            Avatar(name: who?.name ?? theme.brandName, url: store.api.absolute(who?.avatar), size: 32, tint: Theme.avatarFill, filled: true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Text(who?.name ?? theme.brandName).font(.body).foregroundStyle(.primary).lineLimit(1)
                    Text(timeLabel(conversation.updated, l)).font(.body).foregroundStyle(Theme.softText)
                }
                Text(conversation.preview.isEmpty ? " " : conversation.preview).font(.body).foregroundStyle(Theme.softText).lineLimit(1)
            }
            Spacer(minLength: 0)
            if conversation.unread > 0 { RedDot() }
        }
    }
}

// MARK: - Messages

struct ConversationListView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]

    var body: some View {
        let l = store.localizer
        let theme = Theme(store.workspace, l)
        let list = store.conversations.filter { !$0.isTicket && !$0.isUntouchedFlow }
        Group {
            if !store.loaded && store.offline {
                OfflineNotice(store: store).padding(16).frame(maxHeight: .infinity, alignment: .top)
            } else if !store.loaded {
                // Skeleton rows until the first load finishes
                VStack(spacing: 22) {
                    ForEach(0..<4, id: \.self) { _ in
                        HStack(spacing: 12) {
                            Circle().fill(Color.secondary.opacity(0.18)).frame(width: 44, height: 44)
                            VStack(alignment: .leading, spacing: 8) { SkeletonBar(width: 120, height: 12); SkeletonBar(width: 220, height: 12) }
                            Spacer()
                        }
                    }
                    Spacer()
                }
                .padding(20)
                .modifier(Pulse())
            } else if list.isEmpty {
                ContentUnavailableLike(icon: "bubble.left.and.bubble.right", text: l.t("noConversations"))
            } else {
                List(list) { c in
                    Button { path.append(.chat(c.id)) } label: {
                        // The whole row opens the chat, not only the text
                        RecentRow(store: store, conversation: c, theme: theme, l: l)
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                        .buttonStyle(.plain)
                        .padding(.vertical, 6)
                }
                .listStyle(.plain)
            }
        }
        .screenBar(l.t("messages")) {
                Button { path.append(newConversationRoute(store)) } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel(l.t("startChat"))
        }
        .refreshable { await store.refresh() }
    }
}

struct ConversationRow: View {
    let conversation: HDConversation
    let accent: Color
    let l: Localizer

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().fill(accent.opacity(0.15))
                Image(systemName: conversation.isTicket ? "ticket" : "bubble.left.and.bubble.right.fill")
                    .font(.system(size: 15)).foregroundStyle(accent)
            }
            .frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(conversation.title?.isEmpty == false ? conversation.title! : (conversation.ticketNumber ?? "Conversation"))
                        .font(.subheadline.weight(conversation.unread > 0 ? .semibold : .regular)).lineLimit(1)
                    Spacer()
                    Text(RelativeTime.short(conversation.updated)).font(.caption).foregroundStyle(.secondary)
                }
                HStack {
                    Text(conversation.preview.isEmpty ? " " : conversation.preview)
                        .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    Spacer()
                    if conversation.unread > 0 {
                        RedDot()
                    } else if conversation.isTicket {
                        TicketStateBadge(state: conversation.ticketState, l: l)
                    } else if !conversation.isOpen {
                        Text(l.t("stateResolved")).font(.caption2).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }
}

/// An empty list's message (ContentUnavailableView needs iOS 17).
struct ContentUnavailableLike: View {
    let icon: String
    let text: String
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 34)).foregroundStyle(.tertiary)
            Text(text).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// A ticket (notched sides, perforation down the middle), the same shape as the Android SDK's icon.
/// Intercom's Messages icon: a filled speech bubble with two lines, its tail at the bottom right.
struct MessagesIcon: View {
    var size: CGFloat = 20
    var body: some View {
        MessagesShape().fill(style: FillStyle(eoFill: true)).frame(width: size, height: size)
    }
}

private struct MessagesShape: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        // Bubble with the tail going down at the bottom right
        path.move(to: p(5, 3))
        path.addLine(to: p(19, 3))
        path.addQuadCurve(to: p(21, 5), control: p(21, 3))
        path.addLine(to: p(21, 22))
        path.addLine(to: p(16.5, 17.5))
        path.addLine(to: p(5, 17.5))
        path.addQuadCurve(to: p(3, 15.5), control: p(3, 17.5))
        path.addLine(to: p(3, 5))
        path.addQuadCurve(to: p(5, 3), control: p(3, 3))
        path.closeSubpath()
        // Two lines cut out of it (the second shorter, to the right)
        path.addRoundedRect(in: CGRect(origin: p(7, 7.5), size: CGSize(width: 10 * s, height: 2 * s)), cornerSize: CGSize(width: s, height: s))
        path.addRoundedRect(in: CGRect(origin: p(11, 11.5), size: CGSize(width: 6 * s, height: 2 * s)), cornerSize: CGSize(width: s, height: s))
        return path
    }
}

struct TicketIcon: View {
    var size: CGFloat = 24
    var body: some View {
        TicketShape().fill(style: FillStyle(eoFill: true)).frame(width: size, height: size)
    }
}

private struct TicketShape: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        path.move(to: p(4, 4))
        path.addLine(to: p(20, 4))
        path.addQuadCurve(to: p(22, 6), control: p(22, 4))
        path.addLine(to: p(22, 10))
        path.addArc(center: p(22, 12), radius: 2 * s, startAngle: .degrees(270), endAngle: .degrees(90), clockwise: true)
        path.addLine(to: p(22, 18))
        path.addQuadCurve(to: p(20, 20), control: p(22, 20))
        path.addLine(to: p(4, 20))
        path.addQuadCurve(to: p(2, 18), control: p(2, 20))
        path.addLine(to: p(2, 14))
        path.addArc(center: p(2, 12), radius: 2 * s, startAngle: .degrees(90), endAngle: .degrees(270), clockwise: true)
        path.addLine(to: p(2, 6))
        path.addQuadCurve(to: p(4, 4), control: p(2, 4))
        path.closeSubpath()
        for y in [6.5, 11, 15.5] as [CGFloat] { path.addRect(CGRect(origin: p(11, y), size: CGSize(width: 2 * s, height: 2 * s))) }
        return path
    }
}

/// The top bar of every pushed screen: round back button, title, optional action. The system navigation bar stays
/// hidden on every screen, so it never pops in after a push and shifts the content down.
private struct ScreenBar<Trailing: View>: ViewModifier {
    let title: String
    let trailing: Trailing
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                HStack {
                    RoundButton(systemImage: "chevron.left", label: "Back") { dismiss() }
                    Spacer()
                    trailing.frame(minWidth: 44, minHeight: 44)
                }
                .overlay { Text(title).font(.headline).lineLimit(1).padding(.horizontal, 64) }
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Color(uiColor: .systemBackground))
            }
            .toolbar(.hidden, for: .navigationBar)
    }
}

extension View {
    func screenBar(_ title: String) -> some View { modifier(ScreenBar(title: title, trailing: EmptyView())) }
    func screenBar<T: View>(_ title: String, @ViewBuilder trailing: () -> T) -> some View {
        modifier(ScreenBar(title: title, trailing: trailing()))
    }
}

/// Material's "send" arrow (the shape the Android SDK shows on "Send us a message").
struct SendArrow: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 24, sy = rect.height / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
        var path = Path()
        path.move(to: p(2.01, 21)); path.addLine(to: p(23, 12)); path.addLine(to: p(2.01, 3))
        path.addLine(to: p(2, 10)); path.addLine(to: p(17, 12)); path.addLine(to: p(2, 14)); path.closeSubpath()
        return path
    }
}

// MARK: - Loading

/// "Can't connect right now" with a Try again button: the server can't be reached (the store keeps retrying too).
struct OfflineNotice: View {
    @ObservedObject var store: MessengerStore
    /// One line over cached content, instead of the full card
    var compact = false
    @State private var trying = false

    var body: some View {
        let l = store.localizer
        HStack(alignment: compact ? .center : .top, spacing: 12) {
            Image(systemName: "wifi.exclamationmark").font(.system(size: compact ? 17 : 20)).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 4) {
                Text(l.t("cantConnect")).font(.system(size: 16, weight: .semibold)).foregroundStyle(.primary)
                if !compact { Text(l.t("cantConnectHint")).font(.subheadline).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 8)
            Button {
                trying = true
                store.retryNow()
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { trying = false }
            } label: {
                Group { if trying { ProgressView() } else { Text(l.t("retry")).font(.system(size: 15, weight: .semibold)) } }
                    .frame(minWidth: 64, minHeight: 34)
                    .padding(.horizontal, 6)
                    .background(Color.secondary.opacity(0.14), in: Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.primary)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 16))
        .shadow(color: .black.opacity(0.06), radius: 10, y: 2)
    }
}

/// A grey placeholder line, for skeleton screens.
struct SkeletonBar: View {
    var width: CGFloat
    var height: CGFloat = 16
    var color: Color = Color.secondary.opacity(0.18)
    var body: some View { RoundedRectangle(cornerRadius: height / 2).fill(color).frame(width: width, height: height) }
}

/// Gently fades a skeleton in and out so it reads as "loading".
struct Pulse: ViewModifier {
    @State private var dim = false
    func body(content: Content) -> some View {
        content.opacity(dim ? 0.45 : 1)
            .onAppear { withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true } }
    }
}

/// Three dots bouncing in turn: shown when a chat takes over a second to load.
struct LoadingDots: View {
    var color: Color = .secondary
    @State private var phase = 0.0
    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<3) { i in
                Circle().fill(color).frame(width: 9, height: 9)
                    .offset(y: -5 * max(0, sin(phase - Double(i) * 0.8)))
                    .opacity(0.4 + 0.6 * max(0, sin(phase - Double(i) * 0.8)))
            }
        }
        .onAppear { withAnimation(.linear(duration: 1.1).repeatForever(autoreverses: false)) { phase = .pi * 2 } }
        .accessibilityLabel("Loading")
    }
}
