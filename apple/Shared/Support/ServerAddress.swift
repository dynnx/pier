import Foundation

extension String {
    /// A streaming server's address that says more than where it is. Pier's own server on a computer has its private key behind
    /// the port (BUG 813), and that never goes into a backup. Neither does what can't be read as an address: with a mistyped sign
    /// before the key ("192.168.1.5:11470\key") it still holds it. Only a clean one, without a key, may.
    var holdsServerKey: Bool {
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        return !text.isEmpty && !text.serverRest.trimmingCharacters(in: CharacterSet(charactersIn: "/")).isServerPlace
    }

    /// One with a key that can work: where it is can be read.
    var hasServerKey: Bool { holdsServerKey && serverPlace != nil }

    /// Only the computer and its port. Nil where that can't be told from a key.
    var serverPlace: String? {
        let front = trimmingCharacters(in: .whitespacesAndNewlines).serverRest.prefix { !"/?#".contains($0) }
        guard let at = front.lastIndex(of: "@") else { return String(front).isServerPlace ? String(front) : nil }
        // "name:password@home.example". A lone word behind the @ may as well be the key.
        let place = String(front[front.index(after: at)...])
        return place.isServerPlace && (place.contains(".") || place.contains(":")) ? place : nil
    }

    /// How it is shown. One without a key as it was typed.
    var shownServer: String { holdsServerKey ? serverPlace ?? ServerKey.unreadable : self }

    private var serverRest: String { range(of: "^[A-Za-z][A-Za-z0-9+.-]*://", options: .regularExpression).map { String(self[$0.upperBound...]) } ?? self }

    /// "192.168.1.5:11470", "my-mac.local", "[fd00::5]:11470". "192.168.1.5key" is no name.
    private var isServerPlace: Bool {
        let host = #"([0-9]{1,3}\.){3}[0-9]{1,3}|(?!([0-9]{1,3}\.){3}[0-9])([\p{L}\p{N}_-]+\.)*[\p{L}\p{N}_-]*[\p{L}_][\p{L}\p{N}_-]*\.?|\[[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*(%[0-9A-Za-z_-]+)?\]"#
        guard let found = range(of: "^(" + host + ")(:[0-9]{1,5})?$", options: .regularExpression), found == startIndex..<endIndex else { return false }
        guard let colon = lastIndex(of: ":"), let port = Int(self[index(after: colon)...]) else { return true }
        return port <= 65535
    }
}

enum ServerKey {
    /// Said after a restore from a backup that had such an address, and by the field until one with a key is in it again.
    static let again = "Add your streaming server's address again. Its private key isn't kept in backups."
    static let unreadable = "Address not readable"
}
