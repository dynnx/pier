import SwiftUI
import Observation

/// The titles for a game, from lists the app already uses.
enum SwipeSource: Hashable {
    case popular, watchlist, genre(String)

    static let all: [SwipeSource] = [.popular, .watchlist] + genres.map { .genre($0.name) }
    var title: String {
        switch self {
        case .popular: "Popular"
        case .watchlist: "Watchlist"
        case .genre(let name): name
        }
    }

    /// TMDB's numbers. Some genres, such as horror, have no counterpart for shows.
    private static let genres: [(name: String, movie: Int, show: Int?)] = [
        ("Action", 28, 10759), ("Adventure", 12, 10759), ("Animation", 16, 16), ("Comedy", 35, 35), ("Crime", 80, 80),
        ("Documentary", 99, 99), ("Drama", 18, 18), ("Family", 10751, 10751), ("Fantasy", 14, 10765), ("Horror", 27, nil),
        ("Mystery", 9648, 9648), ("Romance", 10749, nil), ("Sci-Fi", 878, 10765), ("Thriller", 53, nil),
    ]

    @MainActor func load() async -> [MetaItem] {
        let hidesAnime = ParentalStore.shared.hidesAnime
        func usable(_ list: [MetaItem]) -> [MetaItem] { list.filter { !hidesAnime || !CalendarMedia.isAnime($0) }.shuffled() }
        if self == .watchlist { return Self.deck(usable(LibraryStore.shared.watchlist.map(\.meta))) }

        func list(_ kind: String, _ type: String) async -> [MetaItem] {
            var name: String?, query = ["sort_by": "popularity.desc", "include_adult": "false", "vote_count.gte": "100"]
            if case .genre(let genre) = self {
                guard let known = Self.genres.first(where: { $0.name == genre }), let id = kind == "movie" ? known.movie : known.show else { return [] }
                name = genre
                query["with_genres"] = String(id)
            }
            if hidesAnime {
                if query["with_genres"] == "16" { query["with_original_language"] = "en" } else { query["without_genres"] = "16" }
            }
            if AppSettings.shared.hasTMDB {
                let source = TMDBSource(path: "/discover/\(kind)", query: query, type: kind)
                let found = await HomeTMDB.merged([source.paged(1), source.paged(2)])
                if !found.isEmpty { return found }
            }
            return (try? await AddonStore.shared.cinemetaCatalog(type: type, genre: name)) ?? []
        }
        async let movies = list("movie", "movie")
        async let shows = list("tv", "series")
        return await Self.deck(SwipeGame.mixed(usable(movies), usable(shows)))
    }

    @MainActor private static func deck(_ metas: [MetaItem]) -> [MetaItem] {
        let ids = SwipeGame.deck(metas.map { .init(id: $0.id, type: $0.type, name: $0.name, year: $0.year, hasPoster: $0.posterURL != nil) })
        let byId = Dictionary(metas.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return ids.compactMap { byId[$0] }
    }
}

@MainActor
@Observable
final class SwipeModel {
    private(set) var game: SwipeGame?
    private(set) var isLoading = false
    private(set) var isEmpty = false
    /// Whose hands the phone is in. The other person's turn starts when they say they have it.
    var holder = SwipeGame.Person.first
    var source = SwipeSource.popular { didSet { isEmpty = false } }
    @ObservationIgnored private var titles: [String: MetaItem] = [:]

    func start() async {
        guard !isLoading else { return }
        isLoading = true
        let deck = await source.load()
        isLoading = false
        guard !Task.isCancelled else { return }
        begin(deck)
    }

    func begin(_ deck: [MetaItem]) {
        isEmpty = deck.isEmpty
        titles = Dictionary(deck.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        holder = .first
        game = deck.isEmpty ? nil : SwipeGame(ids: deck.map(\.id))
    }

    func title(_ id: String?) -> MetaItem? { id.flatMap { titles[$0] } }
    var card: MetaItem? { game.flatMap { title($0.next($0.turn)) } }
    /// The one under it, unless the phone changes hands first.
    var after: MetaItem? {
        guard let game, let id = game.next(game.turn), let i = game.ids.firstIndex(of: id), (i + 1) % SwipeGame.round != 0, i + 1 < game.ids.count else { return nil }
        return title(game.ids[i + 1])
    }

    func answer(_ like: Bool) {
        guard let turn = game?.turn, let id = game?.next(turn) else { return }
        game?.vote(turn, id, like: like)
    }
    func undo() { if let turn = game?.turn { game?.undo(turn) } }
    func reset() { game = nil }
}

/// Two people answer the same titles on one phone, in turns. The first one both like wins.
struct SwipeToChooseView: View {
    @State private var model = SwipeModel()
    @State private var drag: CGSize = .zero
    @State private var isLeaving = false
    @ReducedMotion private var reduceMotion
    private let threshold: CGFloat = 110

