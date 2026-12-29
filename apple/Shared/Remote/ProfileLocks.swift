import CommonCrypto
import Foundation

/// A grown-up's profile that has a PIN arrives locked on a new device (BUG 547, part B). How it is stored and which ways lead in:
/// swarm/plans/profile-arrives-locked.md, parts 1 to 3. Times are GitHub's, in milliseconds, never this device's.
enum ProfileLocks {
    /// Whether this app says in the account that a profile has a PIN. An app that knows nothing of it opens every profile as before.
    /// Asking and waiting only ever follow a lock.
    static let writesLocks = true

    static let lock = "lock|", ask = "ask|", wait = "wait|"
    static let answerCounts = 10 * 60_000.0, waitTakes = 24 * 3_600_000.0

    /// The last line of the page, below the ways that are offered.
    static let lastWay = "None of these works"

    /// The next item under this key: always newer than the one it replaces.
    static func item(_ value: LinkValue, after held: LinkItem?, now: Double) -> LinkItem { LinkItem(at: max(now, (held?.at ?? 0) + 1), v: value) }
}

/// `lock|<profile>`: whether it has a PIN on some device. The PIN itself, or anything made from it, is never in here.
struct ProfileLock: Equatable, Sendable {
    var hasPin: Bool
    var code: RecoveryCode?
    /// Written for a child's profile: it is a grown-up's PIN that keeps the child in, and says nothing about one who has grown up.
    var isChilds: Bool

    init(hasPin: Bool, code: RecoveryCode? = nil, isChilds: Bool = false) { (self.hasPin, self.code, self.isChilds) = (hasPin, hasPin ? code : nil, isChilds) }
    /// Nil when it can't be read. That is no lock for a profile that arrives, and never opens one that is locked already.
    init?(_ value: LinkValue?) {
        guard let pin = value?["pin"]?.bool else { return nil }
        self.init(hasPin: pin, code: RecoveryCode(value?["code"]), isChilds: value?["kid"]?.bool == true)
    }
    var value: LinkValue {
        var out: [String: LinkValue] = ["pin": .bool(hasPin)]
        if let code { out["code"] = code.value }
        if isChilds { out["kid"] = .bool(true) }
        return .object(out)
    }
}

/// What the account knows about a recovery code: enough to check one, not to read it.
struct RecoveryCode: Equatable, Sendable {
    static let standardRounds = 600_000
    private static let letters = Array("ABCDEFGHJKMNPQRSTVWXYZ23456789")
    var salt: Data, rounds: Int, hash: Data

    /// A new one to write down, as `XXXX-XXXX-XXXX-XXXX`.
    static func make() -> String {
        var random = SystemRandomNumberGenerator()
        return (0..<4).map { _ in String((0..<4).map { _ in letters.randomElement(using: &random)! }) }.joined(separator: "-")
    }
    /// However it was typed. Nil when it can't be one.
    static func plain(_ typed: String) -> String? {
        let words = typed.uppercased().filter { !$0.isWhitespace && !"-\u{2010}\u{2011}\u{2012}\u{2013}\u{2014}".contains($0) }
        return words.count == 16 && words.allSatisfy(letters.contains) ? words : nil
    }

    /// Takes about a second: not for the main thread.
    init?(_ code: String, rounds: Int = standardRounds) {
        guard let words = Self.plain(code) else { return nil }
        let salt = Data((0..<16).map { _ in UInt8.random(in: .min ... .max) })
        guard let hash = Self.hash(words, salt, rounds) else { return nil }
        (self.salt, self.rounds, self.hash) = (salt, rounds, hash)
    }
    init?(_ value: LinkValue?) {
        guard let salt = value?["salt"]?.string.flatMap({ Data(base64Encoded: $0) }), (8...64).contains(salt.count),
              let rounds = value?["rounds"]?.number, (100_000...10_000_000).contains(rounds), rounds == rounds.rounded(),
              let hash = value?["hash"]?.string.flatMap({ Data(base64Encoded: $0) }), hash.count == 32 else { return nil }
        (self.salt, self.rounds, self.hash) = (salt, Int(rounds), hash)
    }
    var value: LinkValue { .object(["salt": .string(salt.base64EncodedString()), "rounds": .number(Double(rounds)), "hash": .string(hash.base64EncodedString())]) }

    func fits(_ typed: String) -> Bool {
        guard let words = Self.plain(typed), let made = Self.hash(words, salt, rounds) else { return false }
        return zip(made, hash).reduce(0) { $0 | ($1.0 ^ $1.1) } == 0
    }
    private static func hash(_ words: String, _ salt: Data, _ rounds: Int) -> Data? {
        let salt = [UInt8](salt)
        var out = [UInt8](repeating: 0, count: 32)
        let status = CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), words, words.utf8.count, salt, salt.count,
                                          CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(rounds), &out, out.count)
        return status == kCCSuccess ? Data(out) : nil
    }
}

