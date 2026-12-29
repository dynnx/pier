import Foundation

@main @MainActor struct AddonOwnRun {
  static let store = AddonStore.shared, service = Service.shared, settings = AppSettings.shared

  static func url(_ name: String) -> String { "https://\(name).example.org/manifest.json" }
  static func row(_ name: String) -> JSONValue {
    .object(["transportUrl": .string(url(name)), "transportName": .string("http"), "manifest": service.page(url(name)),
             "flags": .object(["official": .bool(false)]), "addedBy": .string("a newer app")])
  }
  static func names(_ key: String) -> String {
    (service.lists[key] ?? []).map { $0["transportUrl"]?.string?.split(separator: "/")[1].split(separator: ".").first.map(String.init) ?? "odd" }.joined(separator: ",")
  }
  static func settle() async { try? await Task.sleep(for: .milliseconds(250)) }
  static func signIn(_ key: String) {
    settings[.stremioSession] = StremioSession(authKey: key, user: StremioUser(id: key, email: "\(key)@example.org"))
    NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
  }
  static func signOut() {
    settings[.stremioSession] = .signedOut
    NotificationCenter.default.post(name: .stremioSessionChanged, object: nil)
  }
  /// A profile of its own, signed in to an account that holds these.
  static func begin(_ name: String, _ rows: [JSONValue]) async {
    service.lists[name] = rows
    settings.switchProfile(to: name)
    signIn(name)
    await settle()
    service.writes = 0
  }
  static func addon(_ name: String) -> InstalledAddon { store.addons.first { $0.transportUrl == url(name) }! }

  static func add(_ name: String) async { _ = try? await store.install(manifestURL: url(name)) }
  static func has(_ name: String) -> Bool { store.isInstalled(manifestURL: url(name)) }
  static func emptyOnce() async { service.answersEmpty = true; await store.sync(); service.answersEmpty = false }

