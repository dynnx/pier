import SwiftUI
import Observation

/// Live TV, opened from Discover.
struct LiveTVRoute: Hashable {}

/// Books, opened from Discover. The same page is a tab in Library.
struct BooksRoute: Hashable {}

/// App-level navigation state shared through the environment.
@MainActor
@Observable
final class AppRouter {
    enum Sheet: Identifiable {
        case addons, settings, tvRemote, linked, customizeHome, customizeMenu, install(String)
        var id: String {
            switch self {
            case .addons: "addons"
            case .settings: "settings"
            case .tvRemote: "tvRemote"
            case .linked: "linked"
            case .customizeHome: "customizeHome"
            case .customizeMenu: "customizeMenu"
            case .install(let url): "install:" + url
            }
        }
    }
    var tab = AppTab.home
    /// What the tab bar holds. `MenuStore` decides; a change waits until nothing is playing.
    var bar = MenuStore.shared.bar
    /// The manga open from a shelf. Shelves are in lazy lists, which would drop the reader along with the shelf when the phone turns.
    var reading: MangaReaderRequest?
    /// Holds Live TV when the app is set to open on it.
    var discoverPath = NavigationPath()

    init() {
        if let start = AppTab(rawValue: AppSettings.shared.startTab), start.isAllowed { show(start) }
    }
    var sheet: Sheet?
    /// Something to tell the person, shown as an alert.
    var notice: String?

    /// Back to the start, for the next person.
    func reset() {
        let fresh = AppRouter()
        bar = fresh.bar; tab = fresh.tab; discoverPath = fresh.discoverPath
        homePath = fresh.homePath; mangaPath = NavigationPath()
        reading = nil; sheet = nil; notice = nil
    }
    var homePath = NavigationPath()
    var mangaPath = NavigationPath()

