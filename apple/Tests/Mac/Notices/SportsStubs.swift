import Foundation
import SwiftUI
import UserNotifications

// What the sports code asks of the rest of Pier.

protocol AlertQueue {
    func requestAuthorization(options: UNAuthorizationOptions) async throws -> Bool
    func pendingNotificationRequests() async -> [UNNotificationRequest]
    func add(_ request: UNNotificationRequest) async throws
    func removePendingNotificationRequests(withIdentifiers identifiers: [String])
}
extension UNUserNotificationCenter: AlertQueue {}
enum Haptics { static func success() {}; static func tap() {} }
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
/// Nothing is asked of the internet here.
struct NoInternet: Sendable { func data(for: URLRequest) async throws -> (Data, URLResponse) { throw URLError(.notConnectedToInternet) } }
enum HTTP { static let session = NoInternet() }
enum HTTPError: Error { case badURL, status(Int) }
enum SportsKick { static func isChannel(_ name: String) -> Bool { false } }
@MainActor enum SportsWidgetSync { static func push() {} }
@MainActor final class ParentalStore { static let shared = ParentalStore(); let hasPin = false }
enum Storage {
    static func restore<T: Decodable>(_ type: T.Type, from name: String) -> T? { nil }
    static func restoreSynced<T: Codable>(_ type: T.Type, from name: String, empty: T) -> T { empty }
    static func isClosed(_ name: String) -> Bool { false }
    static func save<T: Encodable>(_ value: T, to name: String) {}
}
enum SportsFormat { static func broadcasts(_ game: SportsGame, limit: Int) -> String? { game.broadcasts.prefix(limit).joined(separator: ", ").nilIfEmpty } }
struct GlassPillStyle: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
struct PillLabel: View { let title: String; var symbol: String? = nil; let points: CGFloat; var body: some View { Text(title) } }
