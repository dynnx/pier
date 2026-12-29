import Foundation
// A second tester's cases for a library tvOS cleared.
@main @MainActor struct OwnRun { static func main() {
  // tvOS cleared the saved library while the app was closed. The book of the sync is still there.
  let place = "watch|tt5|tt5:1:1", saved = "watchlist|tt5"
  func five(_ seconds: Int64, minutesAgo: Double) -> Record {
    let state = State(videoID: "tt5:1:1", timeOffset: seconds * 1000, duration: 3_000_000, lastWatched: StremioDate.string(Date(timeIntervalSinceNow: -60 * minutesAgo)))
    return Record(id: "tt5", name: "Show", state: state, removed: false, temp: false, created: Date(timeIntervalSinceNow: -3600))
  }
  func lose(waiting: Bool) -> (LinkBook, LinkTable) {
    let full = LibraryStore(), book = LinkBook(), table = LinkTable([TVLines.listed, TVLines.watch])
    full.mirror.items["tt5"] = five(600, minutesAgo: 30)
    LibraryStore.shared = full
    LinkSync.look(book, table, now: LinkSync.now - 60_000)
    let empty = LibraryStore()
    (empty.isLost, empty.isWaitingForAccount) = (true, waiting)
    LibraryStore.shared = empty
    TVLines.handBackLibrary(book)
    LinkSync.look(book, table, now: LinkSync.now)
    return (book, table)
  }
  func now(_ book: LinkBook, _ key: String) -> String { book.items[key].map { $0.v.isNull ? "gone" : "kept" } ?? "never" }
  func here() -> String {
    let own = LibraryStore.shared.own
    return (own.continueWatching.first.map { "\($0.episodeID ?? "")@\(Int($0.position))" } ?? "none") + (own.watchlist.isEmpty ? ",not listed" : ",listed")
  }
  // The account answers with another state of the title than the one that was lost.
  func answer(_ book: LinkBook, _ table: LinkTable, _ record: Record) {
    LibraryStore.shared.mirror.items["tt5"] = record
    LibraryStore.shared.isWaitingForAccount = false
    TVLines.handBackLibrary(book)
    LinkSync.look(book, table, now: LinkSync.now)
  }
  func off(changedMinutesAgo: Double) -> Record {
    var record = five(0, minutesAgo: 30)
    (record.removed, record.temp) = (true, true)
    record.mtime = StremioDate.string(Date(timeIntervalSinceNow: -60 * changedMinutesAgo))
    return record
  }
  func say(_ name: String, _ book: LinkBook) { print("\(name)=\(now(book, saved)),\(now(book, place)),\(LibraryStore.shared.pushed.count),\(here())") }
  // Its place is taken off elsewhere while the account hasn't answered; the account still has the place.
  let (c1, u1) = lose(waiting: true)
  LinkSync.merge(c1, u1, [place: LinkItem(at: LinkSync.now - 1000, v: .null)], now: LinkSync.now)
  answer(c1, u1, five(600, minutesAgo: 30))
  print("placeOff=\(now(c1, saved)),\(now(c1, place)),\(here())")
  // Taken off while waiting, then put back before the account answers.
  let (c2, u2) = lose(waiting: true)
  LinkSync.merge(c2, u2, [saved: LinkItem(at: LinkSync.now - 2000, v: .null)], now: LinkSync.now)
  LinkSync.merge(c2, u2, [saved: LinkItem(at: LinkSync.now - 1000, v: .object(["type": .string("series"), "name": .string("Show"), "poster": .string("")]))], now: LinkSync.now)
  answer(c2, u2, five(600, minutesAgo: 30))
  print("offAndOn=\(now(c2, saved)),\(here())")
  // The account answers with an empty library: nobody may be told that the title was taken off.
  let (c3, u3) = lose(waiting: true)
  LibraryStore.shared.isWaitingForAccount = false
  TVLines.handBackLibrary(c3); LinkSync.look(c3, u3, now: LinkSync.now)
  print("emptyAccount=\(now(c3, saved)),\(now(c3, place)),\(here())")
  // A record whose time can't be read: the account goes first.
  let (c4, u4) = lose(waiting: true)
  var odd = off(changedMinutesAgo: 0); odd.mtime = "soon"
  answer(c4, u4, odd)
  print("oddTime=\(now(c4, saved)),\(now(c4, place)),\(here())")
  // Taken off just now, on a device whose clock is ten minutes behind.
  let (c5, u5) = lose(waiting: true)
  answer(c5, u5, off(changedMinutesAgo: 10))
  say("clockBehind", c5)
  // Looking again changes nothing any more.
  let (c6, u6) = lose(waiting: true)
  answer(c6, u6, off(changedMinutesAgo: 0))
  for _ in 0..<3 { TVLines.handBackLibrary(c6); LinkSync.look(c6, u6, now: LinkSync.now) }
  say("again", c6)
} }
