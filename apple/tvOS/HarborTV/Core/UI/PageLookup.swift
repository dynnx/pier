import SwiftUI

/// A page that has to be looked up before it can open. One at a time, and leaving the place it was asked from drops it:
/// a slow answer must not open its page over whatever the viewer went to meanwhile.
@MainActor
@Observable
final class PageLookup {
    /// What is being looked up.
    private(set) var id: String?
    @ObservationIgnored private var task: Task<Void, Never>?

    func start<Answer>(_ id: String, _ work: @escaping @MainActor () async -> Answer, then: @escaping @MainActor (Answer) -> Void) {
        guard self.id == nil else { return }
        self.id = id
        task = Task {
            let answer = await work()
            guard !Task.isCancelled else { return }
            self.id = nil
            then(answer)
        }
    }

    func drop() {
        task?.cancel()
        task = nil
        id = nil
    }
}

extension View {
    func dropsOnLeaving(_ lookup: PageLookup) -> some View { onDisappear { lookup.drop() } }
}
