import SwiftUI
import UIKit
import ImageIO
import Speech
import AVFoundation

// MARK: - Pictures that may be GIFs

/// Downloaded pictures, GIFs decoded with all their frames (SwiftUI's AsyncImage shows only the first).
@MainActor
final class ImageLoader {
    static let shared = ImageLoader()
    private let cache = NSCache<NSURL, UIImage>()
    private var inFlight: [URL: Task<UIImage?, Never>] = [:]

    func cached(_ url: URL) -> UIImage? { cache.object(forKey: url as NSURL) }

    func load(_ url: URL) async -> UIImage? {
        if let hit = cached(url) { return hit }
        if let running = inFlight[url] { return await running.value }
        let task = Task<UIImage?, Never> {
            let file = Self.diskFile(url)
            if let (data, response) = try? await URLSession.shared.data(from: url),
               ((response as? HTTPURLResponse)?.statusCode ?? 200) < 300 {
                // Kept on disk too, so logos and photos still show when the server can't be reached
                if let file { Task.detached(priority: .utility) { try? data.write(to: file, options: .atomic) } }
                return await Task.detached(priority: .userInitiated) { Self.decode(data) }.value
            }
            guard let file, let data = try? Data(contentsOf: file) else { return nil }
            return await Task.detached(priority: .userInitiated) { Self.decode(data) }.value
        }
        inFlight[url] = task
        let image = await task.value
        inFlight[url] = nil
        if let image { cache.setObject(image, forKey: url as NSURL) }
        return image
    }

    /// Where a downloaded picture is kept on disk (Caches/HelpDesk/images), by a hash of its address.
    nonisolated static func diskFile(_ url: URL) -> URL? {
        guard let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("HelpDesk/images", isDirectory: true) else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // FNV-1a: stable across launches (Swift's hashValue isn't)
        var h: UInt64 = 0xcbf29ce484222325
        for b in url.absoluteString.utf8 { h = (h ^ UInt64(b)) &* 0x100000001b3 }
        return dir.appendingPathComponent(String(h, radix: 16))
    }

    /// Every frame of an animated GIF (with its timing), or the still picture.
    nonisolated static func decode(_ data: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return UIImage(data: data) }
        let count = CGImageSourceGetCount(source)
        guard count > 1 else { return UIImage(data: data) }
        var frames: [UIImage] = []
        var total = 0.0
        for i in 0..<min(count, 300) {
            guard let cg = CGImageSourceCreateImageAtIndex(source, i, nil) else { continue }
            let props = CGImageSourceCopyPropertiesAtIndex(source, i, nil) as? [CFString: Any]
            let gif = props?[kCGImagePropertyGIFDictionary] as? [CFString: Any]
            let delay = (gif?[kCGImagePropertyGIFUnclampedDelayTime] as? Double) ?? (gif?[kCGImagePropertyGIFDelayTime] as? Double) ?? 0.1
            total += delay < 0.02 ? 0.1 : delay // browsers treat tiny delays as 0.1s
            frames.append(UIImage(cgImage: cg))
        }
        return frames.isEmpty ? UIImage(data: data) : UIImage.animatedImage(with: frames, duration: total)
    }
}

/// A remote picture that keeps its proportions and plays when it's a GIF.
struct RemoteImage: View {
    let url: URL
    var placeholderSize = CGSize(width: 160, height: 120)
    /// Fill the frame it's given, cropping (GIF picker tiles); otherwise keep the whole picture.
    var fill = false
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image, fill {
                AnimatedImage(image: image, fill: true)
            } else if let image {
                AnimatedImage(image: image).aspectRatio(image.size, contentMode: .fit)
            } else if failed {
                Image(systemName: "photo").font(.title).foregroundStyle(.tertiary)
                    .frame(width: placeholderSize.width, height: placeholderSize.height)
            } else {
                ProgressView().frame(width: placeholderSize.width, height: placeholderSize.height)
            }
        }
        .task(id: url) {
            if let hit = ImageLoader.shared.cached(url) { image = hit; return }
            image = await ImageLoader.shared.load(url)
            failed = image == nil
            // It just grew from a spinner to the picture: an open chat may need to scroll to stay at the bottom
            if image != nil { NotificationCenter.default.post(name: .helpDeskImageLoaded, object: nil) }
        }
    }
}

/// UIImageView: plays animated images; sized by SwiftUI rather than by the picture.
private struct AnimatedImage: UIViewRepresentable {
    let image: UIImage
    var fill = false
    func makeUIView(context: Context) -> UIImageView {
        let v = UIImageView()
        v.contentMode = fill ? .scaleAspectFill : .scaleAspectFit
        v.clipsToBounds = true
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        v.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        v.setContentHuggingPriority(.defaultLow, for: .horizontal)
        v.setContentHuggingPriority(.defaultLow, for: .vertical)
        return v
    }
    func updateUIView(_ v: UIImageView, context: Context) {
        if v.image !== image { v.image = image }
        if image.images != nil && !v.isAnimating { v.startAnimating() }
    }
}

extension Notification.Name {
    static let helpDeskImageLoaded = Notification.Name("HelpDeskImageLoaded")
}