    #if DEBUG
    /// Launch with `-debugRoute tab:library`, `detail:series:tt0903747`, `streams:movie:tt0111161`,
    /// `sheet:addons` or `sheet:settings` to open a screen directly (used for automated screenshots).
    func applyDebugRoute() {
        guard let route = UserDefaults.standard.string(forKey: "debugRoute") else { return }
        let parts = route.split(separator: ":").map(String.init)
        switch parts.first {
        case "sports":
            // `sports` opens the Sports home; `sports:NFL:401873120` a game, `sports:team:EPL:359` a team, `sports:player:NBA:4065648` a player.
            tab = .discover
            discoverPath.append(SportsRoute.hub)
            SportsDebug.open(Array(parts.dropFirst())) { self.discoverPath.append($0) }
        case "tab":
            show(AppTab(rawValue: parts.last ?? "") ?? .home)
        case "sheet":
            if parts.last == "tv" || parts.last == "link" { TVRemoteStore.shared.debugPair() }
            sheet = parts.last == "addons" ? .addons : parts.last == "tv" ? .tvRemote : parts.last == "link" ? .linked : .settings
        case "detail" where parts.count >= 3:
            homePath.append(MetaItem(id: parts[2...].joined(separator: ":"), type: parts[1], name: ""))
        case "streams" where parts.count >= 3:
            let meta = MetaItem(id: parts[2...].joined(separator: ":"), type: parts[1], name: "")
            homePath.append(ResumeRoute(meta: meta, videoId: nil))
        case "live" where parts.count >= 2:
            // `live:<url>` plays an address as a live channel; `-debugChannels "url,url"` adds more to switch to,
            // `-debugConnections 1` is an account that allows one connection.
            if let url = URL(string: parts[1...].joined(separator: ":")) {
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    let kept = UserDefaults.standard
                    var request = PlaybackRequest(url: url, title: "Test channel 1", subtitle: "Made-up programme")
                    request.isLive = true
                    let all = [url] + (kept.string(forKey: "debugChannels") ?? "").split(separator: ",").compactMap { URL(string: String($0)) }
                    request.channelNeighbors = all.enumerated().map {
                        PlaybackChannel(id: "test-\($0.offset)", name: "Test channel \($0.offset + 1)", logo: nil, url: $0.element, nowPlaying: "Made-up programme",
                                        maxConnections: kept.string(forKey: "debugConnections").flatMap(Int.init))
                    }
                    PlayerPresenter.shared.play(request)
                }
            }
        case "play" where parts.count >= 2:
            if let url = URL(string: parts[1...].joined(separator: ":")) {
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    var request = PlaybackRequest(url: url, title: "Sintel", subtitle: "Debug playback")
                    // `-debugSubs "es|http://…/a.srt,en|http://…/b.srt"`: addon-style subtitles for the debug video.
                    for (index, item) in (UserDefaults.standard.string(forKey: "debugSubs") ?? "").split(separator: ",").enumerated() {
                        let pair = item.split(separator: "|", maxSplits: 1).map(String.init)
                        if pair.count == 2 { request.externalSubtitles.append(SubtitleTrack(id: "debug-\(index)", url: pair[1], lang: pair[0])) }
                    }
                    PlayerPresenter.shared.play(request)
                }
            }
        case "library" where parts.count >= 2:
            // `library:watched|history|calendar|trakt|letterboxd|…` opens one page of the Library.
            tab = .library
            UserDefaults.standard.set(parts[1], forKey: "debugLibraryPane")
        case "mangapage" where parts.count >= 2:
            // `mangapage:collections|bookmarks|history`, `mangapage:world:<id>`, `mangapage:list:<id>`.
            tab = .manga
            switch parts[1] {
            case "lists": mangaPath.append(MangaListsRoute(part: parts.last.flatMap(MangaOwnShelf.Part.init(rawValue:))))
            case "bookmarks": mangaPath.append(MangaBookmarksRoute())
            case "history": mangaPath.append(MangaHistoryRoute())
            case "world": if let world = MangaUniverse.all.first(where: { $0.id == parts.last }) { mangaPath.append(world) }
            case "list": if let list = MangaCollectionList.all.first(where: { $0.id == parts.last }) { mangaPath.append(list) }
            default: mangaPath.append(MangaCollectionsRoute())
            }
        case "linktest": Task { await LinkSelfTest.run() }
        case "comicstest": ComicsSelfTest.run()
        case "communitytest":
            // `-communityOpen YES` leaves the video site in place and shows the page of the first video it found.
            CommunitySelfTest.opens = UserDefaults.standard.bool(forKey: "communityOpen") ? { self.homePath.append($0) } : nil
            Task { await CommunitySelfTest.run() }
        case "importtest": Task { await ImportSelfTest.run() }
        case "hometest": Task { await HomeTilesSelfTest.run() }
        case "voicetest": Task { await SublingVoiceSelfTest.run() }
        case "shadertest": Anime4KSelfTest.run()
        case "youtubetest": YouTubeSelfTest.run()
        case "torrenttest": TorrentEngineSelfTest.run()
        case "sintel": TorrentEngineSelfTest.playSintel()
        case "readtest": Task { await ReadAloudSelfTest.run() }
        case "readbook": Task { try? await Task.sleep(for: .seconds(2)); ReadAloudSelfTest.openBook() }
        case "mangaimport":
            // `-debugImportFile <path>` starts with that backup.
            tab = .manga
            mangaPath.append(MangaImportRoute())
        case "cloudtest": Task { await CloudSelfTest.run() }
        case "updatetest": Task { await UpdateSelfTest.run() }
        case "kids": tab = .discover; discoverPath.append(KidsRoute())
        case "books": tab = .discover; discoverPath.append(BooksRoute())
        case "browse" where parts.count >= 2:
            // `browse:collections|moods|studios|networks|franchises|lists`, `browse:service:netflix`, `browse:list:afi-100-1998`.
            tab = .discover
            if let route = BrowseRoute(debug: Array(parts.dropFirst())) { discoverPath.append(route) }
        case "manga" where parts.count >= 2:
            // `manga:<MangaDex uuid>` opens a title page.
            homePath.append(MangaSummary(id: SuwayomiID.manga(MangaDexClient.serverId, parts[1]), title: "", serverId: MangaDexClient.serverId))
        case "open" where parts.count >= 2:
            homePath.append(DebugPageRoute(name: parts[1]))
        case "subling":
            // `subling` shows Subling's part of Settings → Subtitles & audio; `subling:home|words|cards|reader|settings` one of its pages.
            Task {
                try? await Task.sleep(for: .seconds(2))
                let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                guard let root = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController else { return }
                let pages: [String: SublingPage] = ["home": .home, "words": .words, "cards": .cards, "reader": .reader, "settings": .settings]
                if parts.count > 1, let page = pages[parts[1]] {
                    SublingPages.present(page.url)
                } else {
                    let host = UIHostingController(rootView: NavigationStack { Form { SublingSettingsSections(settings: .shared) }.formStyle(.grouped).harborList() }.preferredColorScheme(.dark))
                    root.present(host, animated: false)
                }
            }
        default: break
        }
    }
    #endif
}

