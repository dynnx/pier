import Foundation

/// The place in an open book, and whether the book's own server should hear of it.
/// Opening a book is not reading: only a move is dated now, so an old place never looks new.
struct BookPlaces {
    private(set) var part: Int
    private(set) var fraction: Double
    /// When somebody last read on here.
    private(set) var date: Date
    /// The date of the place the book was opened at.
    private var opened: Date
    private var moved = false

    /// `kept` is the place that was found for the book; `part` and `fraction` say where that is in it.
    init(part: Int = 0, fraction: Double = 0, kept: BookPlace? = nil) {
        self.part = part
        self.fraction = fraction
        date = kept?.updatedAt ?? .distantPast
        opened = date
    }

    /// Also called when the same page is only drawn again.
    mutating func move(part: Int, fraction: Double, now: Date = Date()) {
        guard part != self.part || fraction != self.fraction else { return }
        self.part = part
        self.fraction = fraction
        date = now
        moved = true
    }

    /// Whether a place from the server is the one to go on from. A few seconds are the clocks.
    static func isNewer(_ theirs: BookPlace, than here: BookPlace?) -> Bool {
        guard let here, here.updatedAt > .distantPast else { return true }
        return theirs.updatedAt > here.updatedAt.addingTimeInterval(5)
    }

    /// Whether to send the place, once the server has said what it keeps. `part` is where `theirs` is in this book.
    func isNews(over theirs: BookPlace?, at part: Int?) -> Bool {
        guard let theirs else { return moved || opened > .distantPast }
        // Newer than what was opened here, and not gone to: it only gives way to a place further on.
        if theirs.updatedAt > opened.addingTimeInterval(5) { return moved && (self.part, fraction) >= (part ?? 0, theirs.fraction) }
        return moved || opened > theirs.updatedAt
    }
}
