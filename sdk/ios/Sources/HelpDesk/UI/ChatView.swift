import SwiftUI
import PhotosUI

/// One conversation (or a new one: `conversationId == nil` until the first message is sent).
struct ChatView: View {
    @ObservedObject var store: MessengerStore
    @State var conversationId: String?
    @State private var draft = ""
    @State private var pending: [HDAttachment] = []
    @State private var sending = false
    @State private var uploading = false
    @State private var error: String?
    @State private var photo: PhotosPickerItem?
    @FocusState private var focused: Bool

    private var theme: Theme { Theme(store.workspace) }
    private var conversation: HDConversation? { store.conversations.first { $0.id == conversationId } }
    private var messages: [HDMessage] { conversationId.flatMap { store.messages[$0] } ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 10) {
                        intro
                        ForEach(messages) { m in MessageRow(message: m, accent: theme.accent, api: store.api).id(m.id) }
                        if let id = conversationId, let who = store.typing[id] {
                            TypingRow(name: who).id("typing")
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: messages.count) { _ in scrollToBottom(proxy) }
                .onChange(of: conversationId.flatMap { store.typing[$0] }) { _ in scrollToBottom(proxy) }
                .onAppear { scrollToBottom(proxy, animated: false) }
            }
            composer
        }
        .navigationTitle(conversation?.title?.isEmpty == false ? conversation!.title! : theme.brandName)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: conversationId) {
            guard let id = conversationId else { focused = true; return }
            await store.loadMessages(id)
            store.markSeen(id)
        }
        .onChange(of: messages.count) { _ in if let id = conversationId { store.markSeen(id) } }
        .onChange(of: photo) { item in if let item { Task { await attach(item) } } }
    }

    // A short header so a new conversation isn't an empty screen
    private var intro: some View {
        VStack(spacing: 6) {
            Avatar(name: theme.brandName, url: store.api.absolute(store.workspace?.messenger?.logoUrl), size: 44, tint: theme.accent)
            Text(theme.brandName).font(.headline)
            Text(theme.greeting).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity)
    }

    private var composer: some View {
        VStack(spacing: 6) {
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading)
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
            HStack(alignment: .bottom, spacing: 8) {
                PhotosPicker(selection: $photo, matching: .images) {
                    Image(systemName: uploading ? "hourglass" : "photo.on.rectangle").font(.system(size: 20))
                        .frame(width: 36, height: 36)
                }
                .disabled(uploading)
                .accessibilityLabel("Attach a photo")
                TextField("Write a message…", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .focused($focused)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18))
                    .onChange(of: draft) { _ in if let id = conversationId, !draft.isEmpty { store.userIsTyping(in: id) } }
                Button(action: { Task { await send() } }) {
                    Image(systemName: "arrow.up").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(canSend ? theme.accent : Color.gray.opacity(0.4), in: Circle())
                }
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(.bar)
    }

    private var canSend: Bool {
        !sending && !uploading && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty)
    }

    private func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let files = pending
        guard !text.isEmpty || !files.isEmpty else { return }
        sending = true; error = nil
        draft = ""; pending = []
        do {
            if let id = conversationId {
                try await store.send(text: text, attachments: files, in: id)
            } else {
                let conv = try await store.startConversation(text: text, attachments: files)
                conversationId = conv.id
            }
        } catch {
            self.error = error.localizedDescription
            draft = text; pending = files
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

    private func scrollToBottom(_ proxy: ScrollViewProxy, animated: Bool = true) {
        let target: String? = (conversationId.flatMap { store.typing[$0] } != nil) ? "typing" : messages.last?.id
        guard let target else { return }
        if animated { withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(target, anchor: .bottom) } }
        else { proxy.scrollTo(target, anchor: .bottom) }
    }
}

// MARK: - Rows

struct MessageRow: View {
    let message: HDMessage
    let accent: Color
    let api: APIClient

    var body: some View {
        if message.isSystemLine {
            Text(message.metadataType == "csat_request" ? "How would you rate the help you received?" : message.content)
                .font(.footnote).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity).padding(.vertical, 4)
        } else if message.isFromCustomer {
            HStack { Spacer(minLength: 48); bubble(mine: true) }
        } else {
            HStack(alignment: .bottom, spacing: 8) {
                Avatar(name: message.sender.name, url: api.absolute(message.sender.avatar), size: 28, tint: accent)
                VStack(alignment: .leading, spacing: 2) {
                    bubble(mine: false)
                    Text("\(message.sender.name) · \(RelativeTime.short(message.date))").font(.caption2).foregroundStyle(.secondary)
                }
                Spacer(minLength: 32)
            }
        }
    }

    private func bubble(mine: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(message.attachments ?? [], id: \.url) { a in
                if a.isImage, let url = api.absolute(a.url) {
                    AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { ProgressView().frame(width: 160, height: 120) }
                        .frame(maxWidth: 220, maxHeight: 260)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                } else if let url = api.absolute(a.url) {
                    Link(destination: url) {
                        Label(a.name, systemImage: "doc").font(.subheadline).lineLimit(1)
                    }
                    .foregroundStyle(mine ? .white : accent)
                }
            }
            if !message.content.isEmpty {
                Text(Self.rich(message.content))
                    .font(.body)
                    .foregroundStyle(mine ? .white : .primary)
                    .tint(mine ? .white : accent)
                    .textSelection(.enabled)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 9)
        .background(mine ? accent : Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18))
    }

    /// Replies may use **bold**, _italic_ and links.
    static func rich(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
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
