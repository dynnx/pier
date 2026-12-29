import Foundation
// iPhones driven from a test, one JSON line each way. The syncing is the real LinkSync.swift.
@MainActor final class Phone {
  let store = ListsStore(), book = LinkBook()
  lazy var table = LinkTable([PhoneLines.lists])
  func read() -> LinkValue {
    let list = store.lists.first
    return .object(["name": .string(list?.name ?? ""), "ids": .array((list?.items ?? []).map { .string($0.id) })])
  }
}
struct Ended: Error {}
#if PARTS
/// What LongFiles needs of the real CloudFile.
struct CloudFile: Equatable, Sendable {
  private(set) var items: [String: LinkValue] = [:]
  var text: String { String(decoding: LinkValue.object(items).data, as: UTF8.self) }
  var size: Int { text.utf8.count + 60 }
  mutating func put(_ key: String, _ row: LinkValue?) { items[key] = row }
}
#endif
@main @MainActor struct Run {
  static func say(_ value: LinkValue) { print(String(decoding: value.data, as: UTF8.self)); fflush(stdout) }
  static func hear() -> LinkValue? { readLine(strippingNewline: true).flatMap { LinkValue(data: Data($0.utf8)) } }
  static func main() async throws {
    var phones: [String: Phone] = [:]
    #if PARTS
    /// The files with the parts of long lists in each home's account.
    var accounts: [Double: LongFiles] = [:]
    #endif
    while let ask = hear() {
      let name = ask["phone"]?.string ?? "", now = ask["now"]?.number ?? 0, phone = phones[name] ?? Phone()
      phones[name] = phone
      ListsStore.shared = phone.store
      switch ask["op"]?.string {
      case "set":
        let ids = (ask["ids"]?.array ?? []).compactMap(\.string)
        let held = Dictionary((phone.store.lists.first?.items ?? []).map { ($0.id, $0) }) { a, _ in a }
        var list = phone.store.lists.first ?? UserList(id: "big", name: "Big")
        list.name = ask["name"]?.string ?? list.name
        list.items = ids.map { held[$0] ?? UserListItem(meta: MetaItem(id: $0, type: "movie", name: "The Name of a Film", poster: "https://images.metahub.space/poster/medium/\($0)/img")) }
        phone.store.adopt(list.id, list)
        LinkSync.look(phone.book, phone.table, now: now)
        say(.null)
      case "meet":
        try await LinkSync.exchange(phone.book, phone.table, peer: ask["peer"]?.string, now: { now }) { body in
          say(.object(["send": body]))
          guard let reply = hear() else { throw Ended() }
          return reply
        }
        say(.null)
      case "cloud":
        // As CloudSync does with the open profile's file.
        LinkSync.look(phone.book, phone.table, now: now)
        let file = LinkSync.items(ask["items"], now: now)
        var tied: [String: Int] = [:]
        LinkSync.yield(phone.book, phone.table, to: file, tied: &tied)
        var parts = 0
        #if PARTS
        let home = ask["home"]?.number ?? 0, long = accounts[home] ?? LongFiles()
        long.merge(phone.book, phone.table, file, allowed: { _ in true }, now: now)
        var news = long
        news.take(phone.book, phone.table, allowed: { _ in true }, now: now)
        parts = news.news(since: long, "p").count
        accounts[home] = news
        #else
        LinkSync.merge(phone.book, phone.table, file, from: "cloud", now: now)
        #endif
        let picked = LinkSync.pick(phone.book, phone.table, theirs: file.mapValues(\.at)) { _ in true }
        LinkSync.wrote(picked.items, to: "cloud", phone.book, phone.table)
        #if PARTS
        LinkSync.letGo(phone.book)
        #endif
        say(.object(["items": LinkSync.value(picked.items), "parts": .number(Double(parts))]))
      default: say(phone.read())
      }
    }
  }
}
