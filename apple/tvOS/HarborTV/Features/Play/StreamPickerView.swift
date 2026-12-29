import SwiftUI

/// The stream picker for a movie or an episode: live results from every stream addon and the user's media
/// servers, grouped by quality, with the best pick on top. Owner of `Destinations.streams`.
struct StreamPickerView: View {
    @State private var model: StreamPickerModel
    @State private var didFocusList = false
    @State private var landing: Task<Void, Never>?
    @State private var light = PlayRowLight()
    /// The sources in the list. New ones wait in the model while it scrolls.
    @State private var shown: [PlayPickerGroup] = []
    @State private var position = ScrollPosition(idType: String.self)
    @State private var isMoving = false
    /// New rows came in above the lit one, and it still has to go to its exact place.
    @State private var settles = false
    /// A film or a question lies over the list, or did until just now and the light isn't back yet.
    @State private var isUnder = false
    @State private var isShown = false
    @State private var asksFilterPIN = false
    @State private var filterIsLocked = false
    @State private var turnsFilterOff = false
    @FocusState private var focus: PlayPickerFocus?
    @FocusState private var pageButton: Bool
    @Environment(\.theme) private var theme
    @Environment(\.navigate) private var navigate
    @Environment(\.dismiss) private var dismiss
    /// Where the page starts. The system's menu across the top, which kids, Harbor classic and the Apple style have, lies over it down to 115 points (BUG 946).
    private var room: CGFloat { MenuPosition.current == .top && (!Studio.on || TopBarStyle.current == .apple) ? 126 : 70 }

