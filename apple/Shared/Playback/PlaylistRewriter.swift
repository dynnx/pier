import Foundation

// One file for the iPhone and the Apple TV (apple/Shared).

/// Turns every address in an HLS or DASH list into one of the relay's own (HeaderRelay).
enum PlaylistRewriter {
    enum Kind { case hls, dash }

    /// What the first bytes of an answer are. nil: too few to tell yet.
    static func kind(of start: Data, ended: Bool) -> Kind?? {
        let text = start.drop { [0xEF, 0xBB, 0xBF, 0x20, 0x09, 0x0A, 0x0D].contains($0) }.prefix(4096)
        let mark = Data("#EXTM3U".utf8)
        if text.starts(with: mark) { return .some(.hls) }
        if text.count < mark.count, mark.starts(with: text), !ended { return nil }
        guard text.first == UInt8(ascii: "<") else { return .some(nil) }
        if text.range(of: Data("<MPD".utf8)) != nil { return .some(.dash) }
        return text.count < 4096 && !ended ? nil : .some(nil)
    }

    /// `file` gives the relay's address for one file, `folder` for everything below an address that ends in "/".
    static func rewrite(_ text: String, _ kind: Kind, base: URL, file: (String) -> String, folder: (String) -> String) -> String {
        switch kind {
        case .hls: return hls(text, base: base, file: file)
        case .dash: return dash(text, base: base, folder: folder)
        }
    }

    /// An address that can't be read: the player gets a not-found for it.
    private static let nowhere = "/"

    // MARK: HLS

    private static let quoted = try! NSRegularExpression(pattern: #"(?:URI|X-ASSET-LIST)="([^"]*)""#)

    private static func hls(_ text: String, base: URL, file: (String) -> String) -> String {
        func local(_ address: String) -> String {
            guard !address.isEmpty else { return address }
            guard let url = HeaderRules.address(address, relativeTo: base) else { return nowhere }
            // "data:" and "skd:" are no web addresses.
            return isWeb(url) ? file(url.absoluteString) : address
        }
        // By scalars: "\r\n" is one Character.
        return text.unicodeScalars.split(separator: "\n", omittingEmptySubsequences: false).map { part -> String in
            var line = String(part), end = ""
            if line.unicodeScalars.last == "\r" { line.unicodeScalars.removeLast(); end = "\r" }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("#") { return replace(quoted, in: line, local) + end }
            return local(trimmed) + end
        }.joined(separator: "\n")
    }

    // MARK: DASH

    private static let head = try! NSRegularExpression(pattern: #"<MPD\b[^>]*>"#)
    private static let bases = try! NSRegularExpression(pattern: #"<(?:BaseURL|Location|PatchLocation)\b[^>]*>\s*(?:<!\[CDATA\[)?([^<\]]*)"#)
    private static let attributes = try! NSRegularExpression(pattern: #"\s(?:media|initialization|sourceURL|index|bitstreamSwitching|xlink:href)="([^"]*)""#)

    /// Addresses here can be patterns ("$Number$.m4s") and are joined by the player, so folders are swapped and what comes
    /// after them stays. Plain relative ones are left to the player: the folder before them is already the relay's.
    private static func dash(_ text: String, base: URL, folder: (String) -> String) -> String {
        func split(_ address: String) -> (folder: Substring, rest: Substring) {
            let end = address.firstIndex { $0 == "$" || $0 == "?" } ?? address.endIndex
            guard let slash = address[..<end].lastIndex(of: "/") else { return ("", address[...]) }
            return (address[...slash], address[address.index(after: slash)...])
        }
        func local(_ escaped: String, always: Bool) -> String {
            let address = escaped.replacingOccurrences(of: "&amp;", with: "&").trimmingCharacters(in: .whitespacesAndNewlines)
            guard always || address.hasPrefix("/") || address.contains("../") || address.range(of: #"^[A-Za-z][A-Za-z0-9+.-]*:"#, options: .regularExpression) != nil else { return escaped }
            let parts = split(address)
            guard let url = HeaderRules.address(parts.folder.isEmpty ? "." : String(parts.folder), relativeTo: base) else { return nowhere }
            guard isWeb(url) else { return escaped }
            return folder(url.absoluteString) + parts.rest.replacingOccurrences(of: "&", with: "&amp;")
        }
        let first = text.range(of: "<Period")?.lowerBound ?? text.endIndex
        var top = String(text[..<first]), rest = String(text[first...])
        if bases.firstMatch(in: top, range: NSRange(top.startIndex..., in: top)) == nil || !top.contains("<BaseURL") {
            if let match = head.firstMatch(in: top, range: NSRange(top.startIndex..., in: top)), let range = Range(match.range, in: top) {
                top.insert(contentsOf: "<BaseURL>./</BaseURL>", at: range.upperBound)
            }
        }
        top = replace(bases, in: top) { local($0, always: true) }
        rest = replace(bases, in: rest) { local($0, always: false) }
        rest = replace(attributes, in: rest) { local($0, always: false) }
        return top + rest
    }

    // MARK: Parts

    private static func isWeb(_ url: URL) -> Bool { ["http", "https"].contains(url.scheme?.lowercased() ?? "") }

    /// Replaces the first group of every match.
    private static func replace(_ pattern: NSRegularExpression, in text: String, _ change: (String) -> String) -> String {
        let source = text as NSString
        var out = "", at = 0
        for match in pattern.matches(in: text, range: NSRange(location: 0, length: source.length)) {
            let group = match.range(at: 1)
            out += source.substring(with: NSRange(location: at, length: group.location - at)) + change(source.substring(with: group))
            at = group.location + group.length
        }
        return out + source.substring(from: at)
    }
}
