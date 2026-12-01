import SwiftUI

/// Where the Messenger is: home, all conversations, or one conversation (nil id = a new one).
enum Route: Hashable {
    case conversations
    case chat(String?)
}

struct MessengerRoot: View {
    @ObservedObject var store: MessengerStore
    @State private var path: [Route] = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack(path: $path) {
            HomeView(store: store, path: $path, close: { dismiss() })
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .conversations: ConversationListView(store: store, path: $path)
                    case .chat(let id): ChatView(store: store, conversationId: id)
                    }
                }
        }
        .tint(Theme(store.workspace).accent)
        .task { await store.refresh() }
    }
}

// MARK: - Home

struct HomeView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    let close: () -> Void

    var body: some View {
        let theme = Theme(store.workspace)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header(theme)
                if store.blocked {
                    Text("The Messenger isn’t available in this app.").foregroundStyle(.secondary).padding()
                } else {
                    newConversationCard(theme)
                    if !store.conversations.isEmpty { recent(theme) }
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
    }

    private func header(_ theme: Theme) -> some View {
        let people = store.workspace?.headerAvatars ?? store.workspace?.onlineAgents ?? []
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
            Text("Hi there 👋").font(.system(size: 30, weight: .bold)).foregroundStyle(.white.opacity(0.75))
            Text(theme.welcome.isEmpty ? "How can we help?" : theme.welcome)
                .font(.system(size: 22, weight: .bold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 20)
        .padding(.top, 64)
        .padding(.bottom, 28)
        .background(LinearGradient(colors: [theme.accent, theme.accent.opacity(0.75)], startPoint: .topLeading, endPoint: .bottomTrailing))
    }

    private func newConversationCard(_ theme: Theme) -> some View {
        Button { path.append(.chat(nil)) } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Send us a message").font(.headline).foregroundStyle(.primary)
                    Text(theme.greeting).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "paperplane.fill").foregroundStyle(theme.accent)
            }
            .padding(16)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 16)
    }

    private func recent(_ theme: Theme) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Recent conversations").font(.headline)
                Spacer()
                if store.conversations.count > 3 {
                    Button("See all") { path.append(.conversations) }.font(.subheadline)
                }
            }
            .padding(16)
            ForEach(store.conversations.prefix(3)) { c in
                Divider().padding(.leading, 16)
                ConversationRow(conversation: c, accent: theme.accent).contentShape(Rectangle())
                    .onTapGesture { path.append(.chat(c.id)) }
            }
        }
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
        .padding(.horizontal, 16)
    }
}

// MARK: - All conversations

struct ConversationListView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]

    var body: some View {
        let theme = Theme(store.workspace)
        List(store.conversations) { c in
            ConversationRow(conversation: c, accent: theme.accent).contentShape(Rectangle())
                .onTapGesture { path.append(.chat(c.id)) }
        }
        .listStyle(.plain)
        .navigationTitle("Conversations")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { path.append(.chat(nil)) } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel("New conversation")
            }
        }
        .refreshable { await store.refresh() }
    }
}

struct ConversationRow: View {
    let conversation: HDConversation
    let accent: Color

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().fill(accent.opacity(0.15))
                Image(systemName: conversation.kind == "ticket" ? "ticket" : "bubble.left.and.bubble.right.fill")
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
                    } else if !conversation.isOpen {
                        Text("Resolved").font(.caption2).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }
}
