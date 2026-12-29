import SwiftUI

/// The system's own question windows. They write their buttons in the tint of the view they hang on, and the chosen button is
/// white: with an orange or yellow accent its letters could hardly be read. These hang on an empty view without a tint, so the
/// system uses its own colors, dark on the chosen button. Use them in place of `alert` and `confirmationDialog`.
extension View {
    func systemAlert<A: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A) -> some View {
        untinted { $0.alert(title, isPresented: isPresented, actions: actions) }
    }

    func systemAlert<A: View, M: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A,
                                       @ViewBuilder message: () -> M) -> some View {
        untinted { $0.alert(title, isPresented: isPresented, actions: actions, message: message) }
    }

    func systemAlert<T, A: View>(_ title: String, isPresented: Binding<Bool>, presenting: T?,
                                 @ViewBuilder actions: (T) -> A) -> some View {
        untinted { $0.alert(title, isPresented: isPresented, presenting: presenting, actions: actions) }
    }

    func systemAlert<T, A: View, M: View>(_ title: String, isPresented: Binding<Bool>, presenting: T?,
                                          @ViewBuilder actions: (T) -> A, @ViewBuilder message: (T) -> M) -> some View {
        untinted { $0.alert(title, isPresented: isPresented, presenting: presenting, actions: actions, message: message) }
    }

    func systemDialog<A: View>(_ title: String, isPresented: Binding<Bool>, titleVisibility: Visibility = .automatic,
                               @ViewBuilder actions: () -> A) -> some View {
        untinted { $0.confirmationDialog(title, isPresented: isPresented, titleVisibility: titleVisibility, actions: actions) }
    }

    func systemDialog<A: View, M: View>(_ title: String, isPresented: Binding<Bool>, titleVisibility: Visibility = .automatic,
                                        @ViewBuilder actions: () -> A, @ViewBuilder message: () -> M) -> some View {
        untinted {
            $0.confirmationDialog(title, isPresented: isPresented, titleVisibility: titleVisibility, actions: actions, message: message)
        }
    }

    func systemDialog<T, A: View, M: View>(_ title: String, isPresented: Binding<Bool>, titleVisibility: Visibility = .automatic,
                                           presenting: T?, @ViewBuilder actions: (T) -> A,
                                           @ViewBuilder message: (T) -> M) -> some View {
        untinted {
            $0.confirmationDialog(title, isPresented: isPresented, titleVisibility: titleVisibility, presenting: presenting,
                                  actions: actions, message: message)
        }
    }

    private func untinted<W: View>(_ window: (Color) -> W) -> some View {
        background { window(Color.clear).tint(nil) }
    }
}
