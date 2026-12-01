import Foundation

/// An error from the help desk server, with its message (shown to the customer where it helps).
public struct HelpDeskError: LocalizedError, Sendable {
    public let status: Int
    public let message: String
    public var errorDescription: String? { message }
}

/// The Messenger's public API: every request names the app (X-Workspace-Id) and this person (X-Customer-Id).
final class APIClient: @unchecked Sendable {
    let server: URL
    let appId: String
    private let lock = NSLock()
    private var _customerId: String?
    /// This person's contact id (sent as X-Customer-Id). Safe to read and set from any thread.
    var customerId: String? {
        get { lock.lock(); defer { lock.unlock() }; return _customerId }
        set { lock.lock(); _customerId = newValue; lock.unlock() }
    }
    private let session: URLSession
    private let decoder = JSONDecoder()

    init(server: URL, appId: String, customerId: String?) {
        self.server = server
        self.appId = appId
        self._customerId = customerId
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.httpAdditionalHeaders = ["User-Agent": "HelpDesk-iOS/\(HelpDesk.sdkVersion)"]
        self.session = URLSession(configuration: config)
    }

    private func request(_ path: String, method: String = "GET", body: Encodable? = nil) throws -> URLRequest {
        guard let url = URL(string: path, relativeTo: server) else { throw HelpDeskError(status: 0, message: "Bad address \(path)") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(appId, forHTTPHeaderField: "X-Workspace-Id")
        if let id = customerId { req.setValue(id, forHTTPHeaderField: "X-Customer-Id") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(AnyEncodable(body))
        }
        return req
    }

    private func send(_ req: URLRequest) async throws -> Data {
        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONDecoder().decode([String: JSONValue].self, from: data))?["error"]?.stringValue
            throw HelpDeskError(status: status, message: message ?? "Something went wrong (\(status))")
        }
        return data
    }

    func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
        try decoder.decode(T.self, from: try await send(request(path)))
    }

    func post<T: Decodable>(_ path: String, _ body: Encodable, method: String = "POST", as: T.Type = T.self) async throws -> T {
        try decoder.decode(T.self, from: try await send(request(path, method: method, body: body)))
    }

    func postIgnoringResult(_ path: String, _ body: Encodable, method: String = "POST") async throws {
        _ = try await send(request(path, method: method, body: body))
    }

    /// POST /api/attachments/upload (multipart field "file").
    func upload(data: Data, filename: String, mimeType: String) async throws -> HDAttachment {
        var req = try request("/api/attachments/upload", method: "POST")
        let boundary = "HelpDesk-\(UUID().uuidString)"
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        var body = Data()
        let safeName = filename.replacingOccurrences(of: "\"", with: "")
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safeName)\"\r\nContent-Type: \(mimeType)\r\n\r\n".data(using: .utf8)!)
        body.append(data)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body
        return try decoder.decode(HDAttachment.self, from: try await send(req))
    }

    /// A full address for a server path such as /uploads/x.png (images, avatars).
    func absolute(_ path: String?) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        return URL(string: path, relativeTo: server)?.absoluteURL
    }
}

/// Lets `[String: Any]`-like bodies built from Encodable values be sent as JSON.
struct AnyEncodable: Encodable {
    let value: Encodable
    init(_ value: Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}
