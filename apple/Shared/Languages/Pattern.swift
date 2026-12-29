import Foundation

/// A regular expression made once, for the shared reading of sources. Never counts capitals unless it says so.
struct Pattern: @unchecked Sendable {
    let expression: NSRegularExpression
    init(_ pattern: String, capitals: Bool = false) {
        do { expression = try NSRegularExpression(pattern: pattern, options: capitals ? [] : .caseInsensitive) } catch { fatalError("Bad pattern \(pattern): \(error)") }
    }
    func matches(_ text: String) -> Bool { expression.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil }
    func dropped(from text: String, for new: String = " ") -> String {
        expression.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: text.utf16.count), withTemplate: new)
    }
    func replaced(in text: String, _ change: (String) -> String) -> String {
        let source = text as NSString, out = NSMutableString(string: text)
        for match in expression.matches(in: text, range: NSRange(location: 0, length: source.length)).reversed() {
            out.replaceCharacters(in: match.range, with: change(source.substring(with: match.range)))
        }
        return out as String
    }
    /// A whole word, or one of several with | between them.
    static func word(_ words: String) -> Pattern { Pattern(#"(?<![\p{L}\d])(?:"# + words + #")(?![\p{L}\d])"#) }
}
