import SwiftUI

/// Where a tab's navigation is.
enum Route: Hashable {
    case chat(String?)            // nil = a new conversation
    case flowIntake               // chat flow: the details form before the bot's menu
    case ticketForm(HDTicketType)
    case collection(String)
    case article(String)
}

enum Tab: Hashable { case home, messages, help, tickets }

struct MessengerRoot: View {
    @ObservedObject var store: MessengerStore
    @ObservedObject private var l: Localizer
    @State private var tab: Tab = .home
    @State private var homePath: [Route] = []
    @State private var messagesPath: [Route] = []
    @State private var helpPath: [Route] = []
    @State private var ticketsPath: [Route] = []
    @Environment(\.dismiss) private var dismiss

    init(store: MessengerStore) {
        self.store = store
        self.l = store.localizer
    }

    private var showTickets: Bool { !store.ticketTypes.isEmpty || store.conversations.contains { $0.isTicket } }

    var body: some View {
        TabView(selection: $tab) {
            stack($homePath) { HomeView(store: store, path: $homePath, tab: $tab, close: { dismiss() }) }
                .tabItem { Label(l.t("home"), systemImage: "house") }.tag(Tab.home)
            stack($messagesPath) { ConversationListView(store: store, path: $messagesPath, close: { dismiss() }) }
                .tabItem { Label(l.t("messages"), systemImage: "bubble.left.and.bubble.right") }
                .badge(store.unreadCount)
                .tag(Tab.messages)
            stack($helpPath) { HelpHomeView(store: store, path: $helpPath, close: { dismiss() }) }
                .tabItem { Label(l.t("help"), systemImage: "questionmark.circle") }.tag(Tab.help)
            if showTickets {
                stack($ticketsPath) { TicketListView(store: store, path: $ticketsPath, close: { dismiss() }) }
                    .tabItem { Label(l.t("tickets"), systemImage: "ticket") }.tag(Tab.tickets)
            }
        }
        .tint(Theme(store.workspace, l).accent)
        .task { await store.refresh() }
        .onReceive(NotificationCenter.default.publisher(for: .helpDeskOpenConversation)) { note in
            guard let id = note.object as? String else { return }
            tab = .messages
            messagesPath = [.chat(id)]
        }
    }

    private func stack<Content: View>(_ path: Binding<[Route]>, @ViewBuilder _ root: () -> Content) -> some View {
        NavigationStack(path: path) {
            root().navigationDestination(for: Route.self) { route in
                switch route {
                case .chat(let id): ChatView(store: store, conversationId: id)
                case .flowIntake: FlowIntakeView(store: store, path: path)
                case .ticketForm(let type): TicketFormView(store: store, type: type, path: path)
                case .collection(let id): CollectionView(store: store, id: id, path: path)
                case .article(let id): ArticleView(store: store, id: id)
                }
            }
        }
    }
}

extension Notification.Name {
    static let helpDeskOpenConversation = Notification.Name("HelpDeskOpenConversation")
}

/// Close button for the top of each tab.
struct CloseButton: View {
    let close: () -> Void
    var body: some View {
        Button(action: close) { Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)) }
            .accessibilityLabel("Close")
    }
}

/// "New conversation": through the chat flow's details form when it's on, otherwise straight to chat.
@MainActor func newConversationRoute(_ store: MessengerStore) -> Route {
    if let flow = store.workspace?.liveFlow, flow.askDetails,
       flow.questions.contains(where: { !["name", "email", "phone"].contains($0.type) || store.knownDetails[$0.type] == nil }) {
        return .flowIntake
    }
    return .chat(nil)
}

// MARK: - Home

