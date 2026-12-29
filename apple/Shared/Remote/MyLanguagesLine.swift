import Foundation

/// "Languages I understand" is told only when somebody chose it. Until then `read` gives nil and each device goes by its own language, which is
/// worked out when it is read, never kept and never told: a device that was updated later brought back a language that was taken off by hand.
extension MyLanguages {
    /// As every Pier keeps it: English names, best first (KEYS.md).
    @MainActor static func line(read: @escaping () -> [String]?, write: @escaping ([String]?) -> Void) -> LinkLine {
        line("set|web|preferredLanguages", read: read, write: write, tell: names, hear: codes)
    }
    /// As iPhones up to 1060409 keep it: codes.
    @MainActor static func olderLine(read: @escaping () -> [String]?, write: @escaping ([String]?) -> Void) -> LinkLine {
        line("set|ios|preferredLanguages", read: read, write: write, tell: { $0 }, hear: { $0 })
    }
    @MainActor private static func line(_ key: String, read: @escaping () -> [String]?, write: @escaping ([String]?) -> Void,
                                        tell: @escaping ([String]) -> [String], hear: @escaping ([String]) -> [String]) -> LinkLine {
        // Without a start: the device's language chosen by hand is a choice too.
        var line = LinkLine(key: key, read: { read().map { [key: .array(tell($0).map(LinkValue.string))] } ?? [:] }, write: { new in
            guard let v = new[key] else { return }
            if v.isNull { return write(nil) }
            guard let sent = v.array, sent.count <= 60 else { return }
            let texts = sent.compactMap { $0.text(60) }
            guard texts.count == sent.count else { return }
            write(hear(texts))
        }, start: .null)
        // Nothing chosen here (any more) is no news for the others.
        line.away = { _ in read() == nil }
        return line
    }
}