    var body: some View {
        Group {
            if let game = model.game {
                if let match = model.title(game.match) { matched(match) }
                else if game.isOver { message("No match this time") { main("Choose again") { model.reset() } } }
                else if game.turn != model.holder {
                    message(game.turn == .first ? "First person\u{2019}s turn" : "Second person\u{2019}s turn") { main("Ready") { model.holder = game.turn } }
                } else if let card = model.card { round(game, card) }
            } else { setup }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .harborBackground()
        .navigationTitle("Swipe to choose")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let game = model.game, game.match == nil, !game.isOver, game.turn == model.holder {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Undo") { Haptics.tap(); model.undo() }.disabled(!game.canUndo(game.turn) || isLeaving)
                }
            }
        }
        #if DEBUG
        .task { if SwipeDebug.isOn { await playByItself() } }
        #endif
    }

    #if DEBUG
    private func playByItself() async {
        func wait(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
        model.begin(SwipeDebug.deck)
        await wait(4)
        for (person, answers) in [SwipeDebug.first, SwipeDebug.second].enumerated() {
            if person == 1 { await wait(1.2); model.holder = .second; await wait(1) }
            for like in answers where !Task.isCancelled {
                withAnimation(.easeOut(duration: 0.3)) { drag = CGSize(width: like ? 105 : -105, height: 4) }
                await wait(0.4)
                answer(like)
                await wait(0.75)
            }
        }
    }
    #endif

    // MARK: Steps

    private var setup: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("Two people, the same titles. The first one you both like wins.")
                    .font(Studio.wins(.discover) ? .studio(Studio.bodySize) : .body).foregroundStyle(Color.inkMuted)
                FlowLayout(spacing: 8) {
                    ForEach(SwipeSource.all, id: \.self) { source in
                        Chip(title: source.title, isSelected: model.source == source) { model.source = source }
                    }
                }
                main(model.isLoading ? "Finding titles" : "Start") { Task { await model.start() } }.disabled(model.isLoading)
                if model.isEmpty {
                    Text("No titles found. Try another one.").font(Studio.wins(.discover) ? .studio(Studio.labelSize) : .footnote).foregroundStyle(Color.inkMuted)
                }
            }
            .frame(maxWidth: 520, alignment: .leading)
            .padding(Spacing.page)
            .frame(maxWidth: .infinity)
        }
    }

    private func round(_ game: SwipeGame, _ card: MetaItem) -> some View {
        VStack(spacing: 14) {
            Text("\(game.turn == .first ? "First person" : "Second person"), \(game.answered(game.turn) + 1) of \(game.ids.count)")
                .font(Studio.wins(.discover) ? .studio(Studio.labelSize) : .footnote).monospacedDigit().foregroundStyle(Color.inkMuted)
            ZStack {
                if let after = model.after { poster(after).scaleEffect(0.955).opacity(0.5).accessibilityHidden(true) }
                poster(card)
                    .overlay { stamp }
                    .offset(drag)
                    .rotationEffect(.degrees(reduceMotion ? 0 : Double(drag.width) / 22), anchor: .bottom)
                    .id(card.id)
                    .gesture(swipe)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel([card.name, card.year, MediaTypes.singular(card.type), card.description?.nilIfEmpty].compactMap { $0 }.joined(separator: ", "))
                    .accessibilityAction(named: "Yes") { answer(true) }
                    .accessibilityAction(named: "No") { answer(false) }
            }
            .frame(maxWidth: 440, maxHeight: .infinity)
            .padding(.horizontal, 24)
            VStack(spacing: 3) {
                Text(card.name).font(Studio.wins(.discover) ? .studio(22, .semibold) : .title3.weight(.semibold)).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(0.7)
                Text([MediaTypes.singular(card.type), card.year].compactMap { $0 }.joined(separator: "  "))
                    .font(Studio.wins(.discover) ? .studio(Studio.labelSize) : .footnote).foregroundStyle(Color.inkMuted)
            }
            .padding(.horizontal, 24).accessibilityHidden(true)
            HStack(spacing: 12) {
                choice("No", kind: .secondary) { answer(false) }
                choice("Yes", kind: .primary) { answer(true) }
            }
            .frame(maxWidth: 440).padding(.horizontal, 24)
        }
        .padding(.top, 8).padding(.bottom, 16)
        .disabled(isLeaving)
    }

    private func matched(_ meta: MetaItem) -> some View {
        VStack(spacing: 16) {
            Text("You both said yes").font(Studio.wins(.discover) ? .studio(Studio.bodySize) : .body).foregroundStyle(Color.inkMuted)
            NavigationLink(value: meta) { poster(meta) }.buttonStyle(.pressScale).accessibilityLabel("\(meta.name), details")
                .frame(maxWidth: 380, maxHeight: .infinity).padding(.horizontal, 40)
            Text([meta.name, meta.year].compactMap { $0 }.joined(separator: ", "))
                .font(Studio.wins(.discover) ? .studio(24, .semibold) : .title2.weight(.semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.center).lineLimit(2)
            NavigationLink(value: ResumeRoute(meta: meta, videoId: nil)) { Text("Play").frame(maxWidth: .infinity) }.modifier(MainButton())
            Button("Choose again") { model.reset() }.font(Studio.wins(.discover) ? .studio(Studio.bodySize, .medium) : .body).foregroundStyle(Color.inkMuted).frame(minHeight: 44)
        }
        .frame(maxWidth: 440).padding(.horizontal, 24).padding(.vertical, 12)
        .onAppear { Haptics.success() }
    }

    private func message(_ title: String, @ViewBuilder button: () -> some View) -> some View {
        VStack(spacing: 24) {
            Text(title).font(Studio.wins(.discover) ? .studio(28, .semibold) : .title.weight(.semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.center)
            button()
        }
        .frame(maxWidth: 320).padding(24)
    }

    // MARK: Parts

    private func main(_ title: String, action: @escaping () -> Void) -> some View {
        Button { Haptics.tap(); action() } label: { Text(title).frame(maxWidth: .infinity) }.modifier(MainButton())
    }

    @ViewBuilder private func choice(_ title: String, kind: StudioPillStyle.Kind, action: @escaping () -> Void) -> some View {
        let button = Button(action: action) { Text(title).frame(maxWidth: .infinity) }
        if Studio.wins(.discover) { button.buttonStyle(.studio(kind, size: .large, fill: true)) }
        else if kind == .primary { button.buttonStyle(AccentButtonStyle()) }
        else { button.buttonStyle(GlassPillStyle()) }
    }

    private func poster(_ meta: MetaItem) -> some View {
        Color.surface
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .overlay { RemoteImage(url: meta.posterURL, maxPoints: 500) { Color.elevated } }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    @ViewBuilder private var stamp: some View {
        if drag.width != 0 {
            Text(drag.width > 0 ? "Yes" : "No").font(Studio.wins(.discover) ? .studio(34, .semibold) : .largeTitle.weight(.semibold)).foregroundStyle(.white)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .opacity(min(1, abs(drag.width) / threshold))
        }
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { if !isLeaving { drag = CGSize(width: $0.translation.width, height: $0.translation.height * 0.25) } }
            .onEnded { value in
                guard !isLeaving else { return }
                let x = value.translation.width, flung = value.predictedEndTranslation.width
                if abs(x) > threshold || (abs(flung) > threshold * 2.4 && x * flung > 0) { answer(x > 0) }
                else { withAnimation(.spring(response: 0.35, dampingFraction: 0.75)) { drag = .zero } }
            }
    }

    private func answer(_ like: Bool) {
        guard !isLeaving else { return }
        Haptics.tap()
        guard !reduceMotion else { model.answer(like); drag = .zero; return }
        isLeaving = true
        withAnimation(.harbor(0.28)) { drag = CGSize(width: like ? 620 : -620, height: drag.height + 30) }
        Task {
            try? await Task.sleep(for: .milliseconds(230))
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) { model.answer(like); drag = .zero }
            isLeaving = false
        }
    }
}

private struct MainButton: ViewModifier {
    func body(content: Content) -> some View {
        if Studio.wins(.discover) { content.buttonStyle(.studio(.primary, size: .large, fill: true)) } else { content.buttonStyle(AccentButtonStyle()) }
    }
}

/// The game, as one of Discover's small tiles.
struct SwipeToChooseTile: View {
    var body: some View {
        NavigationLink { SwipeToChooseView() } label: {
            if Studio.wins(.discover) { DiscoverTile(title: "Swipe to choose") } else { PlaceLabel(title: "Swipe to choose", symbol: "person.2") }
        }
        .buttonStyle(.pressScale)
    }
}
