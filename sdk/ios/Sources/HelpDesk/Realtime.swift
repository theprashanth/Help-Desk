import Foundation

/// A minimal Socket.IO v4 client (Engine.IO v4 over a WebSocket), enough for the Messenger:
/// join the customer's room, receive events, send typing. Reconnects by itself with back-off.
/// Using URLSessionWebSocketTask keeps the SDK free of third-party dependencies.
final class Realtime: NSObject, @unchecked Sendable, URLSessionWebSocketDelegate {
    typealias Handler = @Sendable (String, JSONValue, Data) -> Void

    private let url: URL
    private let onEvent: Handler
    private let onConnect: @Sendable () -> Void
    /// The live connection dropped (called once per drop, not on every reconnect attempt)
    var onDisconnect: (@Sendable () -> Void)?
    private var task: URLSessionWebSocketTask?
    private var session: URLSession?
    private var stopped = true
    private var attempt = 0
    private let queue = DispatchQueue(label: "helpdesk.realtime")

    init(server: URL, onConnect: @escaping @Sendable () -> Void, onEvent: @escaping Handler) {
        var c = URLComponents(url: server, resolvingAgainstBaseURL: false)!
        c.scheme = (c.scheme == "https") ? "wss" : "ws"
        c.path = "/socket.io/"
        c.queryItems = [URLQueryItem(name: "EIO", value: "4"), URLQueryItem(name: "transport", value: "websocket")]
        self.url = c.url!
        self.onConnect = onConnect
        self.onEvent = onEvent
    }

    func start() {
        queue.async {
            guard self.stopped else { return }
            self.stopped = false
            self.open()
        }
    }

    func stop() {
        queue.async {
            self.stopped = true
            self.task?.cancel(with: .normalClosure, reason: nil)
            self.task = nil
            self.session?.invalidateAndCancel()
            self.session = nil
        }
    }

    /// Emit a Socket.IO event, e.g. emit("customer:typing", ["conversationId": id]).
    func emit(_ event: String, _ payload: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: [event, payload]),
              let json = String(data: data, encoding: .utf8) else { return }
        queue.async { self.task?.send(.string("42" + json)) { _ in } }
    }

    // MARK: - Connection

    private func open() {
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        self.session = session
        let task = session.webSocketTask(with: url)
        self.task = task
        task.resume()
        receive(on: task)
    }

    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(.string(let text)):
                self.queue.async { self.handle(text, on: task) }
                self.receive(on: task)
            case .success:
                self.receive(on: task)
            case .failure:
                self.queue.async { self.scheduleReconnect(from: task) }
            }
        }
    }

    private func handle(_ text: String, on task: URLSessionWebSocketTask) {
        guard let kind = text.first else { return }
        switch kind {
        case "0": task.send(.string("40")) { _ in }              // Engine.IO open → connect to namespace "/"
        case "2": task.send(.string("3")) { _ in }               // ping → pong
        case "4":
            let packet = text.dropFirst()
            if packet.hasPrefix("0") {                           // connected to "/"
                attempt = 0
                onConnect()
            } else if packet.hasPrefix("2") {                    // event: 42["name", data]
                let body = Data(packet.dropFirst().drop(while: { $0.isNumber }).utf8)
                guard let array = try? JSONDecoder().decode([JSONValue].self, from: body),
                      case .string(let name)? = array.first else { return }
                let payload = array.count > 1 ? array[1] : .null
                let raw = array.count > 1 ? ((try? JSONEncoder().encode(array[1])) ?? Data()) : Data()
                onEvent(name, payload, raw)
            }
        default: break
        }
    }

    private func scheduleReconnect(from task: URLSessionWebSocketTask) {
        guard !stopped, task === self.task else { return }
        self.task = nil
        session?.invalidateAndCancel()
        session = nil
        attempt += 1
        if attempt == 1 { onDisconnect?() }
        let delay = min(30.0, pow(2.0, Double(min(attempt, 5))) * 0.5)
        queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, !self.stopped, self.task == nil else { return }
            self.open()
        }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        queue.async { self.scheduleReconnect(from: webSocketTask) }
    }
}
