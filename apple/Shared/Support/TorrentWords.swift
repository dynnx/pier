import Foundation

extension String {
    /// A magnet link, a piece of one, a torrent file's address or a torrent's hash, also one still being typed. What a person looks
    /// for goes to add-ons and search services, and none of this may: it never leaves as search words. Names people make up mix
    /// letters and digits too ("beef2024"), so a piece of a hash has to be long. The computers' rule: `isTorrentWords` in magnet.ts.
    var isTorrentWords: Bool {
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        if text.has("^magnet:|^[a-f0-9]{40}$|^[a-z2-7]{32}$|magnet(:|%3a)|\\bbt[im]h(:|%3a)|[?&](xt|dn|tr)=|^[^\\s?#]+\\.torrent([?#]\\S*)?$") { return true }
        // A hash copied in groups: "0123 4567 89ab …".
        let joined = text.replacingOccurrences(of: "[\\s-]+", with: "", options: .regularExpression)
        if joined.has("^[a-f0-9]{40}$"), joined.isMixed { return true }
        return split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.contains { word in
            let word = String(word)
            return word.has("[a-f0-9]{40}") || word.isMixed && (word.has("^[a-f0-9]{20,}$") || word.has("^[a-z2-7]{20,}$") && word.has("[0-9][a-z]+[0-9]+[a-z]+[0-9]"))
        }
    }

    /// What is typed or pasted that is never looked up: a torrent, or an address, which can hold a key. The addresses of pages
    /// everybody can open may be. The computers' `isPastedLink`. Manga sources find a title by its address, so they only ask `staysHere`.
    var isPastedLink: Bool {
        if isTorrentWords { return true }
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        if text.has("[a-z][a-z0-9+.-]*://\\S") { return text.has("\\s") || !text.has(Self.publicPage) }
        if text.isHomeAddress { return true }
        // The same without "https://": "films.example/a/b" or "films.example/a.mkv". The keyboard makes the first letter a capital.
        // With more capitals it can be two titles ("Dr.No/Dr.Who"), so there it takes more of an address.
        let site = #"([a-z0-9-]+\.)+[a-z]{2,}(:[0-9]+)?"#
        return text.range(of: #"^[A-Z]?([a-z0-9-]+\.)+[a-z]{2,}(:[0-9]+)?/\S*[./?=]\S*$"#, options: .regularExpression) != nil
            || text.has("^" + site + #"/(\S*[/?=]\S*|\S*\.(mkv|mp4|avi|mov|m4v|webm|ts|m3u8?|mpd|mp3|m4b|zip|rar|cbz|epub|pdf))$"#)
            || text.has(#"(^|\s)"# + site + #"(/\S*)?[?#]\S*=\S"#)
    }

    /// Never sent anywhere, not even to a source that finds titles by their address: the key of the person's own streaming server.
    var staysHere: Bool { isTorrentWords || isHomeAddress }

    /// The address of something at home or behind a password, with or without "http://", as it stands in a streaming server's field:
    /// "192.168.1.5:11470/key". Titles have dots, colons and slashes too ("11.22.63", "2:22", "Face/Off", "Space:1999/1975").
    private var isHomeAddress: Bool {
        let number = #"([0-9]{1,3}\.){3}[0-9]{1,3}"#, six = #"\[[0-9a-f.]*:[0-9a-f.]*:[0-9a-f:.]*(%[^\]\s]+)?\]"#
        let start = #"(?<![a-z0-9._-])"#
        return has(start + "(" + number + "|" + six + #"|localhost|([a-z0-9_-]+\.)+(local|localhost|lan|internal|home\.arpa))\.?[/\\?#:]\S"#)
            // Any name with a port and more behind it: "my-mac:11470/key", "nas:80/key".
            || has(start + #"[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*:[0-9]{2,5}[/\\](?![0-9]{1,4}(\s|$))\S"#)
            // "name:password@home.example"
            || has(#"(^|[\s/])[^\s:/@]+:[^\s/@]*@([a-z0-9_-]+\.)+[a-z0-9]{2,}"#)
            || has(#"[^\s/]@("# + number + "|" + six + #"|localhost|[a-z0-9_-]+:[0-9]{4,5})"#)
    }

    private static let publicPage = "^https?://([a-z0-9_-]+\\.)*(youtube\\.com|youtu\\.be|spotify\\.com|music\\.apple\\.com|soundcloud\\.com|bandcamp\\.com|imdb\\.com"
        + "|themoviedb\\.org|anilist\\.co|myanimelist\\.net|mangadex\\.org|goodreads\\.com|openlibrary\\.org|steampowered\\.com)(?=[/?#]|$)"
    private var isMixed: Bool { has("[0-9]") && has("[a-z]") }
    private func has(_ pattern: String) -> Bool { range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
}
