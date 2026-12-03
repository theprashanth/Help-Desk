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
                    }
                }
        }
        .tint(Theme(store.workspace, l).accent)
        .task { await store.refresh() }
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
@MainActor func newConversationRoute(_ store: MessengerStore) -> Route { .chat(nil) }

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
        let recent = convs.first { $0.unread > 0 } ?? convs.first(where: \.isOpen) ?? convs.first
        // Unread replies in conversations (tickets show their own dot)
        let unread = convs.filter { !$0.isTicket }.reduce(0) { $0 + $1.unread }
        let home = store.workspace?.messenger?.home
        // The name your app passed, else the one typed into the details form
        let first = home?.greetUser == true ? store.knownDetails["name"]?.split(separator: " ").first.map(String.init) : nil
        let heading = first.map { l.t("hiUser", ["name": $0]) } ?? (home?.heading?.isEmpty == false ? home!.heading! : l.t("hello"))
        let subheading = home?.subheading?.isEmpty == false ? home!.subheading! : l.t("howCanWeHelp")
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                // Logo · teammates · close
                HStack {
                    if let logo = store.api.absolute(store.workspace?.messenger?.logoUrl) {
                        AsyncImage(url: logo) { $0.resizable().scaledToFit() } placeholder: { Color.clear }.frame(height: 32)
                    }
                    Spacer()
                    let people = store.workspace?.headerAvatars ?? store.workspace?.onlineAgents ?? []
                    HStack(spacing: -8) {
                        ForEach(people.prefix(3)) { p in Avatar(name: p.name, url: store.api.absolute(p.avatar), size: 32, tint: theme.onHome) }
                    }
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 17, weight: .semibold)).foregroundStyle(theme.onHome)
                            .frame(width: 44, height: 44).background(theme.onHome.opacity(0.22), in: Circle())
                    }
                    .accessibilityLabel("Close")
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)

                if home?.showHeading != false {
                VStack(alignment: .leading, spacing: 2) {
                    Text(heading)
                    Text(subheading)
                }
                .font(.system(size: 30, weight: .bold))
                .foregroundStyle(theme.onHome)
                .padding(.horizontal, 24)
                .padding(.top, 36)
                .padding(.bottom, 12)
                }

                if store.blocked {
                    Text("The Messenger isn’t available in this app.").foregroundStyle(.secondary).padding()
                } else {
                    // Messages · Tickets · Help
                    card {
                        VStack(spacing: 0) {
                            homeRow(l.t("messages")) { path.append(.messages) } trailing: {
                                if unread > 0 { RedCount(n: unread) } else { Image(systemName: "envelope.fill") }
                            }
                            if showTickets {
                                Divider().padding(.horizontal, 20)
                                homeRow(l.t("tickets")) { path.append(.tickets) } trailing: {
                                    TicketIcon().overlay(alignment: .topTrailing) { if tickets.contains(where: { $0.unread > 0 }) { RedDot().offset(x: 4, y: -4) } }
                                }
                            }
                            if helpTotal > 0 {
                                Divider().padding(.horizontal, 20)
                                homeRow(l.t("help")) { path.append(.help) } trailing: { Image(systemName: "questionmark.circle.fill") }
                            }
                        }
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
                                    RecentRow(store: store, conversation: recent, theme: theme, l: l)
                                }
                                .padding(20)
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
                                SendArrow().fill(Color.primary).frame(width: 22, height: 22)
                            }
                            .padding(20)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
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
            .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 16))
            .shadow(color: .black.opacity(0.1), radius: 10, y: 3)
            .padding(.horizontal, 16)
    }

    private func homeRow<T: View>(_ title: String, action: @escaping () -> Void, @ViewBuilder trailing: () -> T) -> some View {
        Button(action: action) {
            HStack {
                Text(title).font(.headline).foregroundStyle(.primary)
                Spacer()
                trailing().foregroundStyle(.primary)
            }
            .padding(.horizontal, 20).padding(.vertical, 18)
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
        HStack(spacing: 12) {
            Avatar(name: who?.name ?? theme.brandName, url: store.api.absolute(who?.avatar), size: 44, tint: theme.accent)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(who?.name ?? theme.brandName).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    Text(timeLabel(conversation.updated, l)).font(.subheadline).foregroundStyle(.secondary)
                }
                Text(conversation.preview.isEmpty ? " " : conversation.preview).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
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
            if list.isEmpty {
                ContentUnavailableLike(icon: "bubble.left.and.bubble.right", text: l.t("noConversations"))
            } else {
                List(list) { c in
                    Button { path.append(.chat(c.id)) } label: { RecentRow(store: store, conversation: c, theme: theme, l: l) }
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