/// Whom an asking or a wait is for: the profile that would really open. Whose lock it is, is in the key. A yes counts for nobody else.
struct UnlockTarget: Codable, Equatable, Sendable {
    /// The shared id, and the name exactly as the account's card has it.
    var id: String, name: String

    init?(id: String?, name: String?) {
        guard let id, let name, !id.isEmpty, id.utf16.count <= 64, !name.isEmpty, name.utf16.count <= 200 else { return nil }
        (self.id, self.name) = (id, name)
    }
    init?(_ value: LinkValue?) { self.init(id: value?["id"]?.string, name: value?["name"]?.string) }
    var value: LinkValue { .object(["id": .string(id), "name": .string(name)]) }
    /// Letter by letter, as the other apps compare it.
    static func == (a: Self, b: Self) -> Bool { a.id.utf16.elementsEqual(b.id.utf16) && a.name.utf16.elementsEqual(b.name.utf16) }
}

/// `ask|<profile>`: a locked device asks to be let in, one that has the PIN answers.
struct UnlockAsk: Equatable, Sendable {
    enum State: String, Sendable { case asked, yes, no, used }
    var id = UUID().uuidString.lowercased(), from: String?, at: Double, state = State.asked
    var opens: UnlockTarget?
    /// It says whom it is for, but that can't be read: nobody can allow it.
    private(set) var isUnclear = false

    init(from: String?, at: Double, opens: UnlockTarget? = nil) { (self.from, self.at, self.opens) = (from, at, opens) }
    init?(_ value: LinkValue?) {
        guard let value, let id = value["id"]?.string, !id.isEmpty, id.count <= 64, let at = value["t"]?.number, at.isFinite,
              let state = value["state"]?.string.flatMap(State.init) else { return nil }
        (self.id, self.at, self.state, from, opens) = (id, at, state, value["from"]?.text(40), UnlockTarget(value["opens"]))
        isUnclear = opens == nil && value["opens"] != nil
    }
    var value: LinkValue { ProfileLocks.value(id, from, at, state.rawValue, opens) }

    /// Still to be answered, or answered in time.
    func counts(at now: Double) -> Bool { now >= at - 60_000 && now - at <= ProfileLocks.answerCounts }
    /// Whether the device that asked as `mine` may go in now. Once: it writes `used` before it opens.
    func opens(_ mine: String, at now: Double) -> Bool { state == .yes && id == mine && counts(at: now) }
}

/// `wait|<profile>`: the last way in. Every device tells a grown-up about it until it was used, and any of them can stop it.
struct UnlockWait: Equatable, Sendable {
    enum State: String, Sendable { case running, stopped, done }
    var id = UUID().uuidString.lowercased(), from: String?, at: Double, state = State.running
    var opens: UnlockTarget?
    /// Who else opens with it (BUG 882).
    var also: [UnlockTarget] = []

    init(from: String?, at: Double, opens: UnlockTarget? = nil, also: [UnlockTarget] = []) { (self.from, self.at, self.opens, self.also) = (from, at, opens, also) }
    init?(_ value: LinkValue?) {
        guard let value, let id = value["id"]?.string, !id.isEmpty, id.count <= 64, let at = value["t"]?.number, at.isFinite,
              let state = value["state"]?.string.flatMap(State.init) else { return nil }
        (self.id, self.at, self.state, from, opens) = (id, at, state, value["from"]?.text(40), UnlockTarget(value["opens"]))
        also = (value["also"]?.array ?? []).prefix(20).compactMap { UnlockTarget($0) }
    }
    var value: LinkValue {
        guard !also.isEmpty, case .object(var all) = ProfileLocks.value(id, from, at, state.rawValue, opens) else { return ProfileLocks.value(id, from, at, state.rawValue, opens) }
        all["also"] = .array(also.map(\.value))
        return .object(all)
    }

    var ends: Double { at + ProfileLocks.waitTakes }
    func opens(_ mine: String, at now: Double) -> Bool { state == .running && id == mine && now >= ends }
    /// Whether another one may start: only a day after the last one began, unless that was used.
    static func mayStart(after held: UnlockWait?, at now: Double) -> Bool {
        guard let held else { return true }
        return switch held.state {
        // One that ran out and wasn't used: its device may be gone. The new one is told everywhere again.
        case .running, .stopped: now >= held.ends
        case .done: true
        }
    }
}

