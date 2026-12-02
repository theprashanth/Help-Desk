import SwiftUI
import UIKit
import Combine

/// When a teammate replies while the Messenger is closed, a card slides up at the bottom of whatever screen of
/// the app is showing ("R  Hi there! Thanks for… / Rishi • Just now"). Tapping it opens the conversation.
@MainActor
final class InAppBanner {
    private let store: MessengerStore
    private var window: UIWindow?
    private var hideTask: Task<Void, Never>?
    private var cancellable: AnyCancellable?

    init(store: MessengerStore) {
        self.store = store
        cancellable = store.$banner.compactMap { $0 }.receive(on: DispatchQueue.main).sink { [weak self] msg in
            self?.show(msg)
        }
    }

    private func show(_ msg: HDMessage) {
        store.banner = nil
        guard !store.messengerVisible,
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive })
        else { return }
        hide()
        let theme = Theme(store.workspace, store.localizer)
        let view = BannerCard(message: msg, api: store.api, accent: theme.accent, l: store.localizer,
                              onTap: { [weak self] in
                                  self?.hide()
                                  self?.store.openRequest = msg.conversationId
                                  HelpDesk.present()
                              },
                              onDismiss: { [weak self] in self?.hide() })
        let host = UIHostingController(rootView: view)
        host.view.backgroundColor = .clear
        // A window only as big as the card, at the bottom: taps on the card reach it, the rest of the app stays usable
        let w = UIWindow(windowScene: scene)
        let bounds = scene.screen.bounds
        let bottomInset = scene.windows.first { $0.windowLevel == .normal }?.safeAreaInsets.bottom ?? 0
        let height: CGFloat = 150 + bottomInset
        w.frame = CGRect(x: 0, y: bounds.height - height, width: bounds.width, height: height)
        w.windowLevel = .alert
        w.backgroundColor = .clear
        w.rootViewController = host
        w.isHidden = false
        window = w
        hideTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 12_000_000_000)
            if !Task.isCancelled { self?.hide() }
        }
    }

    func hide() {
        hideTask?.cancel()
        guard let w = window else { return }
        w.isHidden = true
        window = nil
        // Hand the keyboard and taps back to the app's own window
        w.windowScene?.windows.first { $0.windowLevel == .normal && !$0.isHidden }?.makeKey()
    }
}

private struct BannerCard: View {
    let message: HDMessage
    let api: APIClient
    let accent: Color
    let l: Localizer
    let onTap: () -> Void
    let onDismiss: () -> Void
    @State private var shown = false

    var body: some View {
        VStack {
            Spacer()
            if shown {
                Button(action: onTap) {
                    HStack(alignment: .top, spacing: 12) {
                        Avatar(name: message.sender.name, url: api.absolute(message.sender.avatar), size: 40, tint: accent)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(message.content.isEmpty ? "📎" : message.content)
                                .font(.body).foregroundStyle(Color(white: 0.07)).lineLimit(2).multilineTextAlignment(.leading)
                            Text("\(message.sender.name) • \(timeLabel(message.date, l))").font(.subheadline).foregroundStyle(Color(white: 0.55))
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(16)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 18))
                    .shadow(color: .black.opacity(0.18), radius: 16, y: 6)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16).padding(.bottom, 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .gesture(DragGesture().onEnded { if $0.translation.height > 20 { onDismiss() } })
            }
        }
        .onAppear { withAnimation(.spring(duration: 0.35)) { shown = true } }
    }
}