final class HarborAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard [DownloadStore.sessionIdentifier, DownloadStore.wifiSessionIdentifier].contains(identifier) else { completionHandler(); return }
        DownloadStore.shared.backgroundCompletion[identifier] = completionHandler
    }

    func application(_ application: UIApplication,
                     supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        if let mask = PlayerOrientation.mask { return mask }
        // Phones browse in portrait; the player turns to landscape on its own.
        if UIDevice.current.userInterfaceIdiom == .phone, !PlayerOrientation.active, !PlayerOrientation.reading { return .portrait }
        return .allButUpsideDown
    }
}

/// The navigation bar's title face, the one `Font.display` uses.
enum NavigationTitles {
    @MainActor static func apply() {
        func face(_ size: CGFloat, _ weight: UIFont.Weight) -> UIFont {
            let base = UIFont.systemFont(ofSize: size, weight: weight)
            guard ThemeStore.shared.serif else { return base }
            return base.fontDescriptor.withDesign(.serif).map { UIFont(descriptor: $0, size: size) } ?? base
        }
        let nav = UINavigationBar.appearance()
        nav.largeTitleTextAttributes = [.font: face(Studio.wins(.discover) ? 28 : 34, .semibold)]
        nav.titleTextAttributes = [.font: face(Studio.wins(.discover) ? 16 : 18, .semibold)]
    }
}

