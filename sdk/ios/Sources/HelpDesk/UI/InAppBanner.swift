import SwiftUI
import UIKit
import Combine

/// What shows over the host app while the Messenger is closed:
///  - a card at the bottom for a teammate's new reply ("R  Hi there! Thanks for… / Rishi • Just now"), or for a
///    proactive chat message (Settings › Proactive messages). Tapping opens the conversation / starts one.
///  - a proactive banner across the top, with an optional button.
///  - a proactive carousel, full screen.
/// Each lives in a small window of its own, so the rest of the app stays usable.
@MainActor
final class InAppBanner {
    private let store: MessengerStore
    private var bottom: UIWindow?
    private var top: UIWindow?
    private var hideTask: Task<Void, Never>?
    private var bottomIsOutbound = false
    /// A teammate's reply still waiting to be seen: stays until it's opened or swiped away.
    private var waitingReply: HDMessage?
    private weak var carouselHost: UIViewController?
    private weak var surveyHost: UIViewController?
    private var bag = Set<AnyCancellable>()

    init(store: MessengerStore) {
        self.store = store
        store.$banner.compactMap { $0 }.receive(on: DispatchQueue.main)
            .sink { [weak self] msg in self?.showReply(msg) }.store(in: &bag)
        store.$outboundChat.receive(on: DispatchQueue.main)
            .sink { [weak self] chat in self?.showOutboundChat(chat) }.store(in: &bag)
        store.$outboundBanner.receive(on: DispatchQueue.main)
            .sink { [weak self] b in self?.showTopBanner(b) }.store(in: &bag)
        store.$carousel.compactMap { $0 }.receive(on: DispatchQueue.main)
            .sink { [weak self] c in self?.showCarousel(c) }.store(in: &bag)
        store.$survey.compactMap { $0 }.receive(on: DispatchQueue.main)
            .sink { [weak self] s in self?.showSurvey(s) }.store(in: &bag)
        // The Messenger opened: nothing over it. Closed: bring back what's still waiting.
        store.$messengerVisible.removeDuplicates().dropFirst().receive(on: DispatchQueue.main)
            .sink { [weak self] visible in
                guard let self else { return }
                if visible { self.waitingReply = nil; self.hide(); self.hideTop() } // the reply is seen in the Messenger
                else {
                    // Let the sheet finish closing first
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.showWaiting() }
                }
            }.store(in: &bag)
        // HelpDesk.setInAppMessageVisibility: hidden on some screens, back when the app shows them again
        HelpDesk.inAppVisible.removeDuplicates().dropFirst().receive(on: DispatchQueue.main)
            .sink { [weak self] visible in
                guard let self else { return }
                if visible { self.showWaiting() } else { self.hide(); self.hideTop() }
            }.store(in: &bag)
        // Back from the background with nothing new: show what's waiting once the app is active
        NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification).receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.showWaiting()
            }.store(in: &bag)
    }

    /// Bring back what's still waiting (after the Messenger or a carousel closes).
    private func showWaiting() {
        if bottom == nil { if let r = waitingReply { showReply(r) } else { showOutboundChat(store.outboundChat) } }
        if top == nil { showTopBanner(store.outboundBanner) }
        if let c = store.carousel { showCarousel(c) }
        if let s = store.survey { showSurvey(s) }
    }

    private var activeScene: UIWindowScene? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
    }

    // MARK: Bottom card

    private func showReply(_ msg: HDMessage) {
        store.banner = nil
        guard !store.messengerVisible else { return }
        waitingReply = msg
        guard HelpDesk.inAppVisible.value else { return }
        let theme = Theme(store.workspace, store.localizer)
        let card = BannerCard(name: msg.sender.name, avatar: msg.sender.avatar, text: msg.content.isEmpty ? "📎" : msg.content,
                              detail: "\(msg.sender.name) • \(timeLabel(msg.date, store.localizer))",
                              api: store.api, accent: theme.accent, showsClose: false,
                              onTap: { [weak self] in
                                  self?.waitingReply = nil
                                  self?.hide()
                                  self?.store.openRequest = msg.conversationId
                                  HelpDesk.present()
                              },
                              onDismiss: { [weak self] in
                                  // Swiped away: a proactive message that was waiting under it comes back
                                  guard let self else { return }
                                  self.waitingReply = nil
                                  self.hide()
                                  DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.showOutboundChat(self.store.outboundChat) }
                              })
        guard presentBottom(card) else { return }
        bottomIsOutbound = false
    }

    /// A proactive chat message stays until it's opened or dismissed (no timer).
    private func showOutboundChat(_ chat: HDOutbound?) {
        guard let chat else { if bottomIsOutbound { hide() }; return }
        guard !store.messengerVisible, HelpDesk.inAppVisible.value, waitingReply == nil, bottom == nil || bottomIsOutbound else { return }
        let theme = Theme(store.workspace, store.localizer)
        let name = chat.sender?.name ?? theme.brandName
        let card = BannerCard(name: name, avatar: chat.sender?.avatar, text: chat.body, detail: name,
                              api: store.api, accent: theme.accent, showsClose: true,
                              onTap: { [weak self] in
                                  self?.hide()
                                  self?.store.openOutboundChat()
                                  HelpDesk.present()
                              },
                              onDismiss: { [weak self] in
                                  guard let self else { return }
                                  self.hide()
                                  self.store.outboundEvent(chat.id, "dismissed")
                                  self.store.outboundChat = nil
                              })
        if presentBottom(card) { bottomIsOutbound = true }
    }

    @discardableResult
    private func presentBottom(_ card: BannerCard) -> Bool {
        // Not over a survey: it comes back when the survey closes
        guard surveyHost == nil, let scene = activeScene else { return false }
        hide()
        let host = UIHostingController(rootView: card)
        host.view.backgroundColor = .clear
        // A window only as big as the card, at the bottom: taps on the card reach it, the rest of the app stays usable
        let w = UIWindow(windowScene: scene)
        let bounds = scene.screen.bounds
        let bottomInset = scene.windows.first { $0.windowLevel == .normal }?.safeAreaInsets.bottom ?? 0
        let height: CGFloat = 170 + bottomInset
        w.frame = CGRect(x: 0, y: bounds.height - height, width: bounds.width, height: height)
        w.windowLevel = .alert
        w.backgroundColor = .clear
        w.rootViewController = host
        w.isHidden = false
        bottom = w
        return true
    }

    func hide() {
        hideTask?.cancel()
        bottomIsOutbound = false
        guard let w = bottom else { return }
        w.isHidden = true
        bottom = nil
        // Hand the keyboard and taps back to the app's own window
        w.windowScene?.windows.first { $0.windowLevel == .normal && !$0.isHidden }?.makeKey()
    }

    // MARK: Top banner

    private func showTopBanner(_ banner: HDOutbound?) {
        guard let banner else { hideTop(); return }
        guard !store.messengerVisible, HelpDesk.inAppVisible.value, top == nil, let scene = activeScene else { return }
        let theme = Theme(store.workspace, store.localizer)
        let view = TopBannerView(banner: banner, accent: theme.accent,
                                 onLink: { [weak self] url in
                                     self?.store.outboundEvent(banner.id, "opened")
                                     UIApplication.shared.open(url)
                                 },
                                 onDismiss: { [weak self] in
                                     guard let self else { return }
                                     self.store.outboundEvent(banner.id, "dismissed")
                                     self.store.outboundBanner = nil
                                     self.hideTop()
                                 })
        let host = UIHostingController(rootView: view)
        host.view.backgroundColor = .clear
        let w = UIWindow(windowScene: scene)
        let topInset = scene.windows.first { $0.windowLevel == .normal }?.safeAreaInsets.top ?? 0
        w.frame = CGRect(x: 0, y: 0, width: scene.screen.bounds.width, height: topInset + 110)
        w.windowLevel = .alert
        w.backgroundColor = .clear
        w.rootViewController = host
        w.isHidden = false
        top = w
    }

    private func hideTop() {
        guard let w = top else { return }
        w.isHidden = true
        top = nil
        w.windowScene?.windows.first { $0.windowLevel == .normal && !$0.isHidden }?.makeKey()
    }

    // MARK: Carousel

    private func showCarousel(_ carousel: HDOutbound) {
        guard !store.messengerVisible, HelpDesk.inAppVisible.value, carouselHost == nil, surveyHost == nil, activeScene != nil,
              let presenter = HelpDesk.topViewController() else { return }
        let theme = Theme(store.workspace, store.localizer)
        var host: UIViewController?
        let finish: (String) -> Void = { [weak self] event in
            self?.store.outboundEvent(carousel.id, event)
            self?.store.carousel = nil
            host?.dismiss(animated: true) { self?.showWaiting() }
        }
        let view = CarouselView(carousel: carousel, api: store.api, accent: theme.accent, l: store.localizer,
                                onFinish: { finish("opened") },
                                onClose: { finish("dismissed") },
                                onLink: { url in finish("opened"); UIApplication.shared.open(url) })
        let h = UIHostingController(rootView: view)
        h.modalPresentationStyle = .fullScreen
        h.modalTransitionStyle = .coverVertical
        host = h
        carouselHost = h
        hide(); hideTop()
        presenter.present(h, animated: true)
    }

    // MARK: Survey

    /// A card over a dimmed app; one at a time, never over a carousel or the Messenger.
    private func showSurvey(_ survey: HDOutbound) {
        guard !store.messengerVisible, HelpDesk.inAppVisible.value, surveyHost == nil, carouselHost == nil, activeScene != nil,
              let presenter = HelpDesk.topViewController() else { return }
        let theme = Theme(store.workspace, store.localizer)
        var host: UIViewController?
        var answered = false
        let view = SurveyView(survey: survey, accent: theme.accent, l: store.localizer,
                              onAnswer: { [weak self] answers, done in
                                  answered = true
                                  self?.store.sendSurveyAnswers(survey.id, answers, done: done)
                              },
                              onClose: { [weak self] _ in
                                  // Closed before answering anything: it doesn't come back
                                  if !answered { self?.store.outboundEvent(survey.id, "dismissed") }
                                  self?.store.survey = nil
                                  host?.dismiss(animated: false) { self?.showWaiting() }
                              })
        let h = UIHostingController(rootView: view)
        h.view.backgroundColor = .clear
        h.modalPresentationStyle = .overFullScreen
        h.modalTransitionStyle = .crossDissolve
        host = h
        surveyHost = h
        hide(); hideTop()
        presenter.present(h, animated: false)
    }
}

