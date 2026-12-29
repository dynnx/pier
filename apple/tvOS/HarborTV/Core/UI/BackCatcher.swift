import SwiftUI
import UIKit

extension View {
    /// Takes the Back button for the whole window, whatever has focus. For views in a window of their own.
    func onBack(perform action: @escaping () -> Void) -> some View { background(BackCatcher(action: action)) }
}

struct BackCatcher: UIViewRepresentable {
    let action: () -> Void
    /// The Siri Remote sends Menu; a keyboard, and the simulator, send Escape (keys are numbered from 2000).
    static let presses = [UIPress.PressType.menu.rawValue, 2000 + UIKeyboardHIDUsage.keyboardEscape.rawValue].map { NSNumber(value: $0) }

    func makeUIView(context: Context) -> Catcher { Catcher() }
    func updateUIView(_ view: Catcher, context: Context) { view.action = action }
    static func dismantleUIView(_ view: Catcher, coordinator: ()) { view.detach() }

    final class Catcher: UIView {
        var action: (() -> Void)?
        private var last = 0.0
        private lazy var recognizer: UITapGestureRecognizer = {
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
            tap.allowedPressTypes = BackCatcher.presses
            return tap
        }()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            detach()
            window?.addGestureRecognizer(recognizer)
        }

        func detach() { recognizer.view?.removeGestureRecognizer(recognizer) }

        @objc private func tapped() {
            let now = CACurrentMediaTime()
            // One press can arrive both as Escape and as Menu.
            guard now - last > 0.15 else { return }
            last = now
            action?()
        }
    }
}