/// What time GitHub says it is, from its last answer. This device's own clock can be moved, and so is never asked.
final class GitHubClock: @unchecked Sendable {
    private let lock = NSLock()
    private var said: (time: Double, at: Double)?
    private static var up: Double { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e6 }
    private static let form: DateFormatter = {
        let form = DateFormatter()
        form.locale = Locale(identifier: "en_US_POSIX")
        form.timeZone = TimeZone(identifier: "GMT")
        form.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return form
    }()

    /// The `Date` line of an answer.
    func hear(_ line: String?) {
        guard let time = line.flatMap(Self.form.date(from:)) else { return }
        lock.withLock { said = (time.timeIntervalSince1970 * 1000, Self.up) }
    }
    /// In milliseconds. Nil before the first answer.
    var now: Double? { lock.withLock { said.map { $0.time + Self.up - $0.at } } }
}

/// A locked device asks to open a profile. The PIN for that is here.
struct UnlockQuestion: Identifiable, Equatable, Sendable {
    enum Whom: Equatable, Sendable {
        /// By this device's own name for it, never the one that was sent.
        case named(String, leavesChild: Bool)
        /// The asking doesn't say. A yes to it opens nothing on an updated device.
        case unsaid(leavesChild: Bool)
        /// Not here, or known by another name here. Nobody can say yes to it.
        case unknown
    }
    /// Of the asking, and whose lock it is, on this device.
    var id: String, profile: String
    var whom: Whom, from: String?

    var canAnswer: Bool { whom != .unknown }
    var text: String {
        let device = from ?? "another device"
        return switch whom {
        case .named(let name, let leavesChild): "Allow \(device) to open \(name)'s profile?" + (leavesChild ? " A child's profile is open there." : "")
        case .unsaid(let leavesChild): leavesChild ? "Allow \(device) to leave this child's profile?" : "Allow \(device) to open a profile?"
        case .unknown: "This profile isn't on this device yet. Sync and try again."
        }
    }
}

extension ProfileLocks {
    /// "Ann, Bo and Cem". The system puts a comma before the "and" on some devices.
    static func list(_ names: [String]) -> String { names.count < 2 ? names.joined() : names.dropLast().joined(separator: ", ") + " and " + names.last! }
}

/// A profile can be opened somewhere when the 24 hours are over. Said until that has happened or was stopped.
struct UnlockNotice: Identifiable, Equatable, Sendable {
    var id: String
    /// The shared id.
    var profile: String
    var name: String, from: String?, ends: Date
    /// The 24 hours are over: only a stop keeps it shut.
    var isOver: Bool
    /// This device's name for the profile that would open. Nil when it isn't said, or isn't known here.
    var opens: String?
    /// The names of the others that would open with it.
    var also: [String] = []
    var text: String {
        let device = from ?? "Another device", day = isOver ? "now" : "from " + ends.formatted(.dateTime.weekday(.wide).hour().minute())
        if let opens, !also.isEmpty { return "\(device) can open the profiles \(ProfileLocks.list([opens] + also)) \(day)." }
        return opens.map { "\(device) can open \($0)'s profile \(day)." } ?? "\(device) can set a new PIN for \(name) \(day)."
    }
}

/// How far a way in is, after a fresh look at the account.
enum UnlockStep: Equatable, Sendable {
    /// It couldn't be looked at.
    case offline
    case waiting
    case refused
    /// Too late, or somebody else asked meanwhile.
    case over
    /// Not before then.
    case stopped(until: Date)
    case runs(until: Date, from: String?)
    /// Go in now. It is used up.
    case open

    /// The time it names is over, so it has to be looked at again.
    func isDue(at now: Date) -> Bool {
        switch self {
        case .stopped(let until), .runs(let until, _): until <= now
        default: false
        }
    }
}

/// Who is in front of the page. A yes lets in only those who were there when it was asked for and still are.
struct LockVisit: Equatable, Sendable {
    private var count = 0
    private(set) var isAway = false
    /// Nil while nobody is there.
    var now: Int? { isAway ? nil : count }

    /// Going to the background ends the visit, coming back begins another.
    mutating func change(isAway: Bool) {
        if isAway, !self.isAway { count += 1 }
        self.isAway = isAway
    }
    func lets(_ step: UnlockStep, askedIn visit: Int?) -> Bool { step == .open && visit != nil && visit == now }
}

private extension ProfileLocks {
    static func value(_ id: String, _ from: String?, _ at: Double, _ state: String, _ opens: UnlockTarget?) -> LinkValue {
        var out: [String: LinkValue] = ["id": .string(id), "t": .number(at), "state": .string(state)]
        if let from, !from.isEmpty { out["from"] = .string(String(from.prefix(40))) }
        if let opens { out["opens"] = opens.value }
        return .object(out)
    }
}