// MARK: - Views

private struct BannerCard: View {
    let name: String
    let avatar: String?
    let text: String
    let detail: String
    let api: APIClient
    let accent: Color
    let showsClose: Bool
    let onTap: () -> Void
    let onDismiss: () -> Void
    @State private var shown = false

    var body: some View {
        VStack {
            Spacer()
            if shown {
                Button(action: onTap) {
                    // Sized like Intercom's (measured on an iPhone 17): 32pt avatar, 15pt text on up to two lines, 14pt grey name and time
                    HStack(alignment: .top, spacing: 8) {
                        // Neutral grey with a dark letter (like Intercom), whatever the brand colour
                        Avatar(name: name, url: api.absolute(avatar), size: 32, tint: Color(white: 0.24))
                        VStack(alignment: .leading, spacing: 5) {
                            // One flowing preview: line breaks become spaces, two lines at most
                            Text(MessageRow.rich(text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                                                    .trimmingCharacters(in: .whitespaces)))
                                .font(.system(size: 15)).foregroundStyle(Color(white: 0.07)).lineLimit(2).multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true) // wrap onto the second line instead of cutting at one
                            Text(detail).font(.system(size: 14)).foregroundStyle(Color(white: 0.6))
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 12)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 13))
                    .shadow(color: .black.opacity(0.18), radius: 16, y: 6)
                }
                .buttonStyle(.plain)
                .overlay(alignment: .topTrailing) {
                    if showsClose {
                        Button(action: onDismiss) {
                            Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                                .frame(width: 24, height: 24).background(Color(white: 0.25), in: Circle())
                        }
                        .accessibilityLabel("Dismiss")
                        .offset(x: 6, y: -8)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .gesture(DragGesture().onEnded { if $0.translation.height > 20 { onDismiss() } })
            }
        }
        .onAppear { withAnimation(.spring(duration: 0.35)) { shown = true } }
    }
}