@main
struct HarborApp: App {
    @UIApplicationDelegateAdaptor(HarborAppDelegate.self) private var appDelegate
    @State private var router = AppRouter()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        TorrentEngine.forgetYesIfOff()
        _ = DownloadStore.shared
        // A tapped notification that starts the app is only handed over to who listens by the end of launching.
        _ = NotificationsStore.shared
        NavigationTitles.apply()
        PlayerPresenter.shared.reporter = LibraryStore.shared
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .modifier(ProfilePickerGate())
                .modifier(ElsewhereNews())
                .modifier(PlayerCover())
                .appLockGated()
                .modifier(OpeningCover())
                .environment(router)
                .preferredColorScheme(ThemeStore.shared.shownScheme)
                .onChange(of: ProfileStore.shared.generation) { router.reset() }
                // Its lock came while something of it was open: that lies above "Who's watching?".
                .onChange(of: ProfileStore.shared.isShut(ProfileStore.shared.activeID)) { _, isShut in if isShut { router.reset() } }
                .onChange(of: ThemeStore.shared.serif) { NavigationTitles.apply() }
                .modifier(StudioToggles())
                .tint(Color.accent)
                .onOpenURL { url in
                    if ThemeImport.isTheme(url) {
                        Task {
                            do { try await ThemeImport.add(url) } catch { router.notice = error.plainWords }
                        }
                        return
                    }
                    // A child can't add addons or leave the kids page through a link.
                    guard !KidsGate.isActive || url.host == "mal" else { return }
                    guard let scheme = url.scheme?.lowercased(), ["stremio", "harbor"].contains(scheme) else { return }
                    if url.host == "mal" { _ = MALStore.shared.handleCallback(url); return }
                    // From the Home Screen widget and the lock screen score.
                    if scheme == "harbor", url.host == "sports" {
                        router.sheet = nil
                        router.reading = nil
                        router.show(.sports)
                        return
                    }
                    // The code Pier shows in a browser. It only fills in the address; connecting takes a tap.
                    if scheme == "harbor", url.host == "link" {
                        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
                        guard let address = items?.first(where: { $0.name == "address" })?.value, TVRemoteStore.homeAddress(address) != nil else { return }
                        TVRemoteStore.shared.address = address
                        TVRemoteStore.shared.isAdding = true
                        router.sheet = .tvRemote
                        return
                    }
                    if TogetherStore.shared.handleDeepLink(url) { return }
                    router.sheet = .install(url.absoluteString)
                }
        }
        .backgroundTask(.appRefresh(MangaUpdates.taskId)) {
            await MangaUpdates.shared.scheduleBackground()
            await MangaUpdates.shared.check()
        }
        .backgroundTask(.appRefresh(AutoDownloads.taskId)) {
            await AutoDownloads.shared.scheduleBackground()
            await AutoDownloads.shared.check()
        }
        .backgroundTask(.appRefresh(SportsLiveAlerts.taskId)) {
            await SportsLiveAlerts.shared.scheduleBackground()
            await SportsReminders.shared.look()
            await SportsLiveAlerts.shared.check()
            await SportsCloseAlerts.shared.check()
            await SportsLiveActivities.shared.refreshAll()
            await LiveReminders.shared.topUp()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { LibraryStore.shared.flush(); StremioAccount.shared.save() }
            if phase == .background {
                MangaUpdates.shared.scheduleBackground()
                AutoDownloads.shared.scheduleBackground()
                SportsLiveAlerts.shared.scheduleBackground()
                SportsCloseAlerts.shared.stop()
                SportsReminders.shared.stop()
                ParentalStore.shared.appDidEnterBackground()
                ProfileStore.shared.mayLeave = false
                TVRemoteStore.shared.appDidEnterBackground()
                CloudSync.shared.appDidEnterBackground()
                HarborReceiver.shared.appDidEnterBackground()
            }
            // Again, for a start before the phone was unlocked.
            if phase == .active { TorrentEngine.forgetYesIfOff() }
            if phase == .active { ProfileStore.shared.openAgain() }
            if phase == .active { LostPin.noteTVs(TVRemoteStore.shared.targets) }
            if phase == .active { HarborReceiver.shared.appDidBecomeActive() }
            if phase == .active { Task { await LiveReminders.shared.topUp() } }
            if phase == .active, OfflineMode.shared.isOn {
                MangaDownloads.shared.resume()
            } else if phase == .active {
                NotificationsStore.shared.refreshInBackground()
                TVRemoteStore.shared.appDidBecomeActive()
                CloudSync.shared.appDidBecomeActive()
                MangaDownloads.shared.resume()
                StremioAccount.shared.syncIfStale()
                Task { await AniListLibrary.shared.refreshIfStale() }
                MangaStore.shared.mergeSources()
                Task { await MangaTracking.shared.fillCountries() }
                Task { await MangaUpdates.shared.checkIfStale() }
                DownloadStore.shared.workThroughPlan()
                Task {
                    await AutoDownloads.shared.checkIfStale()
                    await DownloadStore.shared.saveMissingExtras()
                }
                Task { await SportsLiveAlerts.shared.check() }
                SportsCloseAlerts.shared.keepUpdated()
                SportsReminders.shared.keepUpdated()
                SportsWidgetSync.push()
                SportsLiveActivities.shared.keepUpdated()
            }
        }
    }
}

/// The start screen over everything, until Home has its first titles or a moment has passed. Home loads under it all along.
struct OpeningCover: ViewModifier {
    @Environment(AppRouter.self) private var router
    @State private var isOpen = PierOpening.isWanted && AppSettings.shared.hasOnboarded

