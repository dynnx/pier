#if DEBUG
import SwiftUI

/// `-debugRoute open:<name>`: pages that otherwise take a few taps, for screenshots.
struct DebugPageRoute: Hashable { let name: String }

struct DebugPage: View {
    let name: String

    var body: some View {
        switch name {
        case "swipe": SwipeToChooseView()
        case "pin":   // After the seventh wrong PIN.
            let wait = Date().addingTimeInterval(128)
            // As a sheet: the page has its own navigation bar.
            Color.clear.sheet(isPresented: .constant(true)) {
                ProfilePinSheet(title: "Leave this profile", note: .init(text: "Enter a grown-up's PIN"), check: { _ in false }, wait: { wait.timeIntervalSinceNow }) {}
            }
        case "lostpin": LostPinPage()
        case "profile": ProfileEditorView(profile: ProfileStore.shared.active)
        case "profiles": ProfilesSettingsView().onAppear { ProfileStore.shared.setPin("2468", for: ProfileStore.shared.activeID) }
        case "lostlook": LostPinAsk(held: .none)
        case "lostclosed": LostPinAsk(held: .unknown)
        case "firstpin": GrownUpPins(first: true)
        case "firstpinbefore": Color.clear.sheet(isPresented: .constant(true)) { PinSetupSheet(isChange: false) { _ in } }
        case "kidedit": GrownUpPins(first: false)
        case "kidlooks": GrownUpPins(first: nil)
        case "childfilter": ChildFilterPage(asksPin: false)
        case "childfilterpin": ChildFilterPage(asksPin: true)
        case "queue": DiscoveryQueueView()
        case "together": TogetherView()
        case "mygames": SportsManageView().task {
            try? await Task.sleep(for: .seconds(2))
            func list(_ view: UIView) -> UIScrollView? { (view as? UICollectionView) ?? view.subviews.lazy.compactMap(list).first }
            let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
            if let window, let page = list(window) { page.setContentOffset(CGPoint(x: 0, y: 620), animated: false) }
        }
        case "newepisodes": AutoDownloadsView()
        case "unwatch": LibraryHistoryView().task {
            try? await Task.sleep(for: .seconds(1))
            SimklFilmQuestion.show(SimklFilmQuestion.title(), SimklFilmQuestion.message("Charade"), "Unwatch everywhere") {}
        }
        case "history": LibraryHistoryView()
        case "interface": form { SettingsInterfaceSection(settings: .shared) }
        case "appearance": form { SettingsAppearanceSection(settings: .shared) }
        default: DownloadsView()
        }
    }
    private func form(@ViewBuilder _ content: () -> some View) -> some View {
        Form { content() }.formStyle(.grouped).harborList().navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
    }
}

/// The PIN sheet of a profile whose PIN went missing, as on a phone set up from a backup.
private struct LostPinPage: View {
    @State private var note: ProfileStore.PinNote?
    var body: some View {
        Color.clear.sheet(isPresented: .constant(note != nil)) {
            if let note { ProfilePinSheet(title: ProfileStore.shared.active.name, note: note, check: { _ in false }, wait: { 0 }) {} }
        }
        .onAppear {
            let store = ProfileStore.shared, id = store.activeID
            var kept: [String: String] = [:]
            store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true })
            store.setPin("2468", for: id)
            kept = [:]
            store.noteLocks()
            note = store.pinNote(for: store.active, "Enter the PIN for this profile")
            // Only for the picture: nobody stays locked.
            store.setPin(nil, for: id)
            store.pins = .init()
        }
    }
}

/// Mum has a PIN and Dad, who is watching, has none. `first`: Dad sets one, or changes the kid's profile. Nil: the kid is watching and nobody has one.
private struct GrownUpPins: View {
    let first: Bool?
    @State private var note: ProfileStore.PinNote?
    @State private var kid: Profile?
    @State private var isReady = false
    private var store: ProfileStore { .shared }
    var body: some View {
        ZStack { Color.clear; if isReady { ProfileEditorView(profile: first == true ? store.active : store.profiles.first { $0.isKid }) } }
            .sheet(isPresented: .constant(note != nil)) { if let note { ProfilePinSheet(title: "Set a PIN", note: note, check: { _ in false }, wait: { 0 }) {} } }
            .sheet(item: $kid) { EditPinSheet(profile: $0, gate: store.editGate(for: $0, picking: false)) { _ in } }
            .onAppear {
                guard !isReady else { return }
                var kept: [String: String] = [:]
                store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
                let mum = store.profiles.first { $0.name == "Mum" } ?? store.add(Profile(id: "", name: "Mum"))
                let mia = store.profiles.first { $0.isKid } ?? store.add(Profile(id: "", name: "Mia", kid: KidSettings()))
                if first != nil { store.setPin("2468", for: mum.id) } else { store.switchTo(mia.id, parent: true) }
                isReady = true
                if first == true { note = store.firstPinNote(for: store.active) } else if first == false { kid = mia }
            }
    }
}

