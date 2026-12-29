import Foundation
import Network
@testable import Harbor

/// A small web server on this Mac, for tests that would otherwise ask a real service.
final class LocalServer: @unchecked Sendable {
    struct Request: Sendable { var method: String, path: String, body: Data }
    typealias Answer = @Sendable (Request) async -> (status: Int, body: String)

    private let listener: NWListener, answer: Answer
    private(set) var root = ""
    /// What time it says it is, for tests that go by the server's clock.
    var date: Date?
    private static let form: DateFormatter = {
        let form = DateFormatter()
        form.locale = Locale(identifier: "en_US_POSIX")
        form.timeZone = TimeZone(identifier: "GMT")
        form.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
        return form
    }()

    init(_ answer: @escaping Answer) async throws {
        self.answer = answer
        let settings = NWParameters.tcp
        settings.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: settings)
        listener.newConnectionHandler = { [weak self] line in
            line.start(queue: .global())
            self?.read(line, Data())
        }
        try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
            listener.stateUpdateHandler = { [listener] state in
                switch state {
                case .ready: listener.stateUpdateHandler = nil; ready.resume()
                case .failed(let error): listener.stateUpdateHandler = nil; ready.resume(throwing: error)
                default: break
                }
            }
            listener.start(queue: .global())
        }
        root = "http://127.0.0.1:\(listener.port?.rawValue ?? 0)"
    }
    func stop() {
        listener.cancel()
        // The clock is the whole app's: the next test goes on with the right one.
        if date != nil { LinkClock.hear(date: nil, reset: "1", now: 1000) }
    }

    private func read(_ line: NWConnection, _ held: Data) {
        line.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [self] data, _, isOver, error in
            let held = held + (data ?? Data())
            guard let end = held.range(of: Data("\r\n\r\n".utf8)) else {
                if isOver || error != nil { line.cancel() } else { read(line, held) }
                return
            }
            let head = String(decoding: held[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
            let length = head.first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
            let body = Data(held[end.upperBound...])
            guard body.count >= length else {
                if isOver || error != nil { line.cancel() } else { read(line, held) }
                return
            }
            let first = head[0].split(separator: " ").map(String.init)
            guard first.count >= 2 else { line.cancel(); return }
            Task { [answer] in
                let said = await answer(Request(method: first[0], path: first[1], body: body))
                let text = Data(said.body.utf8)
                let top = "HTTP/1.1 \(said.status) OK\r\nContent-Type: application/json\r\nContent-Length: \(text.count)\r\nConnection: close\r\n\(self.date.map { "Date: \(Self.form.string(from: $0))\r\n" } ?? "")\r\n"
                line.send(content: Data(top.utf8) + text, completion: .contentProcessed { _ in line.cancel() })
            }
        }
    }
}