    func body(content: Content) -> some View {
        content
            .overlay { if isOpen { PierOpening().onTapGesture(perform: lift).transition(.opacity) } }
            // A link or a tapped notification goes straight to what it is about.
            .onOpenURL { _ in lift() }
            .task {
                guard isOpen else { return }
                let start = Date()
                while isOpen, !Task.isCancelled {
                    let gone = Date().timeIntervalSince(start)
                    if gone >= PierOpening.limit || (gone >= PierOpening.least && isReady) || isCalled { break }
                    try? await Task.sleep(for: .milliseconds(80))
                }
                lift()
            }
    }

    private func lift() { guard isOpen else { return }; withAnimation(.easeOut(duration: 0.35)) { isOpen = false } }
    private var isReady: Bool {
        guard !ProfileStore.shared.active.isKid, router.tab == .home, let home = HomeModel.latest else { return true }
        return !home.hero.isEmpty || home.visibleRows.contains { !$0.metas.isEmpty }
    }
    private var isCalled: Bool {
        let news = NotificationsStore.shared
        return news.openedStream != nil || news.openedGame != nil || news.openedShow != nil || news.openedManga != nil || PlayerPresenter.shared.current != nil
    }
}

/// Shows the player over the app. It goes on the root, outside everything that is built anew when the profile changes:
/// a cover on a view that is replaced closes with it and opens again.
struct PlayerCover: ViewModifier {
    func body(content: Content) -> some View {
        @Bindable var presenter = PlayerPresenter.shared
        content.fullScreenCover(item: $presenter.current) { request in
            Group {
                if let video = request.youTubeID {
                    YouTubeScreen(request: request, videoID: video).id(request.url)
                } else {
                    PlayerScreen(request: request)
                }
            }
                .alwaysDark()
                .defaultAppStorage(ProfileSpace.current.defaults)
        }
    }
}

