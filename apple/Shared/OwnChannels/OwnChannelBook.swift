import Foundation

/// The channels a person made, as they are kept: with what was deleted by hand, and when.
struct OwnChannelBook: Codable, Equatable {
    var channels: [OwnChannel] = []
    var gone: [String: Int] = [:]

    init() {}
    init(from decoder: Decoder) throws {
        // Checked as what another device sends: one that can't be read costs nothing but itself.
        let value = try LinkValue(from: decoder)
        guard let rows = value["channels"]?.array else { throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "no channels")) }
        channels = rows.compactMap(OwnChannel.init)
        gone = (value["gone"]?.object ?? [:]).compactMapValues { OwnChannel.whole($0, 1, 8_640_000_000_000_000) }
    }

    func channel(_ id: String) -> OwnChannel? { channels.first { $0.id == id } }

    mutating func delete(_ id: String, now: Int) {
        guard let held = channel(id) else { return }
        channels.removeAll { $0.id == id }
        gone[id] = max(now, held.at + 1)
        if gone.count > 60 { gone = Dictionary(uniqueKeysWithValues: gone.sorted { $0.value > $1.value }.prefix(60).map { ($0.key, $0.value) }) }
    }
    /// What the person's other devices changed: null for one that was deleted there.
    mutating func place(_ id: String, _ value: LinkValue) {
        if value.isNull { return channels.removeAll { $0.id == id } }
        guard let new = OwnChannel(value), new.id == id else { return }
        if let i = channels.firstIndex(where: { $0.id == id }) { channels[i] = new } else {
            guard channels.count < OwnChannel.maxChannels * 2 else { return }
            channels.append(new)
        }
        gone[id] = nil
    }

    /// One value each, so that all of a person's devices show the same thing at the same time. The newest change wins. A newer Pier may keep more in
    /// a channel than is read here: only its time says it changed, so what came is passed on as it was.
    @MainActor static func line(_ family: String = "channel|", read: @escaping () -> OwnChannelBook, write: @escaping (OwnChannelBook) -> Void) -> LinkLine {
        func id(_ key: String) -> String { String(key.dropFirst(family.count)) }
        var line = LinkLine(key: family, read: {
            Dictionary(read().channels.compactMap { channel in LinkValue(channel).map { (family + channel.id, $0) } }) { $1 }
        }, write: { changes in
            var book = read()
            for (key, value) in changes { book.place(id(key), value) }
            write(book)
        })
        line.mark = { $0["at"] ?? .null }
        line.when = { key in
            let book = read()
            return (book.channel(id(key))?.at ?? book.gone[id(key)]).map(Double.init)
        }
        line.isDated = true
        // That one isn't here says nothing, unless somebody deleted it here.
        line.away = { read().gone[id($0)] == nil }
        return line
    }
}