    /// - Parameter autoPlay: nil follows the Play press that opened the screen (`PlayActions.play`); true or false forces it.
    init(item: MediaItem, episode: Episode?, episodes: [Episode], autoPlay: Bool? = nil) {
        _model = State(initialValue: StreamPickerModel(item: item, episode: episode, episodes: episodes, autoPlay: autoPlay))
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Group { if Studio.on { studio } else { classic } }
                .disabled(model.stopped != nil)
            if let stopped = model.stopped {
                DebridStopCard(stop: stopped.stop, inVideo: false, isBusy: stopped.isBusy, id: stopped.id,
                               again: { model.goOnAfterDebrid() }, other: closeStop,
                               without: { model.goOnAfterDebrid(withoutDebrid: true) }, close: closeStop)
            }
        }
        .ignoresSafeArea(edges: .top)
        .defaultFocus($focus, model.isAutoActive ? .autoPrimary : model.firstFocusID.map { .row($0) })
        .onExitCommand(perform: model.isAutoActive ? { model.cancelAuto() } : nil)
        .task { model.start() }
        .onAppear { isShown = true }
        .onDisappear {
            isShown = false
            landing?.cancel()
            light.wanted = nil
            model.stop()
        }
        .onChange(of: model.firstFocusID) { _, id in focusList(id) }
        .onChange(of: model.isEmptyPage, initial: true) { _, isEmpty in if isEmpty { focusEmptyPage() } }
        .onChange(of: model.auto) { _, state in
            switch state {
            case .off:
                didFocusList = false
                focusList(model.firstFocusID)
            case .searching, .exhausted: focus = .autoSecondary
            case .starting: focus = .autoPrimary
            }
        }
        .onChange(of: model.shouldDismiss) { _, leave in if leave { dismiss() } }
        .systemAlert("Play this torrent?", isPresented: Binding(get: { model.askingAbout != nil }, set: { if !$0 { model.askingAbout = nil } }),
               presenting: model.askingAbout) { stream in
            Button("Play") { model.agreeToTorrents(stream) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text(TorrentEngine.notice)
        }
        // The new list waits until the PIN page is gone: focus set behind it is lost, and then nothing has it.
        .fullScreenCover(isPresented: $asksFilterPIN, onDismiss: {
            guard turnsFilterOff else { return }
            turnsFilterOff = false
            turnOffFilter()
        }) {
            SettingsPinPad(title: "Turn off the filter", subtitle: "Enter a grown-up's PIN", expected: SettingsLock.parentPINs,
                           onComplete: { _ in turnsFilterOff = true; asksFilterPIN = false }, onCancel: { asksFilterPIN = false })
                .settingsCoverChrome(theme)
        }
        .systemAlert("This page is locked", isPresented: $filterIsLocked) {
            Button("Switch profile") { NotificationCenter.default.post(name: .harborShowProfilePicker, object: nil) }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Ask a grown-up to switch profiles.") }
    }

    @ViewBuilder
    private var studio: some View {
        RoomBackground().modifier(LendsLivingColor(url: model.item.backdrop ?? model.episode?.thumbnail ?? model.item.poster, isTitle: true))
        if model.isAutoActive {
            StudioHeroArt(url: model.item.backdrop ?? model.episode?.thumbnail ?? model.item.poster, height: 1080).ignoresSafeArea()
            PlayAutoStage(model: model, focus: $focus).padding(.horizontal, Metrics.gutter)
        } else {
            HStack(alignment: .top, spacing: 48) {
                PlayPickerSide(model: model).frame(width: 420, alignment: .leading)
                sources.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, room)
        }
    }

    @ViewBuilder
    private var classic: some View {
        // Full-screen, evenly dimmed artwork: the source list scrolls the whole height, so the backdrop must not end part-way down.
        Color.clear
            .overlay {
                RemoteImage(url: model.item.backdrop ?? model.episode?.thumbnail ?? model.item.poster, maxPixel: 1920) { theme.canvas }
            }
            .overlay(theme.canvas.opacity(0.74))
            .clipped()
            .ignoresSafeArea()
        HStack(alignment: .top, spacing: 64) {
            PlayPickerSidebar(model: model)
                .frame(width: 470, alignment: .leading)
            Group {
                if model.isAutoActive {
                    PlayAutoCard(model: model, focus: $focus)
                } else {
                    sources
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.top, room)
    }

    /// Back to the list, on the source it was about.
    private func closeStop() {
        let row = model.stopped?.stream.id
        model.closeDebridStop()
        Task {
            try? await Task.sleep(for: .milliseconds(80))
            focus = (row ?? model.firstFocusID).map { .row($0) }
        }
    }

    /// Lands focus on the best row once, when the first rows arrive; after that the viewer is in charge. When a slower add-on brings
    /// a better pick, the light stays where it is (BUG 852), and only if nothing has it the best row gets it.
    private func focusList(_ id: String?) {
        guard !model.isAutoActive, light.wanted == nil, let id else { return }
        let isFirst = !didFocusList
        didFocusList = true
        if isFirst { focus = .row(id) }
        landing?.cancel()
        // A row that is only just coming in can miss that, and then nothing has focus (BUG 756).
        landing = Task {
            var isLanding = isFirst
            for _ in 0..<30 {
                try? await Task.sleep(for: .milliseconds(100))
                guard !Task.isCancelled, !model.isAutoActive, model.stopped == nil, PlayerPresenter.shared.current == nil,
                      let best = model.firstFocusID else { return }
                if FocusKeeper.hasFocus, !(isLanding && focus == .refresh) {
                    isLanding = false
                    continue
                }
                focus = nil
                await Task.yield()
                focus = .row(best)
            }
        }
    }

    /// New sources come in with the lit one held at its place on the screen. Else they push it off, the list takes it away with the
    /// light, and a press on the remote in that moment is lost (BUG 866).
    private func showSources() {
        let groups = model.groups
        guard shown != groups || settles, !isMoving || light.id == nil else { return }
        // Under a film no row is lit, so none could be held. All the new rows at once push away the one that was played, and after
        // Back nothing has the light.
        guard shown.isEmpty || !isUnder && !isCovered else { return }
        guard let lit = light.id, !shown.isEmpty, shown != groups else {
            // All there. The heights of rows that weren't drawn were a guess, so the lit one goes to its exact place.
            if settles, shown == groups, let lit = light.place(in: groups.flatMap { $0.streams.map(\.id) }) {
                position.scrollTo(id: "row:" + lit.id, anchor: UnitPoint(x: 0.5, y: lit.y))
            }
            settles = false
            light.held = nil
            if shown != groups { show(groups) }
            return
        }
        let next = PlayPickerLine.step(from: shown, to: groups, lit: lit)
        let lines = PlayPickerLine.all(next).map(\.id)
        let rows = next.flatMap { $0.streams.map(\.id) }, y = light.offset(from: PlayPickerLine.all(shown).map(\.id), to: lines, in: rows)
        if let y {
            light.held = light.place(in: rows)
            position.scrollTo(y: y)
            light.offset = y
        }
        show(next)
        guard y != nil || next != groups else { return }
        settles = true
        Task {
            try? await Task.sleep(for: .milliseconds(16))
            showSources()
        }
    }

    private var isCovered: Bool { PlayerPresenter.shared.current != nil || model.askingAbout != nil || model.stopped != nil }

    /// What came in meanwhile goes into the list once the light is back on its row, which then keeps its place.
    private func uncovered() {
        Task {
            for _ in 0..<30 where light.id == nil { try? await Task.sleep(for: .milliseconds(50)) }
            guard !isCovered else { return }
            isUnder = false
            let lost = light.id == nil && !FocusKeeper.hasFocus ? light.last : nil
            showSources()
            if let lost, isShown { light.onLost?(lost) }
        }
    }

    private func show(_ groups: [PlayPickerGroup]) {
        light.listed(groups.flatMap { $0.streams.map(\.id) })
        shown = groups
    }

    /// The list only keeps the rows near the screen. When a slow add-on brings many above the lit one, that one is taken away with the
    /// light, and nothing or another source is lit (BUG 852). The list goes to where the row is now, and it gets the light back.
    private func relight(_ id: String, in list: ScrollViewProxy) {
        landing?.cancel()
        light.wanted = id
        landing = Task {
            var before: ObjectIdentifier?
            for turn in 0..<10 {
                try? await Task.sleep(for: .milliseconds(60))
                guard !Task.isCancelled else { return }
                let row = model.visibleStreams.contains { $0.id == id } ? id : model.firstFocusID
                guard isShown, !model.isAutoActive, model.stopped == nil, PlayerPresenter.shared.current == nil, let row, light.id != row else { break }
                // The viewer has gone somewhere else meanwhile, for example to a filter.
                let now = FocusKeeper.item
                if turn == 0 { before = now } else if light.id == nil, let now, now != before { break }
                list.scrollTo("row:" + row, anchor: .center)
                try? await Task.sleep(for: .milliseconds(60))
                focus = nil
                await Task.yield()
                focus = .row(row)
            }
            if !Task.isCancelled { light.wanted = nil }
        }
    }

    /// The button that was pressed goes away with the empty page. Focus moves to one that stays first: on a page where nothing has
    /// it, Back on the remote closes Pier (BUG 756).
    private func turnOffFilter() {
        Task {
            for _ in 0..<20 where focus != .refresh || !FocusKeeper.hasFocus {
                focus = .refresh
                try? await Task.sleep(for: .milliseconds(50))
            }
            didFocusList = false
            model.turnOffChildsFilter()
        }
    }

    /// A page without rows starts on its button. Else focus stays on the first filter, with the menu over it (BUG 749).
    private func focusEmptyPage() {
        Task {
            // A button on a page that is only just coming in can miss it, so it is asked for again (BUG 899).
            await FocusKeeper.bring {
                !model.isEmptyPage || !isShown || RemoteKeys.isCovered
                    || FocusKeeper.hasFocus && (isChild && model.collection.allWasHidden ? pageButton : focus == .emptyAction)
            } ask: {
                (pageButton, focus) = (false, nil)
                await Task.yield()
                if isChild && model.collection.allWasHidden { pageButton = true } else { focus = .emptyAction }
            }
        }
    }

    /// The same for a page with one button instead of the list (BUG 919).
    private func focusButton() async {
        await FocusKeeper.bring { pageButton && FocusKeeper.hasFocus || RemoteKeys.isCovered } ask: {
            pageButton = false
            await Task.yield()
            pageButton = true
        }
    }

    // MARK: List

    /// Add-ons are a grown-up's, so a child gets no button that ends at a locked page (BUG 648).
    private var isChild: Bool { ParentalGate.isActive }
    static func noSources(for title: String) -> String {
        ParentalGate.isActive ? "Ask a grown-up to add a source."
            : "Pier needs at least one stream add-on before it can play \(title). Install one in Add-ons, then come back."
    }

    /// Never without a button: on a page where nothing takes focus, Back on the remote closes Pier (BUG 648).
    static var noSourcesAction: String { ParentalGate.isActive ? "Go back" : "Open add-ons" }
    private func leaveNoSources() {
        if isChild { dismiss() } else { navigate(.settings("addons")) }
    }

    @ViewBuilder
    private var sources: some View {
        if model.hasNoStreamAddons && model.copies.isEmpty {
            if let miss = model.serverMiss {
                if miss == .notAsked {
                    StatusView(symbol: "wifi.exclamationmark", title: miss.title, message: miss.message, actionTitle: "Try again", actionFocus: $pageButton) { model.findCopies() }
                        .task { await focusButton() }
                } else {
                    StatusView(symbol: "questionmark.folder", title: miss.title,
                               message: isChild ? miss.message : miss.message + " With a stream add-on Pier can look elsewhere too.",
                               actionTitle: Self.noSourcesAction, actionFocus: $pageButton, action: leaveNoSources)
                        .task { await focusButton() }
                }
            } else if model.copiesLoaded {
                StatusView(symbol: "puzzlepiece.extension",
                           title: "No streaming sources yet",
                           message: Self.noSources(for: model.item.title),
                           actionTitle: Self.noSourcesAction, actionFocus: $pageButton, action: leaveNoSources)
                    .task { await focusButton() }
            } else {
                LoadingView(caption: "Looking for sources")
            }
        } else {
            VStack(alignment: .leading, spacing: 18) {
                filterRail
                // A child's rows only have a lock, so what is said about them stays in view, also far down the list.
                if isChild, hasBanner { VStack(alignment: .leading, spacing: 12) { banners }.padding(.horizontal, 24) }
                ScrollViewReader { list in ScrollView {
                    LazyVStack(alignment: .leading, spacing: Studio.on ? 0 : 12) {
                        if !isChild { banners }
                        if let miss = model.serverMiss {
                            HStack(spacing: 24) {
                                Text(miss.title + ".").font(.harborCaption).foregroundStyle(theme.inkMuted)
                                if miss == .notAsked {
                                    Button("Try again") { model.findCopies() }.buttonStyle(HarborButtonStyle(.secondary, compact: true))
                                }
                            }
                            .padding(.leading, 24)
                        }
                        if !model.copies.isEmpty {
                            sectionHeader("Your servers", count: model.copies.count)
                            ForEach(model.copies) { copy in
                                PlayServerRow(copy: copy, model: model, focus: $focus).playListRow(isFirst: copy.id == model.copies.first?.id)
                            }
                        }
                        ForEach(PlayPickerLine.all(shown.isEmpty ? model.groups : shown)) { line in
                            switch line {
                            case .header(let group): sectionHeader(group.title, count: group.id == "best" ? nil : group.streams.count)
                                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { light.heights[line.id] = $0 }
                            case .row(let stream, let isFirst):
                                PlayStreamRow(stream: stream, model: model, light: light, focus: $focus) { navigate(.settings($0)) }.playListRow(isFirst: isFirst)
                                    .onGeometryChange(for: CGFloat.self) { row in
                                        row.bounds(of: .scrollView).map { -$0.minY / max(1, $0.height - row.size.height) } ?? 0
                                    } action: { light.places[stream.id] = $0 }
                                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { light.heights[line.id] = $0 }
                            }
                        }
                        footer
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, 24)
                    .padding(.bottom, 80)
                }
                .scrollPosition($position)
                .onScrollPhaseChange { _, phase in
                    isMoving = phase != .idle
                    showSources()
                }
                .focusSection()
                .onAppear {
                    light.spacing = Studio.on ? 0 : 12
                    light.onLost = { relight($0, in: list) }
                }
                .onScrollGeometryChange(for: CGPoint.self) { CGPoint(x: $0.containerSize.height, y: $0.contentOffset.y + $0.contentInsets.top) } action: { _, now in
                    (light.screen, light.offset) = (now.x, now.y)
                }
                .onChange(of: model.groups, initial: true) { showSources() }
                .onChange(of: isCovered) { _, isCovered in if isCovered { isUnder = true } else { uncovered() } }
                .onReceive(NotificationCenter.default.publisher(for: UIFocusSystem.didUpdateNotification)) { note in
                    let update = note.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext
                    let heading = update?.focusHeading ?? []
                    light.moved(byPress: !heading.isEmpty, upOrDown: !heading.isDisjoint(with: [.up, .down]))
                }
                }
            }
        }
    }

    @ViewBuilder
    private func sectionHeader(_ title: String, count: Int?) -> some View {
        if Studio.on {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(title).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(theme.ink)
                if let count { Text(String(count)).font(.studio(Studio.metaSize)).foregroundStyle(theme.inkMuted).monospacedDigit() }
            }
            .padding(.top, 30).padding(.bottom, 10)
            .padding(.leading, 24)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
        } else {
            classicHeader(title, count: count)
        }
    }

    private func classicHeader(_ title: String, count: Int?) -> some View {
        HStack(spacing: 12) {
            Text(title).font(.harborCaption).fontWeight(.bold).foregroundStyle(theme.ink)
            if let count { Text(String(count)).font(.harborCaption).foregroundStyle(theme.inkSubtle) }
        }
        .padding(.top, 18)
        .padding(.leading, 6)
    }

    private var filterRail: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 14) {
                if model.offersFilters { Chip(title: "All", selected: !model.hasFilters) { model.clearFilters() } }
                if model.offersKinds {
                    ForEach([SourceKind.torrents, .online], id: \.self) { kind in
                        Chip(title: kind.title, selected: model.choice.kind == kind) { model.choice.kind = model.choice.kind == kind ? .all : kind }
                    }
                }
                if !model.collection.streams.isEmpty { PlayLanguageMenu(model: model) }
                if model.cachedCount > 0 {
                    Chip(title: "Cached only · \(model.cachedCount)", symbol: "bolt.fill", selected: model.cachedOnly) { model.cachedOnly.toggle() }
                }
                ForEach(model.resolutionOptions, id: \.resolution) { option in
                    Chip(title: "\(option.resolution.rawValue) · \(option.count)", selected: model.resolution == option.resolution) {
                        model.resolution = model.resolution == option.resolution ? nil : option.resolution
                    }
                }
                if model.addonOptions.count > 1 {
                    ForEach(model.addonOptions, id: \.status.id) { option in
                        Chip(title: "\(option.status.name) · \(option.count)", selected: model.addonURL == option.status.id) {
                            model.addonURL = model.addonURL == option.status.id ? nil : option.status.id
                        }
                    }
                }
                if !isChild { Chip(title: model.sortMode == .harbor ? "Pier pick" : "Add-on order", symbol: "arrow.up.arrow.down") { model.toggleSort() } }
                Chip(title: "Refresh", symbol: "arrow.clockwise") { model.refresh() }
                    .focused($focus, equals: .refresh)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        // Scrolled along, the first filters fade out before they reach the poster (BUG 864).
        .mask {
            HStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: 40)
                Rectangle()
            }
            .padding(.leading, -16).padding(.trailing, -300).padding(.vertical, -40)
        }
        .focusSection()
    }

    @ViewBuilder
    private var banners: some View {
        if Studio.on { VStack(spacing: 16) { bannerList }.padding(.top, hasBanner ? 12 : 0) } else { bannerList }
    }

    private var hasBanner: Bool { model.failure != nil || model.onlyUnsupported || model.collection.preferenceFellBack }

    @ViewBuilder
    private var bannerList: some View {
        if let failure = model.failure {
            PlayPickerBanner(symbol: "exclamationmark.triangle.fill", message: failure.message, isError: true) {
                if let next = failure.suggestion {
                    Button { model.select(next) } label: { Label("Try \(next.titleLine)", systemImage: "play.fill") }
                        .buttonStyle(HarborButtonStyle(.primary, compact: true))
                }
                if !isChild, let section = failure.settingsSection, let label = failure.settingsLabel {
                    Button(label) { navigate(.settings(section)) }.buttonStyle(HarborButtonStyle(.secondary, compact: true))
                }
                Button("Dismiss") { model.dismissFailure() }.buttonStyle(HarborButtonStyle(.ghost, compact: true))
            }
        }
        if model.onlyUnsupported {
            PlayPickerBanner(symbol: "lock.fill", message: unsupportedMessage, answers: model.answers,
                             hasActions: !isChild && unsupportedRemedy != nil) {
                if !isChild, let remedy = unsupportedRemedy {
                    Button(remedy.label) { navigate(.settings(remedy.section)) }.buttonStyle(HarborButtonStyle(.primary, compact: true))
                }
            }
        }
        if model.collection.preferenceFellBack {
            PlayPickerBanner(symbol: "line.3.horizontal.decrease.circle", message: "No sources match your saved filter. Showing all sources.") {
                EmptyView()
            }
        }
    }

    private var unsupportedReasons: [String] {
        var seen: Set<String> = []
        return model.collection.streams.compactMap(\.playability.reason).filter { seen.insert($0).inserted }
    }
    private var unsupportedRemedy: (section: String, label: String)? {
        unsupportedReasons.lazy.compactMap(StreamPickerModel.remedy).first
    }
    private var unsupportedMessage: String {
        if isChild { return "\(Self.childsNothing.title). \(Self.childsNothing.message)" }
        let reason = unsupportedReasons.first { StreamPickerModel.remedy(for: $0) != nil } ?? unsupportedReasons.first
        return "None of these sources can play on Apple TV yet. \(reason ?? "")".trimmingCharacters(in: .whitespaces)
    }

    @ViewBuilder
    private var footer: some View {
        let collection = model.collection
        if model.isLoading, Studio.on, collection.streams.isEmpty, model.copies.isEmpty {
            PlayPickerSkeleton()
        } else if model.isLoading {
            HStack(spacing: 18) {
                ProgressView()
                Text(collection.streams.isEmpty ? "Looking for sources" : "More sources are still arriving")
                    .font(.harborLabel).foregroundStyle(theme.inkMuted)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, collection.streams.isEmpty && model.copies.isEmpty ? 140 : 28)
        } else if collection.streams.isEmpty {
            if model.copies.isEmpty { emptyState }
        } else if model.visibleStreams.isEmpty {
            StatusView(symbol: "line.3.horizontal.decrease.circle",
                       title: model.choice.language.map { "Not found in \(LanguageBook.name($0))" } ?? "No sources match these filters",
                       actionTitle: "Clear filters") { model.clearFilters() }
        }
        if !isChild, !collection.streams.isEmpty || !model.copies.isEmpty { hiddenRows }
    }

    /// What the rules and the settings left out, at the end of the list.
    @ViewBuilder
    private var hiddenRows: some View {
        let fakes = model.collection.hiddenAsFake.count
        let settings = model.collection.hiddenBySettings.count
        if fakes + settings > 0 {
            VStack(spacing: 12) {
                if fakes > 0 {
                    hiddenRow("eye.slash", "\(fakes) hidden as fake or mismatched", "See what they are and why they are not in the list")
                }
                if settings > 0 {
                    hiddenRow("slider.horizontal.3", "\(settings) hidden by your settings", "Quality, size, language and the other rules you set")
                }
            }
            .padding(.top, Studio.on ? 40 : 24)
        }
    }

    private func hiddenRow(_ symbol: String, _ title: String, _ detail: String) -> some View {
        Button(action: openHidden) {
            ListRowLabel(symbol: symbol, title: title, detail: detail, showsChevron: true)
        }
        .buttonStyle(ListRowButtonStyle())
    }

    private func openHidden() {
        guard !isChild else { return }
        navigate(Route(id: "streams-hidden:\(model.item.id):\(model.episode?.id ?? "")") { [model] in StreamHiddenView(model: model) })
    }

    /// Settings are a grown-up's, so this asks like they do, but every time.
    private func askAboutFilter() {
        if SettingsLock.shared.door == .shut { filterIsLocked = true }
        else if SettingsLock.parentPINs.isEmpty { turnOffFilter() }
        else { asksFilterPIN = true }
    }

    static let childsNothing = (title: "None of these can be played here", message: "Ask a grown-up.")

    @ViewBuilder
    private var emptyState: some View {
        if isChild, model.collection.allWasHidden {
            // Nothing here lets a child around the rules (BUG 726): only the way back, or the filter with a grown-up's PIN.
            let isFilter = model.collection.filterHidesAll
            StatusView(symbol: "lock", title: Self.childsNothing.title, message: Self.childsNothing.message,
                       actionTitle: isFilter ? "Turn off the filter" : "Go back", actionFocus: $pageButton) { if isFilter { askAboutFilter() } else { dismiss() } }
        } else {
            emptyLadder
        }
    }

    /// Why the list is empty. A child reads nothing about add-ons (BUG 757).
    static func emptyWords(_ collection: StreamCollection, hasDebrid: Bool) -> (title: String, message: String) {
        if ParentalGate.isActive { return (NothingStarts.title, NothingStarts.message) }
        let dropped = collection.hiddenAsFake.count, recordings = collection.cinemaRecordings, failed = collection.failedAddons
        if recordings > 0 {
            return ("Only cinema recordings so far", recordings == 1 ? "1 source was filmed or copied in a cinema, and you chose to hide those."
                : "\(recordings) sources were filmed or copied in a cinema, and you chose to hide those.")
        }
        if dropped > 0 {
            return ("Strict filters dropped everything", dropped == 1 ? "Pier dropped 1 suspicious or mismatched result." : "Pier dropped \(dropped) suspicious or mismatched results.")
        }
        if !failed.isEmpty { return ("No sources found", "\(failed.map(\.name).joined(separator: ", ")) did not answer. Try again in a moment.") }
        return ("No sources found", "Pier asked \(collection.addons.count == 1 ? "1 add-on" : "\(collection.addons.count) add-ons") and got nothing back."
            + (hasDebrid ? "" : " A debrid service or more stream add-ons usually turn up results."))
    }

    /// Upstream's empty ladder: retry, then widen the trust filter step by step.
    private var emptyLadder: some View {
        let dropped = model.collection.hiddenAsFake.count
        let recordings = model.collection.cinemaRecordings
        let (title, message) = Self.emptyWords(model.collection, hasDebrid: DebridAccounts.shared.hasAny)
        return VStack(spacing: Studio.on ? 0 : 20) {
            if Studio.on {
                StudioEmpty(title: title, message: message).padding(.bottom, -40)
            } else {
                Image(systemName: "magnifyingglass").font(.system(size: 64, weight: .light)).foregroundStyle(theme.inkSubtle)
                Text(title).font(.harborRowTitle).foregroundStyle(theme.ink)
                Text(message).font(.harborBody).foregroundStyle(theme.inkMuted).multilineTextAlignment(.center).frame(maxWidth: 820)
            }
            HStack(spacing: 20) {
                if recordings > 0 {
                    Button("Show them") { model.refresh(filterLevel: model.widenedTo, recordings: true) }.buttonStyle(HarborButtonStyle(.primary))
                        .focused($focus, equals: .emptyAction)
                } else if dropped > 0, model.filterLevel == .strict {
                    Button("Search wider") { model.refresh(filterLevel: .balanced) }.buttonStyle(HarborButtonStyle(.primary))
                        .focused($focus, equals: .emptyAction)
                    Button("Show everything") { model.refresh(filterLevel: .off) }.buttonStyle(HarborButtonStyle(.secondary))
                } else if dropped > 0, model.filterLevel == .balanced {
                    Button("Show everything") { model.refresh(filterLevel: .off) }.buttonStyle(HarborButtonStyle(.primary))
                        .focused($focus, equals: .emptyAction)
                } else {
                    Button("Try again") { model.refresh(filterLevel: model.widenedTo) }.buttonStyle(HarborButtonStyle(.primary))
                        .focused($focus, equals: .emptyAction)
                    if isChild { Button("Go back") { dismiss() }.buttonStyle(HarborButtonStyle(.secondary)) }
                    if !isChild, !DebridAccounts.shared.hasAny {
                        Button("Set up a debrid service") { navigate(.settings("debrid")) }.buttonStyle(HarborButtonStyle(.secondary))
                    }
                }
                if dropped + recordings > 0 {
                    Button("See what was hidden", action: openHidden).buttonStyle(HarborButtonStyle(.secondary))
                }
            }
            .padding(.top, 8)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 70)
        .focusSection()
    }
}

