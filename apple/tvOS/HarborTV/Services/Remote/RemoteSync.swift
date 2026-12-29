import CryptoKit
import Foundation
import Observation

/// Keeps this Apple TV's choices the same as on paired iPhones. The iPhone asks; this answers with what is newer here.
///
/// What is kept in sync is listed in `LinkSyncTable`, how it is merged in `LinkSync`. A paired iPhone belongs to one
/// profile, and nothing is written down for a profile until an iPhone keeps in sync with it. A child's is only for itself.
@MainActor
final class RemoteSync {
    static let shared = RemoteSync()

    /// Stores load a new profile's things a moment after the switch. Looking in between would take the last one's for its.
    private static let profileSettles: TimeInterval = 1.5
    private static let identityName = "identity"

    private let keys = LinkPlaylistKeys { RemoteSync.shared.changed() }
    private lazy var choices = LinkTable(LinkSyncTable.lines(held: { RemoteSync.shared.books?.choices.items[$0]?.v }, playlists: keys))
    private lazy var sealed = LinkTable(LinkSyncTable.sealedLines(keys))
    private lazy var desk = LinkVaultDesk(own: { Self.identity })
    private var books: (profile: String, choices: LinkBook, sealed: LinkBook)?
    private var switchedAt = Date()
    private var looking: Task<Void, Never>?
    private var watched = false
    /// The profile whose note was looked at since it was opened.
    private var settled: String?
    private var installed = false
    /// The iPhones the screen asked about since Pier started.
    private var asked: Set<String> = []

    private init() {}

