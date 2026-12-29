import UIKit

/// Keeps what has focus on the screen. A page only scrolls when focus moves: when rows above it come in or grow
/// afterwards, or turn out lower than guessed, the focused card is off the screen and the remote seems dead.
@MainActor
final class FocusKeeper {
    static let shared = FocusKeeper()
    private static let pause: TimeInterval = 0.2
    private static let maxTries = 6

    private var timer: Timer?
    private var seen: (item: ObjectIdentifier, frame: CGRect)?
    private var tries = 0
    private var sideTries = 0
    private var lost = 0
    private let hadFocus = NSHashTable<UIViewController>.weakObjects()
    private weak var lostOn: UIViewController?
    private var height: CGFloat = 0
    private var offset: CGFloat = 0

    func start() {
        guard timer == nil else { return }
        let timer = Timer(timeInterval: Self.pause, repeats: true) { _ in MainActor.assumeIsolated { FocusKeeper.shared.look() } }
        timer.tolerance = 0.05
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        NotificationCenter.default.addObserver(forName: UIFocusSystem.didUpdateNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                let context = note.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext
                if context?.focusHeading.isEmpty == false { FocusKeeper.moves += 1 }
            }
        }
    }

    /// How often the viewer moved the light.
    private(set) static var moves = 0

    /// Asks for the light for a page's button until it is there. While a page loads it has nothing to light, and the system gives the
    /// light to its own menu, which kids and the classic look have. The bar at the top never gives it back (BUG 919); the sidebar
    /// only when it closes, up to some seconds later, and then to the first thing on the page. Neither gives it away when the page as
    /// a whole asks, only for one button. A viewer who moves the light meanwhile decides.
    static func bring(turns: Int = 100, pause: Int = 100, moves: @MainActor () -> Int = { FocusKeeper.moves }, isThere: () -> Bool, ask: () async -> Void) async {
        let before = moves()
        for turn in 0..<turns {
            try? await Task.sleep(for: .milliseconds(turn == 0 ? min(80, pause) : pause))
            guard !Task.isCancelled, moves() == before, !isThere() else { return }
            await ask()
        }
    }

    private func look() {
        guard let window = Self.window, let system = UIFocusSystem.focusSystem(for: window) else { return }
        guard let item = system.focusedItem, let frame = Self.frame(item) else {
            note("nothing has focus")
            // The count starts once a film or a page has closed, for what is under it.
            let top = Self.top(of: window)
            if seen != nil || top !== lostOn || !canLook(top) { lost = 0 }
            seen = nil
            lostOn = top
            lost += 1
            // Between two pages nothing has it for a moment. After that it is lost: what had it went away, for example under a PIN page
            // that closed. The remote seems dead then, and Back closes Pier (BUG 756). A title opened by PIN may still load for some seconds.
            if system.focusedItem == nil, [2, 7, 12, 20, 30, 40, 50].contains(lost) { find(in: window, system) }
            return
        }
        lost = 0
        if let top = Self.top(of: window) { hadFocus.add(top) }
        let now = (item: ObjectIdentifier(item), frame: frame)
        #if DEBUG
        if log != nil, let page = Self.page(of: item) { place = "page \(Int(page.contentOffset.y)) of \(Int(page.contentSize.height)), \(page.subviews.first?.subviews.count ?? 0) views, \(type(of: item))" }
        #endif
        defer { seen = now }
        // Focus that moved since the last look belongs to the viewer: quick swipes on the iPhone's remote app move it
        // many rows a second, and taking it back to the page then throws it to the top. Only settled focus is helped.
        let settled = seen?.item == now.item
        if let page = Self.page(of: item), page.contentOffset.y > Self.bottom(page) + 1 { return comeBack(page, item, settled: settled) }
        // After rows came in above it, the places SwiftUI gives can be the old ones, and the card is really somewhere else.
        if let page = Self.page(of: item) {
            let isStill = page.contentOffset.y == offset
            offset = page.contentOffset.y
            if isStill, page.contentSize.height != height {
                height = page.contentSize.height
                if settled, !Self.isShown(item, in: window), Self.isOutOfDate(item, page) { return refresh(page) }
            }
        }
        guard let seen, seen.item == now.item else { tries = 0; sideTries = 0; return note("focus at \(frame.integral)") }
        // Still moving: the page is on its way.
        guard abs(seen.frame.midY - frame.midY) < 20, abs(seen.frame.midX - frame.midX) < 20 else { return note("moved to \(frame.integral)") }
        let screen = window.bounds
        // Buttons that came in before it in a row push it out at the side (BUG 855).
        if sideTries < Self.maxTries, let line = Self.line(of: item), !line.isDragging, !line.isDecelerating, let x = Self.sideways(frame, line, screen) {
            sideTries += 1
            note("brought back from the side, \(frame.integral)")
            return line.setContentOffset(CGPoint(x: x, y: line.contentOffset.y), animated: true)
        }
        guard frame.height < screen.height, frame.maxX > 0, frame.minX < screen.maxX else { return }
        let shown = min(frame.maxY, screen.maxY) - max(frame.minY, screen.minY)
        guard shown < frame.height * 0.4 else { tries = 0; return }
        guard tries < Self.maxTries, let scroll = Self.page(of: item) else { return note("off the screen at \(frame.integral)") }
        tries += 1
        let y = min(max(scroll.contentOffset.y + frame.midY - screen.midY, -scroll.adjustedContentInset.top), Self.bottom(scroll))
        note("brought back from \(frame.integral)")
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: true)
    }

    private static var window: UIWindow? { UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first }
    /// Whether anything on the screen has focus. Can be true for a row that is gone already (BUG 852).
    static var hasFocus: Bool { window.flatMap { UIFocusSystem.focusSystem(for: $0) }?.focusedItem != nil }
    static var item: ObjectIdentifier? { window.flatMap { UIFocusSystem.focusSystem(for: $0) }?.focusedItem.map { ObjectIdentifier($0) } }
    private static var isField: Bool { window.flatMap { UIFocusSystem.focusSystem(for: $0) }?.focusedItem is UITextField }
    /// Whether something that is still on the page has focus. The button that was pressed (`left`) can go on counting after its page is gone,
    /// and then the light was never sent to the new page (BUG 915).
    static func isLit(left: ObjectIdentifier?) -> Bool { isLit(item, left: left) }
    static func isLit(_ item: ObjectIdentifier?, left: ObjectIdentifier?) -> Bool { item != nil && item != left }
    /// Whether the light is where it was sent (`aim`), or, once it arrived (`placed`), wherever the person took it. Before that a second change
    /// right after the first one finds it on the old button still, which is not the person's choice (BUG 911).
    static func isThere<Spot: Equatable>(_ focus: Spot?, aim: Spot, moves: Bool, placed: Bool) -> Bool { placed && !moves && focus != nil || focus == aim }
    /// A field doesn't say that it has focus. The button that was pressed (`left`) can still count for a moment after its page is gone (BUG 547).
    static func isOnField(left: ObjectIdentifier?) -> Bool { isOnField(item, isField: isField, left: left) }
    static func isOnField(_ item: ObjectIdentifier?, isField: Bool, left: ObjectIdentifier?) -> Bool { item != nil && (isField || item != left) }

    private static func top(of window: UIWindow) -> UIViewController? {
        guard var top = window.rootViewController else { return nil }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    /// Not in the player, not while a page opens or closes, and not in the background.
    private func canLook(_ top: UIViewController?) -> Bool {
        UIApplication.shared.applicationState == .active && PlayerPresenter.shared.current == nil && top?.transitionCoordinator == nil
    }

    /// Lets the page on top choose, as when it opened. Only a page where something had focus before: one that is just opening, or
    /// belongs to the system, does that itself.
    private func find(in window: UIWindow, _ system: UIFocusSystem) {
        guard let top = Self.top(of: window), hadFocus.contains(top), canLook(top) else { return }
        note("looks for something to focus")
        system.requestFocusUpdate(to: top)
        system.updateFocusIfNeeded()
    }

    /// A page guesses the height of rows it hasn't made yet. Many quick presses down take focus to where a row was guessed
    /// to be, and once the rows turn out lower the page stands below its own end: empty, with focus on nothing.
    /// Focus is only sent back to the page when the row that has it is still not on the screen once the page is back.
    private func comeBack(_ page: UIScrollView, _ item: any UIFocusItem, settled: Bool) {
        note("past the end of the page")
        // Bouncing past the end after a fast swipe comes back by itself.
        guard settled, !page.isDragging, !page.isDecelerating else { return }
        page.setContentOffset(CGPoint(x: page.contentOffset.x, y: Self.bottom(page)), animated: false)
        page.layoutIfNeeded()
        guard let window = page.window, !Self.isShown(item, in: window), let system = UIFocusSystem.focusSystem(for: page) else { return }
        system.requestFocusUpdate(to: page)
        system.updateFocusIfNeeded()
        seen = nil
    }

    /// Whether the list around it still counts items below the page's own end.
    private static func isOutOfDate(_ item: any UIFocusItem, _ page: UIScrollView) -> Bool {
        guard let list = item.parentFocusEnvironment?.focusItemContainer else { return false }
        let all = CGRect(x: -10_000, y: -10_000, width: 100_000, height: 1_000_000)
        return list.focusItems(in: all).contains { list.coordinateSpace.convert($0.frame, to: page).maxY > page.contentSize.height + 200 }
    }

    private func refresh(_ page: UIScrollView) {
        note("the places are out of date")
        guard let system = UIFocusSystem.focusSystem(for: page) else { return }
        system.requestFocusUpdate(to: page)
        system.updateFocusIfNeeded()
        seen = nil
    }

    /// Most of it inside the window.
    private static func isShown(_ item: any UIFocusItem, in window: UIWindow) -> Bool {
        guard let frame = frame(item), frame.height > 0 else { return false }
        let shown = frame.intersection(window.bounds)
        return !shown.isNull && shown.height >= frame.height * 0.4 && shown.width > 0
    }

    private static func bottom(_ page: UIScrollView) -> CGFloat {
        max(-page.adjustedContentInset.top, page.contentSize.height + page.adjustedContentInset.bottom - page.bounds.height)
    }

    private static func frame(_ item: any UIFocusItem) -> CGRect? {
        guard let space = item.parentFocusEnvironment?.focusItemContainer?.coordinateSpace else { return nil }
        return space.convert(item.frame, to: UIScreen.main.coordinateSpace)
    }

    /// The list around it that scrolls up and down.
    private static func page(of item: any UIFocusItem) -> UIScrollView? {
        var next: (any UIFocusEnvironment)? = item
        while let one = next {
            if let scroll = one as? UIScrollView ?? one.focusItemContainer as? UIScrollView, scroll.contentSize.height > scroll.bounds.height + 1,
               scroll.contentSize.width <= scroll.bounds.width + 1 { return scroll }
            next = one.parentFocusEnvironment
        }
        return nil
    }

    /// The row around it that scrolls sideways.
    private static func line(of item: any UIFocusItem) -> UIScrollView? {
        var next: (any UIFocusEnvironment)? = item
        while let one = next {
            if let scroll = one as? UIScrollView ?? one.focusItemContainer as? UIScrollView {
                return scroll.contentSize.width > scroll.bounds.width + 1 && scroll.contentSize.height <= scroll.bounds.height + 1 ? scroll : nil
            }
            next = one.parentFocusEnvironment
        }
        return nil
    }

    /// Where the row has to scroll to when half of the item or more is off the screen at the side.
    static func sideways(_ frame: CGRect, _ line: UIScrollView, _ screen: CGRect) -> CGFloat? {
        let shown = min(frame.maxX, screen.maxX) - max(frame.minX, screen.minX)
        guard frame.width > 0, frame.width < screen.width, shown < frame.width * 0.5 else { return nil }
        let end = max(-line.adjustedContentInset.left, line.contentSize.width + line.adjustedContentInset.right - line.bounds.width)
        let x = min(max(line.contentOffset.x + frame.midX - line.convert(line.bounds, to: nil).midX, -line.adjustedContentInset.left), end)
        return abs(x - line.contentOffset.x) > 1 ? x : nil
    }

    #if DEBUG
    /// `HARBOR_LOG_FOCUS=1` prints where focus is.
    private let log = ProcessInfo.processInfo.environment["HARBOR_LOG_FOCUS"]
    private var lastNote = ""
    private var place = ""
    private func note(_ text: String) {
        guard log != nil, text != lastNote else { return }
        lastNote = text
        print("[Focus] \(text) \(place)")
    }
    #else
    private func note(_ text: @autoclosure () -> String) {}
    #endif
}