/// The left column: what is about to play, where it resumes, and how each addon is doing.
private struct PlayPickerSidebar: View {
    let model: StreamPickerModel
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            RemoteImage(url: model.item.poster, maxPixel: 500) { PosterFallback(item: model.item) }
                .frame(width: 190, height: 285)
                .clipShape(RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
                .shadow(color: .black.opacity(0.45), radius: 20, y: 12)
            VStack(alignment: .leading, spacing: 8) {
                Text(model.item.title).font(.harborTitle).foregroundStyle(theme.ink).lineLimit(3).minimumScaleFactor(0.7)
                if let line = model.episodeLine {
                    Text(line).font(.harborBody).foregroundStyle(theme.inkMuted).lineLimit(2)
                } else if let year = model.item.yearText {
                    Text(year).font(.harborBody).foregroundStyle(theme.inkMuted)
                }
            }
            if let resume = model.resumeSeconds {
                VStack(alignment: .leading, spacing: 12) {
                    Chip(title: "Resume from \(PlayPickerFormat.clock(resume))", symbol: "play.fill", selected: !model.startOver) { model.startOver = false }
                    Chip(title: "Start over", symbol: "arrow.counterclockwise", selected: model.startOver) { model.startOver = true }
                }
                .focusSection()
            }
            Text(model.summaryLine).font(.harborCaption).foregroundStyle(theme.inkMuted).lineLimit(2)
            VStack(alignment: .leading, spacing: 8) {
                let statuses = StreamPickerModel.shownAddons(model.collection)
                ForEach(statuses.prefix(7)) { PlayAddonStatusChip(status: $0) }
                if statuses.count > 7 {
                    Text("+\(statuses.count - 7) more add-ons").font(.harborTiny).foregroundStyle(theme.inkSubtle).padding(.leading, 6)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

/// Studio's left column: a still, what is about to play, where it resumes, and how each addon is doing.
private struct PlayPickerSide: View {
    let model: StreamPickerModel
    @Environment(\.theme) private var theme

    var body: some View {
        let still = model.episode?.thumbnail ?? model.item.backdrop
        VStack(alignment: .leading, spacing: 24) {
            StudioArt(title: model.item.title, image: still ?? model.item.poster,
                      size: still == nil ? CGSize(width: 176, height: 264) : CGSize(width: 420, height: 236))
                .clipShape(RoundedRectangle(cornerRadius: Studio.cardRadius, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 8) {
                if let episode = model.episode {
                    Text("\(model.item.title) · \(episode.code)").font(.studio(Studio.metaSize, .medium)).foregroundStyle(theme.inkMuted).lineLimit(1)
                }
                Text(model.episode?.veiled(for: model.item).title.nilIfEmpty ?? model.item.title).font(.studioTitle(36)).foregroundStyle(theme.ink).lineLimit(2).minimumScaleFactor(0.75)
                if model.episode == nil, let year = model.item.yearText {
                    Text(year).font(.studio(Studio.labelSize)).foregroundStyle(theme.inkMuted)
                }
            }
            if let resume = model.resumeSeconds { PlayResumeChoice(model: model, seconds: resume) }
            VStack(alignment: .leading, spacing: 8) {
                Text(model.summaryLine).font(.studio(Studio.metaSize, .medium)).foregroundStyle(theme.inkMuted).lineLimit(2).padding(.bottom, 6)
                let statuses = StreamPickerModel.shownAddons(model.collection)
                ForEach(statuses.prefix(7)) { PlayAddonStatusChip(status: $0) }
                if statuses.count > 7 {
                    Text("+\(statuses.count - 7) more add-ons").font(.studio(Studio.microSize)).foregroundStyle(theme.inkMuted)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

/// Studio's rows while the first addon has yet to answer.
private struct PlayPickerSkeleton: View {
    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { _ in
                HStack(spacing: 24) {
                    StudioSkeleton(radius: 8).frame(width: 84, height: 28).frame(width: 116, alignment: .leading)
                    VStack(alignment: .leading, spacing: 12) {
                        StudioSkeleton(radius: 6).frame(width: 440, height: 22)
                        StudioSkeleton(radius: 6).frame(width: 300, height: 18)
                    }
                    Spacer(minLength: 0)
                    StudioSkeleton(radius: 6).frame(width: 90, height: 20)
                }
                .padding(.horizontal, 24).padding(.vertical, 24)
            }
        }
        .padding(.top, 20)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Looking for sources")
    }
}