    func install() {
        guard !installed else { return }
        installed = true
        let center = NotificationCenter.default
        center.addObserver(forName: .harborProfileChanged, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { RemoteSync.shared.changeProfile() }
        }
        for name in [Notification.Name.harborThemesChanged, .harborLibraryChanged, .harborSourcesChanged] {
            center.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated {
                    if name == .harborThemesChanged { LinkSyncTable.forgetArtStamps() }
                    RemoteSync.shared.changed()
                }
            }
        }
        changed()
    }

    // MARK: Whose

    private static var profile: String { AppSettings.shared.activeProfileID }
    /// The profile a newly paired iPhone belongs to; nil when that is still open, and the first sync decides.
    static var profileToPair: String? { AppGates.isPastGates && !ParentalGate.isActive ? profile : nil }

    /// This Apple TV's own key, shown to an iPhone while pairing. It never leaves the device.
    private static var identity: LinkVaultBox.Private {
        if let held = secrets.read(identityName).flatMap({ Data(base64Encoded: $0) }), let key = try? LinkVaultBox.Private(rawRepresentation: held) { return key }
        let key = LinkVaultBox.Private()
        secrets.write(identityName, key.rawRepresentation.base64EncodedString())
        return key
    }
    static var identityText: String { LinkVaultBox.text(identity) }

    private static let secrets = LinkSecrets()

    // MARK: The books

    /// UserDefaults is the only place tvOS never clears. It has little room (an app with 1 MB there is closed),
    /// so the book is packed, and a large one goes without what the stores have.
    private static func bookKey(_ profile: String) -> String { "harbor.p.\(profile).link.book" }
    /// What came in and isn't in the book yet (BUG 848). Kept beside it, so that it outlives the caches as well.
    private static func noteKey(_ profile: String) -> String { "harbor.p.\(profile).link.coming" }
    /// No more than this, so that the book has its room. That much only comes with a first sync, which counts as old anyway.
    private static let noteRoom = 100 * 1024

    private func open() -> (choices: LinkBook, sealed: LinkBook) {
        let profile = Self.profile, now = LinkSync.now
        if let books, books.profile == profile {
            LinkSyncTable.handBackLibrary(books.choices)
            return (books.choices, books.sealed)
        }
        let other = UserDefaults.standard.data(forKey: Self.bookKey(profile)), choices = LinkBook(data: other?.unpacked, now: now)
        let sealed = LinkBook.sealed(Self.secrets.read("book." + profile), besideOther: other != nil, now: now) { Self.secrets.clear("book." + profile) }
        choices.save = { [weak self] in self?.saveChoices() }
        // Before a lost library is handed back: that looks at what is there, too.
        choices.noted(UserDefaults.standard.data(forKey: Self.noteKey(profile))?.unpacked, now: now)
        choices.note = { note in
            guard AppSettings.shared.profiles.contains(where: { $0.id == profile }) else { return true }
            let packed = note.packed
            UserDefaults.standard.set(packed.count <= Self.noteRoom ? packed : nil, forKey: Self.noteKey(profile))
            return true
        }
        LinkSyncTable.handBackLibrary(choices)
        books = (profile, choices, sealed)
        return (choices, sealed)
    }

    /// The book waits for the library's file.
    private var isSaveDue = false
    private func saveChoices() {
        isSaveDue = false
        // Deleted while the book waited: all it had is gone from here, and stays so.
        guard let books, AppSettings.shared.profiles.contains(where: { $0.id == books.profile }), books.choices.isChanged else { return }
        // The library first (BUG 635): closed in between, its old state would look like the newest choice made here. As long as there is
        // no room for it, the book waits too (BUG 848).
        if LibraryStore.shared.isUnsaved || LibraryFile.isFull { LibraryStore.shared.saveNow() }
        guard !LibraryFile.isFull else { isSaveDue = true; return }
        guard let data = books.choices.takeChanges(brief: true) else { return }
        UserDefaults.standard.set(data.packed, forKey: Self.bookKey(books.profile))
        if books.choices.written(choices) { UserDefaults.standard.removeObject(forKey: Self.noteKey(books.profile)) }
    }
    /// `now`: the book has to be written before anything else goes on.
    private func save(now: Bool = false) {
        guard let books else { return }
        if now { saveChoices() } else if books.choices.isChanged {
            isSaveDue = true
            LibraryStore.shared.onceSaved { [weak self] in self?.saveChoices() }
        }
        // Holds no key, only what tells whether one has changed. Still nobody else's business.
        if let data = books.sealed.takeChanges() { Self.secrets.write("book." + books.profile, String(decoding: data, as: UTF8.self)) }
    }

    private func changeProfile() {
        looking?.cancel()
        looking = nil
        if isSaveDue { saveChoices() }
        books = nil
        settled = nil
        LinkSyncTable.waitingForPlayer = []
        watched = false
        switchedAt = Date()
        CloudSync.shared.profileChanged()
        Task {
            try? await Task.sleep(for: .seconds(Self.profileSettles + 0.2))
            changed()
        }
    }

    // MARK: Changes here

    /// Pier was stopped with something noted: that is settled as soon as it can be, before the person changes it here and the change
    /// isn't seen (BUG 872).
    private var isNoteWaiting: Bool { settled != Self.profile && UserDefaults.standard.data(forKey: Self.noteKey(Self.profile)) != nil }

    private var isSteady: Bool { AppGates.isPastGates && Date().timeIntervalSince(switchedAt) > Self.profileSettles }

    /// Something in one of the stores may have changed. It is noted right away, so the moment is right even when the
    /// iPhone asks for it much later.
    func changed() {
        guard looking == nil else { return }
        looking = Task {
            // A title on screen moves all the time.
            try? await Task.sleep(for: .seconds(isNoteWaiting ? 0.2 : PlayerPresenter.shared.current == nil ? 1 : 20))
            // "Who's watching?" may stand there for hours.
            while !AppGates.isPastGates, !Task.isCancelled, isNoteWaiting { try? await Task.sleep(for: .seconds(0.5)) }
            guard !Task.isCancelled else { return }
            looking = nil
            // Who is watching isn't known yet.
            guard isSteady else { return retry() }
            let books = open()
            settled = Self.profile
            // A child's library is only in the caches, which tvOS may empty. This book is its other copy, and nobody is ever
            // given it: not GitHub (`CloudHome`), not an iPhone (`refusal`).
            let isChild = ParentalGate.isActive
            let shares = isChild || !books.choices.lines.isEmpty || CloudSync.shared.isSignedIn
            let seals = !isChild && (!books.sealed.lines.isEmpty || CloudSync.shared.isSealReady)
            guard shares || seals else { return }
            if shares { lookAtChoices(books.choices) }
            if seals { lookAtSealed(books.sealed) }
            save()
            watch()
        }
    }

    /// What came in for the title that was on screen, now that the player is gone. A moment later, so that the player has noted
    /// its own place first: one watched on here is newer and stays.
    func playerClosed(after wait: Duration = .seconds(1)) async {
        try? await Task.sleep(for: wait)
        guard !LinkSyncTable.waitingForPlayer.isEmpty, isSteady, PlayerPresenter.shared.current == nil else { return }
        let keys = LinkSyncTable.waitingForPlayer, book = open().choices
        LinkSyncTable.waitingForPlayer = []
        lookAtChoices(book)
        LinkSync.handAgain(book, choices, keys)
        save()
    }

    private func lookAtChoices(_ book: LinkBook) {
        let before = book.items, library = LibraryStore.shared
        if library.giveBackPlaces() { library.changed() }
        library.isTheirs(library.lent.filter { book.items["watchlist|" + $0].map { !$0.v.isNull } == true })
        LinkSync.look(book, choices, now: LinkSync.now)
        if library.mirror.isAnother == true || library.mirror.gone?.isEmpty == false || library.mirror.takenOff?.isEmpty == false, !library.isWaitingForAccount {
            // Seen now. What the book knows is saved first: closed in between, the library is only looked at this way again.
            save(now: true)
            (library.mirror.isAnother, library.mirror.gone, library.mirror.takenOff) = (nil, nil, nil)
            library.scheduleSave()
        }
        LinkSyncTable.dateWatching(book, before: before)
        if book.items != before, !ParentalGate.isActive { CloudSync.shared.changed() }
    }
    private func lookAtSealed(_ book: LinkBook) {
        let before = book.items
        AddonStore.shared.isTheirs(before.filter { $0.key.hasPrefix(CloudAddons.family) && !$0.value.v.isNull }.keys)
        LinkSync.look(book, sealed, now: LinkSync.now)
        if book.items != before, CloudSync.shared.isSealReady { CloudSync.shared.changed() }
    }

    /// The person ended a sign-in here. It stays ended, whatever the other devices send. True when it was shared with them.
    @discardableResult
    func signedOut(_ key: String) -> Bool {
        guard isSteady else { return false }
        let book = open().sealed, isShared = book.items[key].map { !$0.v.isNull } ?? false
        guard isShared || !book.lines.isEmpty || CloudSync.shared.isSealReady else { return false }
        book.refuse(key)
        save()
        return isShared
    }

    // MARK: The Harbor account

    /// Nothing can be read or written yet: nobody is picked, or their things are still loading.
    var isSettling: Bool { !AppGates.isPastGates || Date().timeIntervalSince(switchedAt) <= Self.profileSettles }
    /// The open profile's choices as they are right now, for GitHub. Never the sealed ones.
    func openForCloud() -> (book: LinkBook, table: LinkTable) {
        let book = open().choices
        lookAtChoices(book)
        return (book, choices)
    }
    /// Keys, sign-ins, the PIN and addons as they are right now, for the sealed file on GitHub.
    func openSealedForCloud() -> (book: LinkBook, table: LinkTable) {
        let book = open().sealed
        LinkSync.look(book, sealed, now: LinkSync.now)
        return (book, sealed)
    }
    func closeForCloud() {
        save()
        watch()
    }

    private func retry() {
        Task {
            try? await Task.sleep(for: .seconds(isNoteWaiting ? 0.1 : 5))
            changed()
        }
    }

    /// `@Observable` stores say once that something that was read has changed, so this asks again after every look.
    private func watch() {
        guard !watched else { return }
        watched = true
        withObservationTracking {
            for line in choices.lines + sealed.lines { _ = line.read() }
        } onChange: {
            Task { @MainActor in
                RemoteSync.shared.watched = false
                RemoteSync.shared.changed()
            }
        }
    }

    // MARK: Answering

    private func refusal(_ device: RemoteDevice) -> PhoneLinkHTTPResponse? {
        guard AppGates.isPastGates else { return .json(409, ["error": "profile", "message": "Choose a profile on the Apple TV first."]) }
        guard !ParentalGate.isActive else { return .json(403, ["error": "kids", "message": "The Apple TV is on a kids profile, which is not kept in sync."]) }
        guard device.sync != false else { return .json(403, ["error": "sync-off"]) }
        if let stranger = notTheirs(device) { return stranger }
        return isSteady ? nil : .json(503, ["error": "busy"])
    }

    /// An iPhone that isn't the open person's, or may not be, gets nothing of theirs and brings nothing.
    func notTheirs(_ device: RemoteDevice) -> PhoneLinkHTTPResponse? {
        if let owner = device.profile, owner != Self.profile {
            // Its profile was deleted: someone here has to let it in again. These are another person's lists and keys (BUG 657).
            guard AppSettings.shared.profiles.contains(where: { $0.id == owner }) else { return .json(401, ["error": "pair"]) }
            return .json(409, ["error": "profile", "message": "Another profile is open there."])
        }
        guard RemoteDevices.isUnsure(device) else { return nil }
        if asked.insert(device.id).inserted { RemoteOverlay.shared.show(notice: "Is \(device.name) yours? Choose Keep in Settings, iPhone Remote", seconds: 8) }
        return .json(409, ["error": "unsure", "message": "On the Apple TV, open Settings, iPhone Remote and choose Keep."])
    }

    private static func reply(_ status: Int, _ body: LinkValue) -> PhoneLinkHTTPResponse {
        PhoneLinkHTTPResponse(status: status, contentType: "application/json; charset=utf-8", body: body.data)
    }

    func answer(_ data: Data, from device: RemoteDevice) -> PhoneLinkHTTPResponse {
        if let refusal = refusal(device) { return refusal }
        guard let body = LinkValue(data: data) else { return .json(400, ["error": "invalid"]) }
        let host = LinkSync.Host(book: open().choices, table: choices, stremio: StremioAccount.shared.isSignedIn, peer: device.id)
        lookAtChoices(host.book)
        let before = host.book.items
        let given = LinkSync.answer(host, body)
        if host.book.items != before { CloudSync.shared.changed() }
        save()
        if given.status == 200 {
            RemoteDevices.update(device.id) { $0.profile = Self.profile; $0.syncedAt = Date(); $0.sure = true }
            watch()
        }
        return Self.reply(given.status, given.body)
    }

    /// Channel lists and keys. GET hands out a one-time key, POST exchanges sealed boxes.
    func vault(_ request: PhoneLinkHTTPRequest, from device: RemoteDevice) async -> PhoneLinkHTTPResponse {
        if let refusal = refusal(device) { return refusal }
        guard device.key != nil else { return .json(403, ["error": "key"]) }
        guard request.method == .post else { return .json(["pub": desk.offer(device.id)]) }
        let token = (request.header("authorization") ?? "").dropFirst(7).trimmingCharacters(in: .whitespaces)
        guard let body = LinkValue(data: request.body), let opened = desk.take(device.id, phoneKey: device.key, token: token, body: body) else {
            return .json(403, ["error": "sealed"])
        }
        let profile = Self.profile
        await keys.prepare(LinkSyncTable.playlistIdentities)
        // Working the keys out takes a moment, in which someone may have switched profile or forgotten the iPhone.
        guard let current = RemoteDevices.all.first(where: { $0.id == device.id && $0.tokenDigest == device.tokenDigest }) else { return .json(401, ["error": "pair"]) }
        guard profile == Self.profile else { return .json(503, ["error": "busy"]) }
        if let refusal = refusal(current) { return refusal }
        let host = LinkSync.Host(book: open().sealed, table: sealed, secret: true, first: current.met != true, gives: current.gives == true)
        let given = LinkSync.answer(host, opened.text)
        save()
        guard given.status == 200 else { return Self.reply(given.status, given.body) }
        if current.met != true { RemoteDevices.update(device.id) { $0.met = true } }
        return Self.reply(200, .object(opened.box.seal(.answer, given.body.data)))
    }
}

/// This device's key and the book about channel lists and keys, in the Keychain.
private struct LinkSecrets {
    private func item(_ account: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "io.github.dynnx.harbor.link", kSecAttrAccount: account]
    }
    func read(_ account: String) -> String? {
        var query = item(account)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    func write(_ account: String, _ value: String) {
        SecItemDelete(item(account) as CFDictionary)
        var new = item(account)
        new[kSecValueData] = Data(value.utf8)
        new[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(new as CFDictionary, nil)
    }
    func clear(_ account: String) { SecItemDelete(item(account) as CFDictionary) }
}
