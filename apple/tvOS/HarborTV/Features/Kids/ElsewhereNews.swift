import SwiftUI

/// What another device did to a child's profile, asked in a grown-up's when Pier opens or comes to the front, and a first PIN that
/// was set there, said once (BUG 603). One at a time, and never to a child.
private struct ElsewhereNews: ViewModifier {
    @Environment(\.scenePhase) private var phase
    @Environment(\.theme) private var theme
    @State private var isSettled = false
    @State private var question: ChildQuestion?
    @State private var confirming: ChildQuestion?
    @State private var news: PinNews?
    /// Asked for a PIN and none was given: again when Pier comes back to the front.
    @State private var later: [ChildQuestion] = []
    /// The grown-ups' PINs are on other devices (BUG 547, part B): nothing is used here before this one has its own.
    @State private var tellsOwnPin = false
    @State private var unlock = UnlockNews.Showing()
    private var sync: CloudSync { TVCloudHome.shared.sync }

    private struct Moment: Equatable {
        var isFree: Bool, who: String, questions: [ChildQuestion], news: [PinNews], unlock: UnlockNews.Waiting
        var isEmpty: Bool { questions.isEmpty && news.isEmpty && unlock.isEmpty }
    }
    private var moment: Moment {
        Moment(isFree: isSettled && phase == .active && !AppSettings.shared.isChildWatching && !AppSettings.shared.needsChoice
                   && !PlayerPiP.isWatching && !AppLock.shared.isLocked && question == nil && confirming == nil && news == nil
                   && !tellsOwnPin && unlock.isFree,
               who: AppSettings.shared.activeProfileID, questions: sync.questions.filter { !later.contains($0) }, news: sync.pinNews, unlock: .now(later: unlock.later))
    }

    func body(content: Content) -> some View {
        content
            .task {
                // After Home has settled and the season has asked.
                try? await Task.sleep(for: .seconds(5))
                if !Task.isCancelled { isSettled = true }
            }
            .task(id: moment) {
                let moment = moment
                guard moment.isFree, !moment.isEmpty else { return }
                // Something else may just be closing. While another page is over the rooms it waits, and looks again.
                repeat { try? await Task.sleep(for: .milliseconds(700)) } while !Task.isCancelled && RemoteKeys.isCovered
                guard !Task.isCancelled else { return }
                // Whoever waits at another device comes first.
                if unlock.showFirst(moment.unlock) { return }
                if let first = moment.questions.first { question = first }
                else if let first = moment.news.first { news = first }
                else { unlock.showLast(moment.unlock) }
            }
            .onChange(of: phase) { if phase == .background { later = []; unlock.later = [] } }
            .systemAlert(question?.text ?? "", isPresented: Binding(get: { question != nil }, set: { if !$0 { question = nil } }), presenting: question) { asked in
                Button(asked.useTitle, role: asked.takesCareAway ? .destructive : nil) {
                    let needsOwnPin = AppSettings.shared.needsOwnPin
                    guard needsOwnPin || !SettingsLock.grownUpPINs.isEmpty else { return sync.use(asked, with: nil) }
                    later.append(asked)
                    Task {
                        // The alert has to be gone before the pad can come up.
                        try? await Task.sleep(for: .milliseconds(450))
                        if needsOwnPin { tellsOwnPin = true } else { confirming = asked }
                    }
                }
                Button(asked.keepTitle, role: .cancel) { sync.keep(asked) }
            }
            .systemAlert(news?.text ?? "", isPresented: Binding(get: { news != nil }, set: { if !$0 { news = nil } }), presenting: news) { said in
                Button("OK", role: .cancel) { sync.noted(said) }
            }
            .systemAlert(KidGuard.ownPinNote, isPresented: $tellsOwnPin) { Button("OK", role: .cancel) {} }
            .modifier(UnlockNews(showing: $unlock))
            .fullScreenCover(item: $confirming) { asked in
                SettingsPinPad(title: asked.change == .gone ? "Remove \(asked.name)?" : asked.name, subtitle: "Enter \(KidGuard.whose) PIN", expected: SettingsLock.grownUpPINs,
                               onComplete: { _ in
                                   confirming = nil
                                   Task {
                                       // Who is removed may take pages along, so the pad goes first.
                                       try? await Task.sleep(for: .milliseconds(450))
                                       // It may have been answered on another device meanwhile.
                                       if sync.questions.contains(asked) { sync.use(asked, with: GrownUpPin.behind) }
                                   }
                               },
                               onCancel: { confirming = nil })
                    .settingsCoverChrome(theme)
            }
    }
}

extension ChildQuestion {
    /// The child would be gone or see more. The question then opens on Keep, which the system does beside a red button, and Back keeps too.
    var takesCareAway: Bool {
        guard case .age(let new) = change else { return true }
        return age.map { new > $0 } ?? true
    }
}

extension View {
    /// Asks a grown-up about what another device did to a child's profile.
    func elsewhereNews() -> some View { modifier(ElsewhereNews()) }
}
