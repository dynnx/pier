import SwiftUI
import UIKit

/// Back on a page that has nothing to light, because it is loading, empty or didn't load. The light is then nowhere, or on the
/// system's own menu, no page gets the press, and tvOS closes Pier, which also takes a child out of its profile (BUG 942). Each room has
/// one of these behind its pages. It answers only what the page and Studio's menu don't, and never at the top of a room.
struct RoomBack: UIViewRepresentable {
    /// Nil: the pages of the room on screen.
    var navigator: Navigator?

    func makeUIView(context: Context) -> Catcher { Catcher(navigator) }
    func updateUIView(_ view: Catcher, context: Context) { view.navigator = navigator }
    static func dismantleUIView(_ view: Catcher, coordinator: ()) { view.detach() }

    enum Light { case nowhere, onPage, inOwnMenu, elsewhere }

    static func answers(depth: Int, light: Light, isInFront: Bool) -> Bool {
        depth > 0 && isInFront && (light == .nowhere || light == .elsewhere)
    }

    /// Whether Back would go a page back here, for the iPhone's remote, which holds a Back that leaves Pier.
    @MainActor static var isReady: Bool { all.allObjects.contains { $0.answers } }
    @MainActor fileprivate static let all = NSHashTable<Catcher>.weakObjects()

    final class Catcher: UIView, UIGestureRecognizerDelegate {
        /// The system's left menu takes a room's own one of these out of the window once a page is open, so that menu has one for all rooms.
        private let isForAll: Bool
        private weak var own: Navigator?
        var navigator: Navigator? {
            get { isForAll ? Navigator.current : own }
            set { own = newValue }
        }
        /// The page that was open when Back went down. A page that comes or goes before it is let go is not the one that was meant.
        private var page: (route: Route, depth: Int)?
        private lazy var recognizer: UITapGestureRecognizer = {
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
            tap.allowedPressTypes = BackCatcher.presses
            tap.delegate = self
            return tap
        }()

        init(_ navigator: Navigator?) {
            isForAll = navigator == nil
            own = navigator
            super.init(frame: .zero)
            isUserInteractionEnabled = false
            RoomBack.all.add(self)
        }
        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            detach()
            window?.addGestureRecognizer(recognizer)
        }

        func detach() { recognizer.view?.removeGestureRecognizer(recognizer) }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive press: UIPress) -> Bool {
            guard answers, let navigator, let last = navigator.path.last else { return false }
            page = (last, navigator.path.count)
            return true
        }

        /// One press can arrive both as Escape and as Menu; the second finds no page noted.
        @objc private func tapped() {
            guard let page, let navigator else { return }
            self.page = nil
            guard navigator.path.count == page.depth, navigator.path.last == page.route else { return }
            navigator.pop()
        }

        var answers: Bool { RoomBack.answers(depth: navigator?.path.count ?? 0, light: light, isInFront: isInFront) }

        private var isInFront: Bool {
            guard let window, window.isKeyWindow, PlayerPresenter.shared.current == nil else { return false }
            if let over = window.rootViewController?.presentedViewController, !over.isBeingDismissed { return false }
            var view: UIView? = self
            while let one = view { if one.isHidden || one.alpha < 0.01 { return false }; view = one.superview }
            return true
        }

        private var light: Light {
            guard let window, let item = UIFocusSystem.focusSystem(for: window)?.focusedItem else { return .nowhere }
            if Studio.on, StudioMenu.shared.hasPage, StudioMenu.shared.hasFocus { return .inOwnMenu }
            if !Studio.on, MenuPosition.current != .top, RemoteKeys.isInSidebar { return .elsewhere }
            // Not found: the press is left alone.
            guard let pages else { return .onPage }
            return pages.contains(item) ? .onPage : .elsewhere
        }

        /// The room's stack of pages: the nearest one around this view.
        private var pages: UINavigationController? {
            var next: UIResponder? = self
            while let one = next {
                if let room = one as? UIViewController, let found = Self.stack(in: room) { return found }
                next = one.next
            }
            return nil
        }
        private static func stack(in room: UIViewController) -> UINavigationController? {
            if let stack = room as? UINavigationController { return stack }
            for child in room.children where child.viewIfLoaded?.window != nil { if let found = stack(in: child) { return found } }
            return nil
        }
    }
}

extension View {
    /// The rooms in the system's left menu. Back in the open menu closes the page behind it first, and leaves Pier only from a room itself.
    func inLeftMenu() -> some View { tabViewStyle(.sidebarAdaptable).background(RoomBack()) }
}