struct HomeView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    @Binding var tab: Tab
    let close: () -> Void

    var body: some View {
        let l = store.localizer
        let theme = Theme(store.workspace, l)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header(theme, l)
                if store.blocked {
                    Text("The Messenger isn’t available in this app.").foregroundStyle(.secondary).padding()
                } else {
                    card {
                        Button { path.append(newConversationRoute(store)) } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(l.t("startChat")).font(.headline).foregroundStyle(.primary)
                                    Text(theme.greeting).font(.subheadline).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: "paperplane.fill").foregroundStyle(theme.accent)
                            }
                            .padding(16)
                        }
                        .buttonStyle(.plain)
                    }
                    card {
                        Button { tab = .help } label: {
                            HStack {
                                Text(l.t("searchHelp")).foregroundStyle(.secondary)
                                Spacer()
                                Image(systemName: "magnifyingglass").foregroundStyle(theme.accent)
                            }
                            .padding(16)
                        }
                        .buttonStyle(.plain)
                    }
                    if !store.conversations.isEmpty {
                        card {
                            VStack(alignment: .leading, spacing: 0) {
                                Text(l.t("recentConversations")).font(.headline).padding(16)
                                ForEach(store.conversations.prefix(3)) { c in
                                    Divider().padding(.leading, 16)
                                    ConversationRow(conversation: c, accent: theme.accent, l: l).contentShape(Rectangle())
                                        .onTapGesture { path.append(.chat(c.id)) }
                                }
                            }
                        }
                    }
                }
                if store.workspace?.showAttribution != false {
                    Text(store.workspace?.attributionText ?? "Powered by Chai Shots")
                        .font(.caption).foregroundStyle(.tertiary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
            }
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .ignoresSafeArea(edges: .top)
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await store.refresh() }
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        content()
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
            .padding(.horizontal, 16)
    }

    private func header(_ theme: Theme, _ l: Localizer) -> some View {
        let people = store.workspace?.headerAvatars ?? store.workspace?.onlineAgents ?? []
        let first = store.user?.name?.split(separator: " ").first.map(String.init)
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                if let logo = store.api.absolute(store.workspace?.messenger?.logoUrl) {
                    AsyncImage(url: logo) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                        .frame(height: 32)
                } else {
                    Text(theme.brandName).font(.headline).foregroundStyle(.white)
                }
                Spacer()
                HStack(spacing: -8) {
                    ForEach(people.prefix(3)) { p in
                        Avatar(name: p.name, url: store.api.absolute(p.avatar), size: 32, tint: .white)
                            .overlay(Circle().stroke(theme.accent, lineWidth: 2))
                    }
                }
                Button(action: close) {
                    Image(systemName: "xmark").font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white).frame(width: 32, height: 32)
                        .background(.white.opacity(0.18), in: Circle())
                }
                .accessibilityLabel("Close")
            }
            Text(first.map { l.t("hiUser", ["name": $0]) } ?? l.t("hello"))
                .font(.system(size: 28, weight: .bold)).foregroundStyle(.white.opacity(0.8))
            Text(theme.welcome.isEmpty ? "How can we help?" : theme.welcome)
                .font(.system(size: 22, weight: .bold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 20)
        .padding(.top, 64)
        .padding(.bottom, 28)
        .background(LinearGradient(colors: [theme.accent, theme.accent.opacity(0.75)], startPoint: .topLeading, endPoint: .bottomTrailing))
    }
}

// MARK: - Messages

struct ConversationListView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    let close: () -> Void

    var body: some View {
        let l = store.localizer
        let theme = Theme(store.workspace, l)
        let list = store.conversations.filter { !$0.isTicket }
        Group {
            if list.isEmpty {
                ContentUnavailableLike(icon: "bubble.left.and.bubble.right", text: l.t("noConversations"))
            } else {
                List(list) { c in
                    ConversationRow(conversation: c, accent: theme.accent, l: l).contentShape(Rectangle())
                        .onTapGesture { path.append(.chat(c.id)) }
                        .listRowInsets(EdgeInsets())
                }
                .listStyle(.plain)
            }
        }
        .navigationTitle(l.t("messages"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { CloseButton(close: close) }
            ToolbarItem(placement: .primaryAction) {
                Button { path.append(newConversationRoute(store)) } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel(l.t("startChat"))
            }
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
                        Text("\(conversation.unread)").font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2).background(Color.red, in: Capsule())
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