/// A proactive banner: neutral (white) or in the brand colour, with an optional button.
private struct TopBannerView: View {
    let banner: HDOutbound
    let accent: Color
    let onLink: (URL) -> Void
    let onDismiss: () -> Void
    @State private var shown = false

    private var promo: Bool { banner.bannerStyle == "promo" }
    private var fg: Color { promo ? (UIColor(accent).isLight ? .black : .white) : Color(white: 0.1) }

    var body: some View {
        VStack {
            if shown {
                HStack(alignment: .center, spacing: 12) {
                    Text(MessageRow.rich(banner.body)).font(.subheadline).foregroundStyle(fg).tint(fg)
                        .lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
                    if let link = banner.link, let url = URL(string: link.url) {
                        Button(link.label) { onLink(url) }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(fg).underline()
                    }
                    Button(action: onDismiss) { Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(fg.opacity(0.7)) }
                        .accessibilityLabel("Dismiss banner")
                }
                .padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 12)
                .background(promo ? accent : Color.white, in: RoundedRectangle(cornerRadius: 14))
                .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                .padding(.horizontal, 12)
                .transition(.move(edge: .top).combined(with: .opacity))
                .gesture(DragGesture().onEnded { if $0.translation.height < -20 { onDismiss() } })
            }
            Spacer()
        }
        .onAppear { withAnimation(.spring(duration: 0.35)) { shown = true } }
    }
}