struct RootView: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        let presenter = PlayerPresenter.shared
        let settings = AppSettings.shared

        ZStack {
            ThemeGround()
                // A tapped "is live" alert opens the stream over whatever is on screen.
                .sportsWebPlayer(Binding(get: { ProfileStore.shared.active.isKid ? nil : NotificationsStore.shared.openedStream.flatMap { URL(string: "https://www.twitch.tv/\($0)") }.map { SportsWebVideo(url: $0) } },
                                         set: { if $0 == nil { NotificationsStore.shared.openedStream = nil } }))
                // Stream alerts belong to the whole phone; a child's profile doesn't open them.
                .onChange(of: NotificationsStore.shared.openedStream, initial: true) { _, stream in
                    if stream != nil, ProfileStore.shared.active.isKid { NotificationsStore.shared.openedStream = nil }
                }
                .onChange(of: NotificationsStore.shared.openedGame, initial: true) { _, game in
                    if game != nil, ProfileStore.shared.active.isKid { NotificationsStore.shared.openedGame = nil }
                }
                .onChange(of: NotificationsStore.shared.openedShow, initial: true) { _, show in
                    if show != nil, ProfileStore.shared.active.isKid { NotificationsStore.shared.openedShow = nil }
                }
            switch FirstPage.of(isKid: ProfileStore.shared.active.isKid, hasOnboarded: settings.hasOnboarded) {
            case .kids:
                KidsRootView()
            case .app:
                MainTabs()
                .onChange(of: ParentalStore.shared.hidesLiveTV) { _, hidden in
                    if hidden, router.bar.contains(.discover) { router.discoverPath = NavigationPath() }
                }
                .onChange(of: NotificationsStore.shared.openedManga, initial: true) { _, manga in
                    guard let manga, !ParentalStore.shared.hidesAnime else { return }
                    NotificationsStore.shared.openedManga = nil
                    router.reading = nil
                    router.sheet = nil
                    router.open(manga, in: .manga)
                }
                .onChange(of: NotificationsStore.shared.openedGame, initial: true) { _, uid in
                    guard let uid else { return }
                    NotificationsStore.shared.openedGame = nil
                    router.reading = nil
                    router.sheet = nil
                    Task {
                        let game = await SportsCloseAlerts.shared.game(uid)
                        router.tab = .home
                        router.homePath = NavigationPath([game.map(SportsRoute.game) ?? .hub])
                    }
                }
                .onChange(of: NotificationsStore.shared.openedShow, initial: true) { _, show in
                    guard let show else { return }
                    NotificationsStore.shared.openedShow = nil
                    guard !ParentalStore.shared.hidesAnime || !AddonStore.isAnimeId(show.id) else { return }
                    router.reading = nil
                    router.sheet = nil
                    router.tab = .home
                    router.homePath = NavigationPath([show])
                }
                .onChange(of: ParentalStore.shared.hidesAnime) { _, hidden in
                    if hidden, router.tab == .manga { router.tab = .home }
                }
                .fullScreenCover(item: $router.reading) { MangaReaderView(request: $0).alwaysDark() }
                .tabBarMinimizeBehavior(.onScrollDown)
                .tvRemoteBar { router.sheet = .tvRemote }
                .modifier(SportsStripUpdates())
                .onChange(of: TVRemoteCasting.shared.sent) { router.sheet = .tvRemote }
                .transition(.opacity)
            case .setup:
                Group {
                    if Studio.on {
                        PierSetupView { withAnimation(.harbor(0.45)) { settings.hasOnboarded = true } }
                    } else {
                        OnboardingView { withAnimation(.harbor(0.45)) { settings.hasOnboarded = true } }
                    }
                }
                .transition(.opacity)
            }
            if FestiveStore.shared.snowOn, !Studio.on { SnowfallView() }
            if settings.hasOnboarded, !ProfileStore.shared.active.isKid, FestiveStore.shared.shouldOffer { SeasonAskCard() }
        }
        .harborUpdateOffer()
        .sheet(item: $router.sheet) { sheet in
            GrownUpGate(isRemote: sheet.id == AppRouter.Sheet.tvRemote.id) {
                switch sheet {
                case .addons:
                    NavigationStack { AddonsView().toolbar { DoneToolbar() } }
                        .classicPage(.settings)
                        .harborSheetBackground()
                case .settings:
                    NavigationStack {
                        #if DEBUG
                        if UserDefaults.standard.string(forKey: "debugRoute") == "sheet:debrid" {
                            DebridSettingsView().toolbar { DoneToolbar() }
                        } else if UserDefaults.standard.string(forKey: "debugRoute") == "sheet:playback" {
                            Form { SettingsPlayerSection(settings: AppSettings.shared) }
                                .formStyle(.grouped).harborList().navigationTitle("Playback")
                                .navigationBarTitleDisplayMode(.inline).toolbar { DoneToolbar() }
                        } else if UserDefaults.standard.string(forKey: "debugRoute") == "sheet:sources" {
                            Form { SettingsStreamsSection(settings: AppSettings.shared) }
                                .formStyle(.grouped).harborList().navigationTitle("Sources & streams")
                                .navigationBarTitleDisplayMode(.inline).toolbar { DoneToolbar() }
                        } else if let page = UserDefaults.standard.string(forKey: "debugRoute"), page.hasPrefix("sheet:page:") {
                            SettingsDebugPage(name: String(page.dropFirst(11))).toolbar { DoneToolbar() }
                        } else {
                            SettingsView().toolbar { DoneToolbar() }
                        }
                        #else
                        SettingsView().toolbar { DoneToolbar() }
                            .pinGated("Unlock Settings", when: ParentalStore.shared.locksSettings)
                        #endif
                    }
                        .classicPage(.settings)
                        .harborSheetBackground()
                case .tvRemote:
                    NavigationStack { TVRemoteView().toolbar { DoneToolbar() } }
                        .harborSheetBackground()
                case .linked:
                    NavigationStack { TVRemoteSettingsView().toolbar { DoneToolbar() } }
                        .harborSheetBackground()
                case .customizeHome:
                    NavigationStack { HomeCustomizeView().toolbar { DoneToolbar() }.pinGated("Unlock Settings", when: ParentalStore.shared.locksSettings) }
                        .classicPage(.settings)
                        .harborSheetBackground()
                case .customizeMenu:
                    NavigationStack { MenuCustomizeView().toolbar { DoneToolbar() }.pinGated("Unlock Settings", when: ParentalStore.shared.locksSettings) }
                        .classicPage(.settings)
                        .harborSheetBackground()
                case .install(let url):
                    AddonInstallSheet(url: url)
                        .classicPage(.settings)
                        .presentationDetents([.medium, .large])
                        .harborSheetBackground()
                }
            }
            .id(sheet.id)
            .offlineNotice(inSheet: true)
        }
        .alert("Pier", isPresented: Binding(get: { router.notice != nil }, set: { if !$0 { router.notice = nil } })) {
            Button("OK") { router.notice = nil }
        } message: { Text(router.notice ?? "") }
        .togetherHost()
        .offlineNotice()
        .onChange(of: ProfileStore.shared.generation) {
            // The new person's addons and account haven't been looked at since the app started.
            if !OfflineMode.shared.isOn { Task { await goOnline() } }
        }
        .onChange(of: OfflineMode.shared.isOn) { _, isOn in
            guard !isOn else { return }
            MangaDownloads.shared.reconnected()
            Task { await goOnline() }
        }
        .onChange(of: presenter.current == nil) { _, isClosed in
            if isClosed {
                Task { await StremioAccount.playerClosed() }
                Task { await LinkCenter.shared.playerClosed() }
            }
            // Back to portrait browsing once the player is gone.
            for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                scene.keyWindow?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            }
        }
        .task {
            #if DEBUG
            await DebridPretend.linkKeys()
            await CommunitySelfTest.putDebugExtension()
            router.applyDebugRoute()
            #endif
            ForeignAddons.shared.syncNovels()
            guard !OfflineMode.shared.isOn else { return }
            await goOnline()
        }
    }

    private func goOnline() async {
        await AddonStore.refreshWithAccount()
        await LibraryStore.shared.findWaitingNext()
        DownloadStore.shared.workThroughPlan()
        await AutoDownloads.shared.checkIfStale()
        await DownloadStore.shared.saveMissingExtras()
        await ForeignAddons.shared.checkForUpdates()
        await VideoSites.shared.checkForUpdates()
    }
}

