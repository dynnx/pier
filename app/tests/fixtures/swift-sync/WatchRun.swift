import Foundation
// Prints one line per case: "<case>=<episode>@<seconds>,pushed=<episode>@<ms>".
@main @MainActor struct Run { static func main() {
  func row(_ p: Double) -> LinkValue { .object(["type": .string("series"), "name": .string("Show"), "poster": .string(""), "position": .number(p), "duration": .number(3000)]) }
  let e1 = "watch|tt1|tt1:1:1", e2 = "watch|tt1|tt1:1:2"
  func say(_ name: String) {
    let lib = LibraryStore.shared
    let card = lib.own.continueWatching.first.map { "\($0.episodeID ?? "")@\(Int($0.position))" } ?? "none"
    let pushed = lib.pushed.last.map { "\($0.state.videoID ?? "")@\($0.state.timeOffset)" } ?? "none"
    print("\(name)=\(card),pushed=\(pushed)")
  }
  func start() -> (LinkBook, LinkTable) {
    LibraryStore.shared = LibraryStore()
    let book = LinkBook(), table = LinkTable([TVLines.watch]), t0 = LinkSync.now - 7_200_000
    LinkSync.look(book, table, now: t0)
    LinkSync.merge(book, table, [e1: LinkItem(at: t0, v: row(600))], now: LinkSync.now)
    return (book, table)
  }
  let at = LinkSync.now - 60_000
  let (b1, t1) = start()
  LinkSync.merge(b1, t1, [e1: LinkItem(at: at, v: .null), e2: LinkItem(at: at, v: row(300))], now: LinkSync.now)
  say("next")
  let (b2, t2) = start()
  LinkSync.merge(b2, t2, [e1: LinkItem(at: at, v: .null)], now: LinkSync.now)
  say("removed")
  // The next episode is only up next over there: nothing of it was played. The show isn't saved to the library.
  let up = LinkValue.object(["type": .string("series"), "name": .string("Show"), "poster": .string(""), "position": .number(0), "duration": .number(0), "next": .bool(true)])
  let (b7, t7) = start()
  LinkSync.merge(b7, t7, [e1: LinkItem(at: at, v: .null), e2: LinkItem(at: at, v: up)], now: LinkSync.now)
  say("upNext")
  LinkSync.look(b7, t7, now: LinkSync.now)
  print("upNextSent=\(b7.items[e2]?.v["next"]?.bool == true),\(b7.items[e2]?.v["position"]?.number ?? -1)")
  LinkSync.merge(b7, t7, [e2: LinkItem(at: at + 30_000, v: .null)], now: LinkSync.now)
  say("upNextOff")
  // A hundred and one titles watched here, one after another: the first is no longer among the newest hundred.
  let lib = LibraryStore()
  LibraryStore.shared = lib
  func watch(_ n: Int, minutesAgo: Double) {
    let state = State(videoID: "tt\(n):1:1", timeOffset: 600_000, duration: 3_000_000, lastWatched: StremioDate.string(Date(timeIntervalSinceNow: -60 * minutesAgo)))
    lib.mirror.items["tt\(n)"] = Record(id: "tt\(n)", name: "Show", state: state)
  }
  let b3 = LinkBook(), t3 = LinkTable([TVLines.watch]), first = "watch|tt1|tt1:1:1", second = "watch|tt2|tt2:1:1"
  for n in 1...100 { watch(n, minutesAgo: Double(300 - n)) }
  LinkSync.look(b3, t3, now: LinkSync.now - 60_000)
  watch(101, minutesAgo: 2)
  LinkSync.look(b3, t3, now: LinkSync.now - 30_000)
  func told(_ key: String) -> String { b3.items[key].map { $0.v.isNull ? "gone" : "kept" } ?? "never" }
  let pushedOff = told(first)
  lib.mirror.dismissed["tt2"] = LinkSync.now
  LinkSync.look(b3, t3, now: LinkSync.now)
  print("hundred=\(pushedOff),\(told(second)),\(b3.items.count)")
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
  let (b5, t5) = lose(waiting: false)
  print("lost=\(now(b5, saved)),\(now(b5, place)),\(here())")
  LibraryStore.shared.remove(LibraryStore.shared.own.watchlist.first ?? MediaItem(id: "tt5", type: .series, title: "Show"))
  LinkSync.look(b5, t5, now: LinkSync.now)
  print("off=\(now(b5, saved))")
  let (b6, t6) = lose(waiting: true), written = LibraryStore.shared.pushed.count
  LibraryStore.shared.mirror.items["tt5"] = five(900, minutesAgo: 5)
  LibraryStore.shared.isWaitingForAccount = false
  TVLines.handBackLibrary(b6)
  LinkSync.look(b6, t6, now: LinkSync.now)
  print("waiting=\(now(b6, saved)),\(now(b6, place)),\(written),\(here())")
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
  let (b8, t8) = lose(waiting: true)
  answer(b8, t8, off(changedMinutesAgo: 0))
  print("offElsewhere=\(now(b8, saved)),\(now(b8, place)),\(LibraryStore.shared.pushed.count),\(here())")
  let (b9, t9) = lose(waiting: true)
  var old = off(changedMinutesAgo: 300)
  old.state.lastWatched = StremioDate.string(Date(timeIntervalSinceNow: -60 * 300))
  answer(b9, t9, old)
  print("neverSent=\(now(b9, saved)),\(now(b9, place)),\(here())")
  // Taken off here before the loss, put back on another device after it.
  let (b10, t10) = lose(waiting: true)
  (b10.items[saved], b10.marks[saved]) = (LinkItem(at: LinkSync.now - 50_000, v: .null), nil)
  answer(b10, t10, five(600, minutesAgo: 30))
  print("backElsewhere=\(now(b10, saved)),\(LibraryStore.shared.own.watchlist.isEmpty ? "not listed" : "listed")")
  let (b11, t11) = lose(waiting: true)
  LinkSync.merge(b11, t11, [saved: LinkItem(at: LinkSync.now - 1000, v: .null)], now: LinkSync.now)
  answer(b11, t11, five(600, minutesAgo: 30))
  print("offWaiting=\(now(b11, saved)),\(LibraryStore.shared.own.watchlist.isEmpty ? "not listed" : "listed")")
  let (b12, t12) = lose(waiting: false)
  LibraryStore.shared = LibraryStore()
  LinkSync.look(b12, t12, now: LinkSync.now)
  print("noRecord=\(now(b12, saved)),\(now(b12, place))")
  let (b13, t13) = start()
  LinkSync.merge(b13, t13, [e1: LinkItem(at: at, v: .null)], now: LinkSync.now)
  LinkSync.merge(b13, t13, [e2: LinkItem(at: at + 1000, v: row(300))], now: LinkSync.now)
  say("later")
} }
