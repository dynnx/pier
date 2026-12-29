import Foundation

/// What somebody made of a child's profile (BUG 603). How it is stored and asked: swarm/plans/profile-arrives-locked.md, part 8.
enum ChildChange: Codable, Equatable, Sendable {
    case age(Int), grownUp, gone

    /// From a profile's card. Nil when there is none.
    init?(card: LinkValue?) {
        guard let card else { return nil }
        if card.isNull { self = .gone; return }
        guard card.object != nil else { return nil }
        guard let kid = card["kid"], kid.object != nil else { self = .grownUp; return }
        self = .age(Int(max(0, min(99, kid["age"]?.number ?? 0))))
    }
    var isChild: Bool { if case .age = self { true } else { false } }
}

/// Who made it so, beside the card as `by|<profile>`. It only counts while it fits the card: an older Pier leaves it as it was.
struct ChildMark: Equatable, Sendable {
    static let family = "by|"
    var id: String
    /// The device's name.
    var from: String?
    var change: ChildChange
    /// Made with a grown-up's PIN, and whose: their shared id.
    var isAllowed = false, who: String?

    init(id: String = UUID().uuidString.lowercased(), from: String?, change: ChildChange, isAllowed: Bool, who: String?) {
        (self.id, self.from, self.change, self.isAllowed, self.who) = (id, from, change, isAllowed, who)
    }
    init?(_ value: LinkValue?) {
        guard let value, let id = value["id"]?.string, !id.isEmpty, id.count <= 64, let made = value["is"] else { return nil }
        switch made.string {
        case "gone": change = .gone
        case "grown": change = .grownUp
        default:
            guard let age = made["age"]?.number else { return nil }
            change = .age(Int(max(0, min(99, age))))
        }
        self.id = id
        from = value["from"]?.text(40)
        isAllowed = value["ok"]?.bool == true
        who = value["who"]?.string
    }
    var value: LinkValue {
        let made: LinkValue = switch change {
        case .age(let age): .object(["age": .number(Double(age))])
        case .grownUp: .string("grown")
        case .gone: .string("gone")
        }
        var out: [String: LinkValue] = ["id": .string(id), "is": made, "ok": .bool(isAllowed)]
        if let from, !from.isEmpty { out["from"] = .string(String(from.prefix(40))) }
        if let who { out["who"] = .string(who) }
        return .object(out)
    }
}

/// Shown in a grown-up's profile: another device removed a child's profile or loosened it, and here a PIN keeps it as it was.
struct ChildQuestion: Identifiable, Equatable, Sendable {
    /// The profile on this device.
    var id: String
    var name: String
    var change: ChildChange
    /// Where, if it is known.
    var from: String?
    /// The age that counts here until it is answered.
    var age: Int?

    private var place: String { from.map { "on \($0)" } ?? "on another device" }
    var text: String {
        switch change {
        case .gone: "\(name) was removed \(place). Remove it here too?"
        case .age(let age): "\(name)'s age limit was changed to \(age) \(place). Do the same here?"
        case .grownUp: "\(name) was made a grown-up's profile \(place). Do the same here?"
        }
    }
    var useTitle: String { change == .gone ? "Remove" : "Do the same" }
    var keepTitle: String {
        switch change {
        case .gone: "Keep"
        case .age: age.map { "Keep \($0)" } ?? "Keep"
        case .grownUp: "Keep the limits"
        }
    }
}

/// A first PIN that somebody set on another device, as `pinned|<profile>`. Said once on every device where a child is.
struct PinNews: Codable, Equatable, Identifiable, Sendable {
    static let family = "pinned|"
    var id: String
    var name: String
    var from: String?
    var text: String { "A PIN was set for \(name) on \(from ?? "another device")." }
}