#if DEBUG
/// `-debugRoute sheet:page:appearance` and friends: one settings page on its own, for screenshots.
private struct SettingsDebugPage: View {
    let name: String
    var body: some View {
        switch name {
        case "profiles": ProfilesSettingsView()
        case "github": HarborAccountView()
        case "trackers": TrackersSettingsView()
        case "customize": HomeCustomizeView()
        case "menu": MenuCustomizeView()
        case "year": YearInReviewView()
        case "sponsorblock": form { SponsorBlockSettingsSection() }
        case "theme": ThemeEditorView(draft: .fromCurrent())
        case "onboarding": OnboardingView {}
        case "setup": PierSetupView {}
        case "metadata": form { SettingsMetadataSection(settings: .shared); MetadataKeysSection() }
        case "interface": form { SettingsInterfaceSection(settings: .shared); HomeRailsSettingsSection() }
        default: form { ThemePickerSection(); CustomThemesSection(); SettingsAppearanceSection(settings: .shared); SettingsInterfaceSection(settings: .shared) }
        }
    }
    private func form(@ViewBuilder _ content: () -> some View) -> some View {
        Form { content() }.formStyle(.grouped).harborList().navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
    }
}
#endif

/// "Done" button for sheets that host a pushed-style screen.
struct DoneToolbar: ToolbarContent {
    @Environment(\.dismiss) private var dismiss
    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button("Done") { dismiss() }.fontWeight(.semibold)
        }
    }
}

extension View {
    @ViewBuilder fileprivate func debugPages() -> some View {
        #if DEBUG
        navigationDestination(for: DebugPageRoute.self) { DebugPage(name: $0.name) }
        #else
        self
        #endif
    }