// MARK: - Mic (speech to text)

/// Speech to text into the message box, in the device's language. The words appear as they're heard; the
/// person can edit them before sending (like the website Messenger's mic).
///
/// Needs `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in the app's Info.plist; without
/// them the mic button stays hidden (iOS would otherwise stop the app when asking).
@MainActor
final class Dictation: ObservableObject {
    @Published private(set) var listening = false
    /// "micBlocked" or "micFailed" (string keys), shown under the composer.
    @Published var errorKey: String?

    static var available: Bool {
        let info = Bundle.main.infoDictionary ?? [:]
        return info["NSMicrophoneUsageDescription"] != nil && info["NSSpeechRecognitionUsageDescription"] != nil
            && SFSpeechRecognizer() != nil
    }

    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var heard = false
    /// Bumped on cancel, so words still on their way from an earlier go are dropped.
    private var generation = 0
    /// Called with everything heard so far in this go.
    var onText: ((String) -> Void)?

    func toggle() {
        if listening { stop() } else { Task { await start() } }
    }

    func start() async {
        errorKey = nil
        guard await Self.allowed() else { errorKey = "micBlocked"; return }
        guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
            errorKey = "micFailed"; return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.shouldReportPartialResults = true
            request = req
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0 else { errorKey = "micFailed"; return }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in req.append(buffer) }
            engine.prepare()
            try engine.start()
            heard = false
            listening = true
            let gen = generation
            task = recognizer.recognitionTask(with: req) { [weak self] result, error in
                let text = result?.bestTranscription.formattedString
                let final = result?.isFinal == true
                Task { @MainActor in
                    guard let self, self.generation == gen else { return }
                    if let text, !text.isEmpty { self.heard = true; self.onText?(text) }
                    if final || error != nil {
                        if error != nil && !self.heard { self.errorKey = "micFailed" }
                        self.finish()
                    }
                }
            }
        } catch {
            errorKey = "micFailed"
            finish()
        }
    }

    /// Done talking: keep what was heard.
    func stop() {
        guard listening else { return }
        request?.endAudio()
        finish(keepTask: true)
    }

    /// Sent or left: stop and drop any late words.
    func cancel() {
        generation += 1
        task?.cancel()
        finish()
        errorKey = nil
    }

    private func finish(keepTask: Bool = false) {
        if engine.isRunning { engine.stop() }
        engine.inputNode.removeTap(onBus: 0)
        if !keepTask { task = nil; request = nil }
        listening = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private static func allowed() async -> Bool {
        let speech: Bool = await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        guard speech else { return false }
        return await withCheckedContinuation { c in
            AVAudioSession.sharedInstance().requestRecordPermission { c.resume(returning: $0) }
        }
    }
}

// MARK: - GIF picker

/// Composer › GIF: search GIPHY (through the help desk) and tap one to send it.
struct GifPicker: View {
    @ObservedObject var store: MessengerStore
    let onPick: (HDGif) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var gifs: [HDGif] = []
    @State private var loading = true

    var body: some View {
        let l = store.localizer
        NavigationStack {
            ScrollView {
                if !loading && gifs.isEmpty {
                    Text(l.t("noGifs")).foregroundStyle(.secondary).padding(.top, 40)
                }
                // Two columns of whole GIFs, each at its own shape (nothing cropped)
                HStack(alignment: .top, spacing: 6) {
                    ForEach(0..<2, id: \.self) { col in
                        LazyVStack(spacing: 6) {
                            ForEach(Array(gifs.enumerated()).filter { $0.offset % 2 == col }.map(\.element)) { g in
                                Button { onPick(g); dismiss() } label: {
                                    // The tile has the GIF's shape from the start, so the grid doesn't jump as GIFs load
                                    Color(uiColor: .secondarySystemBackground)
                                        .aspectRatio(g.ratio, contentMode: .fit)
                                        .overlay {
                                            if let url = URL(string: g.preview) {
                                                RemoteImage(url: url, placeholderSize: CGSize(width: 40, height: 40), fill: true)
                                            }
                                        }
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(g.title)
                            }
                        }
                    }
                }
                .padding(.horizontal, 12)
                if !gifs.isEmpty {
                    Text("Powered by GIPHY").font(.caption2).foregroundStyle(.tertiary).padding(.vertical, 8)
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: l.t("searchGifs"))
            .navigationTitle(l.t("gif"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close") } }
            .task(id: query) {
                if !query.isEmpty { try? await Task.sleep(nanoseconds: 350_000_000) }
                guard !Task.isCancelled else { return }
                loading = true
                gifs = await store.searchGifs(query) ?? []
                loading = false
            }
        }
        .presentationDetents([.medium, .large])
    }
}


/// A logo or photo from the server, kept on disk (shows offline); `placeholder` until it loads or if it can't.
struct CachedImage<Placeholder: View>: View {
    let url: URL
    var fill = true
    @ViewBuilder var placeholder: () -> Placeholder
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit)
            } else {
                placeholder()
            }
        }
        .task(id: url) {
            if let hit = ImageLoader.shared.cached(url) { image = hit; return }
            image = await ImageLoader.shared.load(url)
        }
    }
}
