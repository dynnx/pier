import SwiftUI

/// What another device did to a child's profile, asked in a grown-up's when Pier opens or comes to the front, and a first PIN that
/// was set there, said once (BUG 603). One at a time, and never to a child.
struct ElsewhereNews: ViewModifier {
    @Environment(\.scenePhase) private var phase
    @State private var question: ChildQuestion?
    @State private var confirming: ChildQuestion?
    @State private var news: PinNews?
    // BUG 547, part B
    @State private var unlock: UnlockQuestion?
    @State private var allowing: UnlockQuestion?
    @State private var notice: UnlockNotice?
    @State private var hint: Profile?
    @State private var settingPin: Profile?
    @State private var newCode: Profile?
    @State private var laterUnlocks: [UnlockQuestion] = []
    /// Asked for a PIN and none was given: again when Pier comes back to the front.
    @State private var later: [ChildQuestion] = []
    private var store: ProfileStore { .shared }
    private var sync: CloudSync { PhoneCloudHome.shared.sync }

    private struct Moment: Equatable {
        var isFree: Bool, who: Int, questions: [ChildQuestion], news: [PinNews]
        var unlocks: [UnlockQuestion], notices: [UnlockNotice], hints: Bool, needsCode: Bool
        var isEmpty: Bool { questions.isEmpty && news.isEmpty && unlocks.isEmpty && notices.isEmpty && !hints && !needsCode }
    }
    private var moment: Moment {
        Moment(isFree: phase == .active && !store.isPicking && !store.active.isKid && PlayerPresenter.shared.current == nil
                   && question == nil && confirming == nil && news == nil
                   && unlock == nil && allowing == nil && notice == nil && hint == nil && settingPin == nil && newCode == nil,
               who: store.generation, questions: sync.questions.filter { !later.contains($0) }, news: sync.pinNews,
               unlocks: sync.unlockQuestions.filter { !laterUnlocks.contains($0) }, notices: sync.unlockNotices,
               hints: sync.hasPinElsewhere(store.activeID) && !Self.wasSaid(Self.hintKey, store.activeID) && store.firstPinNote(for: store.active) == nil,
               needsCode: sync.needsCode(store.activeID) && !Self.wasSaid(Self.codeKey, store.activeID))
    }

    func body(content: Content) -> some View {
        content
            .task(id: moment) {
                let moment = moment
                guard moment.isFree, !moment.isEmpty else { return }
                // Something else may just be closing. While another page is over the app it waits, and looks again.
                repeat { try? await Task.sleep(for: .milliseconds(700)) } while !Task.isCancelled && Self.isCovered
                guard !Task.isCancelled else { return }
                // Whoever waits at another device comes first.
                if let first = moment.unlocks.first { unlock = first }
                else if let first = moment.notices.first { notice = first }
                else if let first = moment.questions.first { question = first }
                else if let first = moment.news.first { news = first }
                else if moment.hints { hint = store.active }
                else { newCode = store.active }
            }
            .onChange(of: phase) { if phase == .background { later = []; laterUnlocks = [] } }
            .alert(question?.text ?? "", isPresented: Binding(get: { question != nil }, set: { if !$0 { question = nil } }), presenting: question) { asked in
                Button(asked.useTitle, role: asked.change == .gone ? .destructive : nil) {
                    guard store.hasGrownUpPin else { return sync.use(asked, with: nil) }
                    later.append(asked)
                    Task {
                        // The alert has to be gone before the sheet can come up.
                        try? await Task.sleep(for: .milliseconds(450))
                        confirming = asked
                    }
                }
                Button(asked.keepTitle, role: .cancel) { sync.keep(asked) }
            }
            .alert(news?.text ?? "", isPresented: Binding(get: { news != nil }, set: { if !$0 { news = nil } }), presenting: news) { said in
                Button("OK", role: .cancel) { sync.noted(said) }
            }
            .sheet(item: $confirming) { asked in
                ProfilePinSheet(title: asked.change == .gone ? "Remove \(asked.name)?" : asked.name, note: store.grownUpPinNote(), check: store.checkGrownUpPin,
                                wait: store.grownUpPinWait, button: asked.useTitle) {
                    Task {
                        // Who is removed may take pages along, so this sheet goes first.
                        try? await Task.sleep(for: .milliseconds(450))
                        // It may have been answered on another device meanwhile.
                        if sync.questions.contains(asked) { sync.use(asked, with: store.grownUpBehind) }
                    }
                }
            }
            .modifier(UnlockNews(unlock: $unlock, allowing: $allowing, notice: $notice, hint: $hint, settingPin: $settingPin, newCode: $newCode, later: $laterUnlocks))
    }

    /// Asked or shown once on this device, by profile.
    static let hintKey = "harbor.profiles.pinHintAnswered", codeKey = "harbor.profiles.codeShown"
    static func wasSaid(_ key: String, _ id: String) -> Bool { UserDefaults.standard.stringArray(forKey: key)?.contains(id) == true }
    static func noteSaid(_ key: String, _ id: String) {
        guard !wasSaid(key, id) else { return }
        UserDefaults.standard.set((UserDefaults.standard.stringArray(forKey: key) ?? []) + [id], forKey: key)
    }

    private static var isCovered: Bool {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.contains { $0.rootViewController?.presentedViewController != nil }
    }
}