    /// Registers every route the tab stacks can push. What is around a stack reaches the pushed pages too, so each says for itself
    /// whose cards and buttons it wears.
    func harborDestinations() -> some View {
        self
            .navigationDestination(for: AppTab.self) { OpenedPage(page: $0) }
            .navigationDestination(for: MetaItem.self) { meta in KidsTitleGate(meta: meta) { DetailView(meta: meta) }.studioPage() }
            .navigationDestination(for: ResumeRoute.self) { route in KidsTitleGate(meta: route.meta) { DetailView(meta: route.meta, autoPlay: true, videoId: route.videoId) }.studioPage() }
            .navigationDestination(for: CatalogRoute.self) { CatalogGridView(route: $0).classicPage(.discover) }
            .navigationDestination(for: StreamRoute.self) { route in KidsTitleGate(meta: route.meta) { StreamPickerView(route: route) }.studioPage() }
            .navigationDestination(for: AwardsRoute.self) { AwardsView(route: $0).studioPage() }
            .navigationDestination(for: LiveTVRoute.self) { _ in LiveTVView().darkLiveTV().classicPage(.live) }
            .navigationDestination(for: BooksRoute.self) { _ in BooksPage().classicPage(.books) }
            .navigationDestination(for: VideoSitesRoute.self) { $0.destination.studioPage() }
            .navigationDestination(for: SportsRoute.self) { $0.destination.classicPage(.sports) }
            .navigationDestination(for: MangaSummary.self) { MangaDetailView(manga: $0).studioPage() }
            .navigationDestination(for: AniListMangaRoute.self) { MangaDetailView(entry: $0.entry, from: $0.chapter).studioPage() }
            .navigationDestination(for: MangaSourceRoute.self) { MangaSourceBrowseView(server: $0.server).studioPage() }
            .navigationDestination(for: MangaNameRoute.self) { MangaOtherSourcesView(title: $0.title, isComic: $0.isComic).studioPage() }
            .navigationDestination(for: MangaHistoryRoute.self) { _ in MangaHistoryView().studioPage() }
            .navigationDestination(for: MangaListsRoute.self) { MangaListsView(route: $0).studioPage() }
            .navigationDestination(for: MangaBookmarksRoute.self) { _ in MangaBookmarksView().studioPage() }
            .navigationDestination(for: MangaImportRoute.self) { _ in MangaImportView().studioPage() }
            .navigationDestination(for: MangaCollectionsRoute.self) { _ in MangaCollectionsView().studioPage() }
            .navigationDestination(for: MangaUniverse.self) { MangaUniverseView(universe: $0).studioPage() }
            .navigationDestination(for: MangaCollectionList.self) { MangaCollectionListView(list: $0).studioPage() }
            .navigationDestination(for: OfflineShowRoute.self) { OfflineShowView(metaId: $0.metaId).studioPage() }
            .navigationDestination(for: OfflineMangaRoute.self) { OfflineMangaView(mangaId: $0.mangaId).studioPage() }
            .navigationDestination(for: MangaDownloadsRoute.self) { _ in MangaDownloadsView().studioPage() }
            .navigationDestination(for: TMDBGridRoute.self) { TMDBGridView(route: $0).classicPage(.homeRows) }
            .navigationDestination(for: AnimeGridRoute.self) { AnimeGridView(route: $0).classicPage(.homeRows) }
            .navigationDestination(for: HomeFolderRoute.self) { HomeFolderView(route: $0).classicPage(.homeRows) }
            .navigationDestination(for: HomePageRoute.self) { $0.destination.studioPage() }
            .metadataDestinations()
            .debugPages()
            .navigationDestination(for: BrowseRoute.self) { $0.destination.classicPage(.discover) }
            .navigationDestination(for: KidsRoute.self) { _ in KidsView().studioPage() }
            .navigationDestination(for: KidsWorldRoute.self) { KidsWorldView(franchise: $0.franchise).studioPage() }
    }
}