/// A child whose saved filter leaves nothing of a made-up film (BUG 726). The PIN is 2468. In a window of its own: the page this
/// one is on goes away with the profile.
private struct ChildFilterPage: View {
    let asksPin: Bool
    private static var window: UIWindow?
    private var store: ProfileStore { .shared }
    var body: some View {
        Color.clear.onAppear {
            guard Self.window == nil, let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
            var kept: [String: String] = [:]
            store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
            let mum = store.profiles.first { $0.name == "Mum" } ?? store.add(Profile(id: "", name: "Mum"))
            let mia = store.profiles.first { $0.isKid } ?? store.add(Profile(id: "", name: "Mia", kid: KidSettings()))
            store.setPin("2468", for: mum.id)
            store.switchTo(mia.id, parent: true)
            AppSettings.shared.streamFilters = [StreamCustomFilter(id: "sharp", name: "Sharp", resolution: ["4K"])]
            AppSettings.shared.activeStreamFilter = "sharp"
            // It has streams for other titles only, so nobody is asked.
            let manifest = #"{"id":"made-up","version":"1.0.0","name":"Made-up add-on","types":["movie"],"catalogs":[],"resources":[{"name":"stream","types":["movie"],"idPrefixes":["zz"]}]}"#
            if let manifest = try? JSONDecoder().decode(AddonManifest.self, from: Data(manifest.utf8)) {
                AddonStore.shared.add(Addon(transportUrl: "http://127.0.0.1:1/manifest.json", manifest: manifest))
            }
            var film = MetaItem(id: "made-up-harbour", type: "movie", name: "Made-up Harbour"), video = Video(id: film.id)
            video.streams = [AddonStream(name: "Made-up add-on", title: "Made-up.Harbour.1080p.BluRay.x264-GRP.mkv", url: "https://example.com/a.mkv")]
            film.videos = [video]
            let window = UIWindow(windowScene: scene)
            window.rootViewController = UIHostingController(rootView: NavigationStack { StreamPickerView(route: StreamRoute(meta: film, video: video), asksFilter: asksPin) }
                .environment(AppRouter()).tint(Color.accent).preferredColorScheme(ThemeStore.shared.shownScheme))
            window.makeKeyAndVisible()
            Self.window = window
        }
    }
}

/// A grown-up's profile without its PIN, with what the synced data says made up.
private struct LostPinAsk: View {
    let held: CloudSync.HeldPin
    @State private var who: Profile?
    var body: some View {
        Color.clear.sheet(item: $who) { LostPinSheet(profile: $0) {} }
            .onAppear {
                guard who == nil else { return }
                let store = ProfileStore.shared
                var kept: [String: String] = [:]
                store.pins = .init(get: { kept[$0] }, isOutOfReach: { _ in false }, set: { kept[$1] = $0; return true }, parental: { nil })
                store.setPin("2468", for: store.activeID)
                kept = [:]
                store.noteLocks()
                LostPin.look = { _ in held }
                LostPin.hasPasscode = { true }
                LostPin.askSystem = { _ in true }
                who = store.active
            }
    }
}

/// Plays one game of Swipe to choose by itself, with old films (`-debugSwipe YES`).
enum SwipeDebug {
    static var isOn: Bool { UserDefaults.standard.bool(forKey: "debugSwipe") }
    static let deck: [MetaItem] = [("tt0017136", "Metropolis"), ("tt0013442", "Nosferatu"), ("tt0056923", "Charade"), ("tt0017925", "The General"),
                                   ("tt0063350", "Night of the Living Dead"), ("tt0010323", "The Cabinet of Dr. Caligari")]
        .map { MetaItem(id: $0.0, type: "movie", name: $0.1, poster: "https://images.metahub.space/poster/medium/\($0.0)/img") }
    /// The first person's answers, then the second's: both like the third film.
    static let first = [false, true, true, false, true], second = [false, false, true]
}
#endif
