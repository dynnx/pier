import Foundation
import Network

/// Another Pier by its address at home, for when nothing on the network announces it. One copy for the remote and the cast list.
@MainActor
enum HarborAddress {
    /// What a Pier says about itself at /remote/v1/info. Asking shows nothing over there.
    struct Info: Equatable, Sendable {
        var app: String
        var id: String
        var name: String
        var kind: String?
    }

    enum Failure: Error, Equatable {
        case notHome, silent(String)

        var words: String {
            switch self {
            case .notHome: "Type the address Pier shows on the other device, like 192.168.1.5:8787."
            case .silent(let place): "Pier isn't answering at \(place). Check the address, and that this \(CastHere.name) is on the same Wi-Fi."
            }
        }
    }

    /// Only an address at home: a token goes there without encryption.
    static func home(_ text: String) -> (host: String, port: Int)? {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if text.hasPrefix("http://") { text.removeFirst(7) }
        text = String(text.prefix { $0 != "/" })
        let parts = text.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard let host = parts.first, !host.isEmpty, parts.count <= 2,
              host.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-") }) else { return nil }
        guard let port = parts.count == 2 ? Int(parts[1]) : 8787, (1...65535).contains(port) else { return nil }
        let numbers = host.split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
        if host.allSatisfy({ $0.isNumber || $0 == "." }) {
            guard numbers.count == 4, let a = numbers[0], let b = numbers[1], numbers[2] != nil, numbers[3] != nil else { return nil }
            let isHome = a == 10 || a == 127 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168) || (a == 169 && b == 254)
            return isHome ? (host, port) : nil
        }
        let isLocalName = !host.contains(".") || [".local", ".lan", ".home", ".home.arpa"].contains { host.hasSuffix($0) }
        return isLocalName ? (host, port) : nil
    }

    /// Who answers at a typed address.
    static func find(_ text: String, ask: (String, Int) async -> Info? = { await info($0, $1, wait: 6) }) async -> Result<HarborPlace, Failure> {
        guard let place = home(text) else { return .failure(.notHome) }
        guard let port = NWEndpoint.Port(rawValue: UInt16(place.port)),
              let at = await resolve(.hostPort(host: NWEndpoint.Host(place.host), port: port)),
              let info = await ask(at.host, at.port) else { return .failure(.silent("\(place.host):\(place.port)")) }
        return .success(HarborPlace(id: info.id, name: info.name, kind: info.kind, host: at.host, port: at.port))
    }

    static func info(_ host: String, _ port: Int, wait: Double = 3) async -> Info? {
        guard let url = URL(string: "http://\(host):\(port)/remote/v1/info"),
              let (data, response) = try? await session.data(for: URLRequest(url: url, timeoutInterval: wait)),
              (response as? HTTPURLResponse)?.statusCode == 200, data.count < 20_000,
              let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              // An iPhone calls itself "Harbor", every other Pier "HarborTV".
              let app = body["app"] as? String, app == "HarborTV" || app == "Harbor",
              let id = body["id"] as? String, !id.isEmpty else { return nil }
        let name = (body["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return Info(app: app, id: id, name: name.isEmpty ? "Pier" : String(name.prefix(60)), kind: body["kind"] as? String)
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        config.urlCache = nil
        config.timeoutIntervalForResource = 8
        return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }()

    /// A Harbor never redirects; following one would lead somewhere else.
    final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    /// Opens a connection just to learn which address and port a Bonjour service or a name lives at.
    static func resolve(_ endpoint: NWEndpoint) async -> (host: String, port: Int)? {
        let parameters = NWParameters.tcp
        if let ip = parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
        let connection = NWConnection(to: endpoint, using: parameters)
        return await withCheckedContinuation { continuation in
            var done = false
            func finish(_ value: (host: String, port: Int)?) {
                guard !done else { return }
                done = true
                connection.stateUpdateHandler = nil
                connection.cancel()
                continuation.resume(returning: value)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if case .hostPort(.ipv4(let address), let port)? = connection.currentPath?.remoteEndpoint {
                        finish((address.rawValue.map(String.init).joined(separator: "."), Int(port.rawValue)))
                    } else { finish(nil) }
                case .failed, .cancelled: finish(nil)
                default: break
                }
            }
            connection.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { finish(nil) }
        }
    }
}

/// Where a Pier was last time.
struct HarborPlace: Codable, Equatable, Sendable {
    var id: String
    var name: String
    var kind: String?
    var host: String
    var port: Int
}