  static func main() async {
    setvbuf(stdout, nil, _IOLBF, 0)
    _ = store

    // Controls: one empty answer; a good answer in between; another account and back.
    await begin("one", [row("a"), row("b")])
    await emptyOnce()
    print("one=\(has("a")),\(names("one"))")
    await store.sync()
    service.answersEmpty = true; await add("p"); service.answersEmpty = false
    print("goodBetween=\(service.writes),\(names("one"))")

    await begin("mine", [row("a"), row("b")])
    service.lists["other"] = [row("x")]
    signOut(); signIn("other"); await settle()
    signOut(); service.answersEmpty = true; signIn("mine"); await settle()
    service.writes = 0
    await add("p"); service.answersEmpty = false
    print("thereAndBack=\(service.writes),\(names("mine")),\(names("other"))")

    // Signed in by another device, the account's name not known yet.
    await begin("unnamed", [row("a"), row("b")])
    settings[.stremioSession] = StremioSession(authKey: "unnamed", user: StremioUser(id: "", email: ""))
    service.answersEmpty = true; await add("p"); service.answersEmpty = false
    print("unnamed=\(service.writes),\(names("unnamed"))")

    // Two bad answers: however far apart, a second one is no proof. No time is kept, so there is none to move here.
    await begin("twice", [row("a"), row("b")])
    await emptyOnce()
    service.answersEmpty = true; await add("p"); service.answersEmpty = false
    print("twice=\(names("twice"))")

    // The same, with reads that failed in between.
    await begin("failing", [row("a"), row("b")])
    await emptyOnce()
    service.says = .object(["error": .string("busy")])
    await store.sync(); await store.sync()
    service.says = nil
    service.answersEmpty = true; await add("p"); service.answersEmpty = false
    print("failing=\(names("failing"))")

    // Stremio answers empty for two days; the viewer does nothing. What do the other devices hear?
    await begin("told", [row("a"), row("b"), row("c")])
    let book = LinkBook(), table = LinkTable([LinkLine(key: CloudAddons.family, read: { store.syncValues }, write: { store.applySynced($0) }, retry: true)])
    LinkSync.look(book, table, now: LinkSync.now - 60_000)
    let sent = book.items.filter { !$0.value.v.isNull }.count
    for _ in 0..<3 { await emptyOnce() }
    LinkSync.look(book, table, now: LinkSync.now)
    let gone = book.items.filter { $0.value.v.isNull }
    print("told=\(sent),\(gone.count),\(service.writes)")
    // Another Pier device on the same account hears it. The account holds an add-on of Stremio's own too.
    service.lists["told"] = [row("a"), row("b"), row("c"), row("d")]
    settings.switchProfile(to: "otherDevice"); signIn("told"); await settle()
    service.writes = 0
    store.applySynced(gone.mapValues(\.v)); await settle()
    print("spread=\(service.writes),\(names("told"))")

    // Updated from an older version; the account's add-ons were all added on this TV.
    service.lists["addedHere"] = [row("a"), row("b")]
    signOut(); settings.switchProfile(to: "addedHere")
    settings[.installedAddons] = ["a", "b"].map { AddonStoreEntry(url: url($0)) }
    settings[.stremioSession] = StremioSession(authKey: "addedHere", user: StremioUser(id: "addedHere", email: "addedHere@example.org"))
    service.answersEmpty = true
    settings.switchProfile(to: "addedHere"); await settle()
    await add("p"); service.answersEmpty = false
    print("addedHere=\(names("addedHere"))")

    // Signed in for the first time, and the first answer is a bad one.
    service.answersEmpty = true
    await begin("firstTime", [row("a"), row("b")])
    await add("p"); service.answersEmpty = false
    print("firstTime=\(names("firstTime"))")

    // The account is known in one profile and used in a second one.
    await begin("shared", [row("a"), row("b")])
    service.answersEmpty = true
    settings.switchProfile(to: "secondProfile"); signIn("shared"); await settle()
    await add("p"); service.answersEmpty = false
    print("secondProfile=\(names("shared"))")

    // What the other devices hear when an add-on goes away here. Only a person's removal is one.
    func heard(_ name: String, _ change: () async -> Void) async {
      await begin(name, [row("a"), row("b"), row("c")])
      let book = LinkBook(), table = LinkTable([LinkLine(key: CloudAddons.family, read: { store.syncValues }, write: { store.applySynced($0) }, retry: true)])
      LinkSync.look(book, table, now: LinkSync.now - 60_000)
      await change(); await settle()
      service.writes = 0
      for _ in 0..<2 { LinkSync.look(book, table, now: LinkSync.now); await settle() }
      let gone = book.items.filter { $0.value.v.isNull }.keys.map { key in ["a", "b", "c"].first { CloudAddons.family + CloudAddons.id(url($0)) == key } ?? "?" }
      print("\(name)=\(gone.sorted().joined(separator: ",")),\(service.writes)")
    }
    await heard("rowMissing") { service.lists["rowMissing"] = [row("a")]; await store.sync() }
    await heard("signedOff") { signOut() }
    await heard("byHand") { try? await store.remove(addon("b")) }
    await heard("switchedOff") {
      store.setEnabled(addon("b"), false)
      service.lists["switchedOff"] = [row("a")]; await store.sync()
    }
    await heard("replaced") {
      service.ids = [url("b2"): url("b")]
      await add("b2")
    }
    print("replacedHere=\(names("replaced"))")

    // What comes in by sync changes this device only: the one where the person acted writes to the account.
    func key(_ name: String) -> String { CloudAddons.family + CloudAddons.id(url(name)) }
    func value(_ name: String, _ n: Double, off: Bool = false) -> LinkValue {
      .object(["url": .string(url(name)), "n": .number(n)].merging(off ? ["off": .bool(true)] : [:]) { a, _ in a })
    }
    func here() -> String { store.addons.map { String($0.transportUrl.dropFirst(8).prefix { $0 != "." }) }.filter { !$0.contains("-") }.joined(separator: ",") }
    func hear(_ changes: [String: LinkValue]) async { store.applySynced(changes); await settle(); await store.sync(); await settle() }
    // Another device has a second one of the same add-on: it comes next to the one here, not instead of it.
    await begin("second", [row("a"), row("b"), row("c")])
    await hear([key("b2"): value("b2", 2)])
    print("second=\(here()),\(names("second")),\(service.writes)")
    await hear([key("b"): .null])
    print("takenOff=\(here()),\(names("second")),\(service.writes)")
    await hear([key("a"): value("a", 9), key("c"): value("c", 0), key("b2"): value("b2", 1, off: true)])
    print("reordered=\(here()),\(names("second")),\(service.writes)")
    // A change of one's own afterwards takes nothing of that along.
    await add("d")
    print("ownAfter=\(here()),\(names("second"))")
    store.move(addon("d"), to: store.addons.firstIndex { $0.transportUrl == url("c") }!)
    await settle(); await store.sync(); await settle()
    print("ownMove=\(here()),\(names("second"))")
    settings.switchProfile(to: "second"); await settle()
    print("restarted=\(here()),\(names("second"))")
    // Nothing goes back and forth: what this device says stays what it heard.
    let flip = store.syncValues
    for _ in 0..<3 { await store.sync() }
    print("steady=\(flip == store.syncValues),\(store.syncValues[key("b")] == nil)")
    // The other device has now taken it off the account, and somebody adds it again in Stremio.
    service.lists["second"]?.removeAll { $0 == row("b") }
    await store.sync()
    service.lists["second"]?.append(row("b"))
    await store.sync()
    print("addedAgain=\(here().contains("b,") || here().hasSuffix("b"))")
    // Everything taken off elsewhere, whatever version said so.
    await begin("wiped", [row("a"), row("b")])
    await hear([key("a"): .null, key("b"): .null])
    print("wiped=\(here()),\(names("wiped")),\(service.writes)")
    await add("p")
    print("wipedAdd=\(here()),\(names("wiped"))")

    do {
      // An Apple TV on 1.6.0 tells this one that everything was removed. Nobody here asked for that.
      func line() -> LinkTable { LinkTable([LinkLine(key: CloudAddons.family, read: { store.syncValues }, write: { store.applySynced($0) }, retry: true)]) }
      func key(_ name: String) -> String { CloudAddons.family + CloudAddons.id(url(name)) }
      let four = ["a", "b", "c", "d"]
      // Stremio's own add-on is in every real account, so taking off the rest is not an empty list.
      let own = JSONValue.object(["transportUrl": .string(AddonStore.cinemetaURL), "manifest": service.page(AddonStore.cinemetaURL), "flags": .object(["official": .bool(true), "protected": .bool(true)])])
      await begin("fixed", [own] + four.map(row))
      let hears = LinkBook(), lines = line()
      LinkSync.look(hears, lines, now: LinkSync.now - 60_000)
      LinkSync.merge(hears, lines, Dictionary(uniqueKeysWithValues: four.map { (key($0), LinkItem(at: LinkSync.now - 1000, v: .null)) }), now: LinkSync.now)
      await settle()
      print("removedAll=\(service.writes),\(names("fixed"))")
      await add("p")
      print("thenAdds=\(names("fixed"))")

      // Emptied here, filled on another device, and the next answer is a bad empty one.
      await begin("refilled", [row("a")])
      try? await store.remove(addon("a"))
      service.lists["refilled"] = [row("v"), row("w"), row("x")]
      service.answersEmpty = true; await add("p"); service.answersEmpty = false
      print("refilled=\(names("refilled"))")

      // The iPhone, which never writes to the account, removes one. Two devices on that account hear it and keep talking.
      await begin("left", [row("a"), row("b")])
      settings.switchProfile(to: "right"); signIn("left"); await settle()
      service.writes = 0
      let start = LinkSync.now - 60_000, removal = LinkItem(at: LinkSync.now - 1000, v: .null)
      var books: [String: (LinkBook, LinkTable)] = [:]
      for who in ["left", "right"] {
        settings.switchProfile(to: who); await settle()
        books[who] = (LinkBook(), line())
        LinkSync.look(books[who]!.0, books[who]!.1, now: start)
      }
      settings.switchProfile(to: "left"); await settle()
      LinkSync.merge(books["left"]!.0, books["left"]!.1, [key("a"): removal], now: LinkSync.now)
      var seen: [String] = []
      for _ in 0..<4 {
        for (who, other) in [("left", "right"), ("right", "left")] {
          settings.switchProfile(to: who); await settle()
          LinkSync.merge(books[who]!.0, books[who]!.1, books[other]!.0.items, now: LinkSync.now)
          await store.sync(); await settle()
          LinkSync.look(books[who]!.0, books[who]!.1, now: LinkSync.now)
          seen.append(has("a") || books[who]!.0.items[key("a")]?.v.isNull != true ? "back" : "off")
        }
      }
      let calm = Set(["left", "right"].map { books[$0]!.0.items[key("a")]?.at ?? 0 }) == [removal.at]
      print("flip=\(service.writes),\(names("left")),\(seen.contains("back") ? seen.joined(separator: " ") : "stays off"),\(calm ? "same time" : "told again")")
      // Added again by a person: it is back, also on the other one.
      settings.switchProfile(to: "left"); await settle()
      await add("a"); await store.sync()
      LinkSync.look(books["left"]!.0, books["left"]!.1, now: LinkSync.now)
      let here = has("a")
      settings.switchProfile(to: "right"); await settle()
      LinkSync.merge(books["right"]!.0, books["right"]!.1, books["left"]!.0.items, now: LinkSync.now)
      await settle(); await store.sync()
      print("backOnBoth=\(here),\(has("a")),\(names("left").split(separator: ",").sorted().joined(separator: ","))")

      // A person's own removal that can't be written now is sent later by this device, and only that one.
      await begin("later", [row("a"), row("b"), row("c")])
      service.answersEmpty = true
      try? await store.remove(addon("b"))
      let kept = names("later")
      service.answersEmpty = false
      await store.sync(); await settle()
      print("later=\(kept);\(names("later"))")
    }
    do {
      // Taken off here while Stremio is out of reach, then a person on another device adds it again. That is the newer wish.
      func key(_ name: String) -> String { CloudAddons.family + CloudAddons.id(url(name)) }
      func value(_ name: String, _ n: Double) -> LinkValue { .object(["url": .string(url(name)), "n": .number(n)]) }
      await begin("changedMind", [row("a"), row("b"), row("c")])
      service.answersEmpty = true
      try? await store.remove(addon("b"))
      service.answersEmpty = false
      // The other device wrote it to the account itself, so it is there already.
      store.applySynced([key("b"): value("b", 1)]); await settle()
      await store.sync(); await settle(); await store.sync(); await settle()
      print("changedMind=\(names("changedMind")),\(has("b"))")

      // Replaced here while out of reach (b by b2), then another device puts the old address back next to it.
      await begin("oldBack", [row("a"), row("b"), row("c")])
      service.ids = [url("b2"): url("b")]
      service.answersEmpty = true; await add("b2"); service.answersEmpty = false
      store.applySynced([key("b"): value("b", 5)]); await settle()
      await store.sync(); await settle(); await store.sync(); await settle()
      print("oldBack=\(names("oldBack").split(separator: ",").sorted().joined(separator: ",")),\(has("b"))")
      service.ids = [:]

      // The other device's add is heard while the removal is just being sent.
      await begin("onItsWay", [row("a"), row("b"), row("c")])
      service.afterRead = { store.applySynced([key("b"): value("b", 1)]) }
      try? await store.remove(addon("b")); await settle()
      await store.sync(); await settle()
      print("onItsWay=\(names("onItsWay")),\(has("b"))")

      // Added again here before the removal could be sent: it keeps its place.
      await begin("againHere", [row("a"), row("b"), row("c")])
      service.answersEmpty = true
      try? await store.remove(addon("b")); await add("b")
      service.answersEmpty = false
      await store.sync(); await settle(); await store.sync(); await settle()
      print("againHere=\(names("againHere")),\(has("b"))")

      // Added here while out of reach, then taken off on another device: it is not sent later.
      await begin("addedThenOff", [row("a"), row("b")])
      service.answersEmpty = true; await add("p"); service.answersEmpty = false
      store.applySynced([key("p"): .null]); await settle()
      await store.sync(); await settle()
      print("addedThenOff=\(names("addedThenOff")),\(has("p"))")
    }
  }
}
