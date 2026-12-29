import Foundation

@main @MainActor struct AddonRun {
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

  static func main() async {
    setvbuf(stdout, nil, _IOLBF, 0)
    _ = store  // listens from its first use on
    // Rows this version can't read: one without an address, one that is no add-on at all, one with a manifest of a new kind.
    let odd: [JSONValue] = [
      .object(["transport": .string("p2p"), "manifest": .object(["id": .string("new")]), "n": .number(3)]),
      .string("later"),
      .object(["transportUrl": .string(url("strange")), "manifest": .string("elsewhere")]),
    ]
    let rows = [row("a"), odd[0], row("b"), odd[1], odd[2], row("c")]
    await begin("keeps", rows)
    print("shown=\(store.addons.map(\.transportUrl).contains("") ? "yes" : "no")")
    try? await store.remove(addon("b"))
    print("removed=\(service.lists["keeps"] == rows.filter { $0 != row("b") })")
    _ = try? await store.install(manifestURL: url("d"))
    let list = service.lists["keeps"] ?? []
    print("installed=\(Array(list.dropLast()) == rows.filter { $0 != row("b") }),\(list.last?["transportUrl"]?.string == url("d"))")
    store.move(addon("c"), to: 0)
    await settle()
    let moved = service.lists["keeps"] ?? []
    print("moved=\(names("keeps").hasPrefix("c,a")),\(odd.allSatisfy(moved.contains)),\(moved.count)")

    // Another account signs in while the add-on's page is still loading.
    service.lists["second"] = [row("x")]
    await begin("first", [row("a")])
    service.duringPage = { signIn("second") }
    _ = try? await store.install(manifestURL: url("mine"))
    await settle()
    print("install=\(names("first"));\(names("second"))")

    service.lists["fourth"] = [row("x")]
    await begin("third", [row("a")])
    let own = InstalledAddon(transportUrl: url("mine"), manifest: addon("a").manifest, flags: .init(official: false, protected: false))
    service.duringPage = { signIn("fourth") }
    let sent = await store.moveToAccount(own)
    await settle()
    print("copy=\(names("third"));\(names("fourth"));\(sent)")

    // Signed out between reading and writing.
    await begin("fifth", [row("a"), row("b")])
    service.afterRead = { signOut() }
    try? await store.remove(addon("b"))
    print("signedOut=\(service.writes),\(store.lastPushSucceeded)")
    signIn("fifth")
    await settle()
    print("signedInAgain=\(names("fifth"))")

    // Someone else is watching, and something is still changed in the list on screen.
    await begin("sister", [row("x"), row("y")])
    await begin("brother", [row("a"), row("b")])
    let last = addon("b")
    settings.switchProfile(to: "sister")
    store.move(last, to: 0)
    print("switched=\(settings[.installedAddons].contains { $0.url == url("b") } ? "mixed" : "own")")
    await settle()

    // Two changes at the same moment.
    await begin("both", [row("a"), row("b")])
    service.isSlow = true
    async let one = store.install(manifestURL: url("p"))
    async let two = store.install(manifestURL: url("q"))
    _ = try? await (one, two)
    service.isSlow = false
    print("both=\(names("both").split(separator: ",").sorted().joined(separator: ","))")

    // The account suddenly looks empty.
    await begin("empty", [row("a"), row("b")])
    service.answersEmpty = true
    _ = try? await store.install(manifestURL: url("p"))
    print("empty=\(service.writes),\(names("empty")),\(store.lastPushSucceeded)")
    await store.sync()
    print("emptyHere=\(store.isInstalled(manifestURL: url("a")))")
    service.answersEmpty = false

    // The same as the very first answer after a start. The list on screen is from before.
    do {
      let name = "restart"
      service.lists[name] = [row("a"), row("b")]
      signOut()
      settings.switchProfile(to: name)
      settings[.installedAddons] = ["a", "b"].map { AddonStoreEntry(url: url($0), fromAccount: true) }
      settings[.stremioSession] = StremioSession(authKey: name, user: StremioUser(id: name, email: "\(name)@example.org"))
      service.answersEmpty = true
      service.writes = 0
      settings.switchProfile(to: name)
      await settle()
      _ = try? await store.install(manifestURL: url("p"))
      print("\(name)=\(service.writes),\(names(name)),\(store.isInstalled(manifestURL: url("a")))")
      service.answersEmpty = false
      await store.sync()
      _ = try? await store.install(manifestURL: url("q"))
      print("\(name)Later=\(names(name))")
    }

    // Answers that are no list either: rows that are no add-ons, and an error with an empty list next to it.
    for (name, says) in [
      ("junk", JSONValue.object(["result": .object(["addons": .array([.object([:]), .null, .string("busy")])])])),
      ("error", .object(["error": .string("busy"), "result": .object(["addons": .array([])])])),
    ] {
      await begin(name, [row("a"), row("b")])
      service.says = says
      _ = try? await store.install(manifestURL: url("p"))
      await store.sync()
      print("\(name)=\(service.writes),\(names(name)),\(store.isInstalled(manifestURL: url("a")))")
      service.says = nil
    }
    // An error that no add-on is known for yet must not be taken for an empty account.
    signOut()
    service.says = .object(["error": .string("busy"), "result": .object(["addons": .array([])])])
    await begin("errorFirst", [row("a"), row("b")])
    _ = try? await store.install(manifestURL: url("p"))
    print("errorFirst=\(service.writes),\(names("errorFirst"))")
    service.says = nil

    // Nobody knows whether an account that reads empty really is: nothing is written, the add-on stays here and waits.
    await begin("new", [])
    _ = try? await store.install(manifestURL: url("p"))
    print("new=\(service.writes),\(names("new")),\(store.isInstalled(manifestURL: url("p"))),\(store.lastPushSucceeded)")
    service.lists["new"] = [row("a")]
    await store.sync(); await settle()
    print("newLater=\(names("new"))")

    // Not even after a person took the last one off here: an empty answer is never proof.
    await begin("last", [row("a"), row("b")])
    try? await store.remove(addon("b"))
    try? await store.remove(addon("a"))
    print("last=\(names("last")),\(store.lastPushSucceeded),\(store.isInstalled(manifestURL: url("a")))")
    service.answersEmpty = true
    _ = try? await store.install(manifestURL: url("p"))
    service.answersEmpty = false
    print("lastBad=\(names("last"))")
    await store.sync(); await settle()
    print("lastLater=\(names("last"))")

    // The account says that it wasn't saved: the change waits.
    await begin("refused", [row("a"), row("b")])
    service.refuses = true
    try? await store.remove(addon("a"))
    service.refuses = false
    print("refused=\(names("refused")),\(store.lastPushSucceeded)")
    await store.sync(); await settle()
    print("refusedLater=\(names("refused"))")

    // A replaced one that waits is swapped in one write, in its place, and one taken off meanwhile isn't added at all.
    service.ids = [url("b2"): url("b"), url("c2"): url("c")]
    await begin("swap", [row("a"), row("b"), row("c"), row("d")])
    service.answersEmpty = true
    _ = try? await store.install(manifestURL: url("b2"))
    _ = try? await store.install(manifestURL: url("c2"))
    try? await store.remove(addon("c2"))
    store.move(addon("d"), to: 0)
    await settle()
    service.answersEmpty = false
    settings.switchProfile(to: "swap"); await settle()  // as after a restart
    print("swap=\(names("swap")),\(service.writes),\(settings[.waitingAddons].isEmpty)")

    // The question for an account that reads empty: only a yes fills it, in the order of this device, with what waits.
    await begin("ask", [])
    for name in ["p", "q"] { _ = try? await store.install(manifestURL: url(name)) }
    store.move(addon("q"), to: 0); await settle()
    let looked = store.accountLooksEmpty
    let same = { store.addons.map(\.transportUrl) == (service.lists["ask"] ?? []).compactMap { $0["transportUrl"]?.string } }
    print("asked=\(looked),\(service.writes)")
    let yes = await store.fillEmptyAccount()
    print("yes=\(yes),\(same()),\(service.writes),\(settings[.waitingAddons].isEmpty),\(store.accountLooksEmpty),\(store.lastPushSucceeded)")
    // The empty answer was a bad one, or somebody filled the account meanwhile: the yes changes nothing there.
    await begin("askBad", [row("a"), row("b")])
    service.answersEmpty = true
    await store.sync()
    let bad = store.accountLooksEmpty
    service.answersEmpty = false
    let after = await store.fillEmptyAccount()
    await settle()
    print("askBad=\(bad),\(after),\(names("askBad")),\(service.writes),\(store.isInstalled(manifestURL: url("a"))),\(store.accountLooksEmpty)")
    // Rows it can't read, or an account it can't reach, are not empty.
    await begin("askRows", [.object(["odd": .bool(true)])])
    let strange = store.accountLooksEmpty, oddYes = await store.fillEmptyAccount()
    await begin("askDown", [row("a")])
    service.says = .object(["error": .string("busy")])
    await store.sync()
    let down = store.accountLooksEmpty, downYes = await store.fillEmptyAccount()
    service.says = nil
    print("askNever=\(strange),\(oddYes),\(down),\(downYes),\(service.lists["askRows"]?.count ?? 0),\(names("askDown")),\(service.writes)")
    // Another account signs in before the yes is done.
    await begin("askFirst", [])
    service.duringPage = { signOut(); signIn("askSecond") }
    let other = await store.fillEmptyAccount()
    print("askOther=\(other),\(names("askFirst")),\(names("askSecond"))")
  }
}