/// Full-screen cards, swiped or stepped through with the button; the last one's button finishes.
struct CarouselView: View {
    let carousel: HDOutbound
    let api: APIClient
    let accent: Color
    let l: Localizer
    let onFinish: () -> Void
    let onClose: () -> Void
    let onLink: (URL) -> Void
    @State private var page = 0

    private var screens: [HDCarouselScreen] { carousel.screens ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(.primary)
                        .frame(width: 40, height: 40).background(Color(uiColor: .secondarySystemBackground), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }
            .padding(.horizontal, 16).padding(.top, 8)
            TabView(selection: $page) {
                ForEach(Array(screens.enumerated()), id: \.offset) { i, s in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            if let url = api.absolute(s.imageUrl) {
                                RemoteImage(url: url).frame(maxWidth: .infinity).frame(maxHeight: 320)
                                    .clipShape(RoundedRectangle(cornerRadius: 18))
                            }
                            Text(s.title).font(.system(size: 28, weight: .bold))
                            if !s.body.isEmpty {
                                Text(MessageRow.rich(s.body)).font(.system(size: 17)).foregroundStyle(.secondary).tint(accent)
                            }
                        }
                        .padding(.horizontal, 24).padding(.top, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            HStack {
                HStack(spacing: 6) {
                    ForEach(0..<screens.count, id: \.self) { i in
                        Circle().fill(i == page ? Color.primary : Color(uiColor: .tertiaryLabel)).frame(width: 7, height: 7)
                    }
                }
                .accessibilityHidden(true)
                Spacer()
                let s = screens.indices.contains(page) ? screens[page] : nil
                let last = page >= screens.count - 1
                Button {
                    if let link = s?.button?.url.flatMap(URL.init(string:)) { onLink(link) }
                    else if last { onFinish() }
                    else { withAnimation { page += 1 } }
                } label: {
                    Text(s?.button?.label ?? (last ? l.t("done") : l.t("next")))
                        .font(.headline).foregroundStyle(UIColor(accent).isLight ? .black : .white)
                        .padding(.horizontal, 26).padding(.vertical, 14)
                        .background(accent, in: Capsule())
                }
            }
            .padding(.horizontal, 24).padding(.vertical, 20)
        }
        .background(Color(uiColor: .systemBackground))
    }
}
