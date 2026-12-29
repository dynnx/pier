import SwiftUI

enum OwnChannelProblem: LocalizedError, Equatable {
    case gone, nothing(String)
    var errorDescription: String? {
        switch self {
        case .gone: "This channel has nothing on."
        case .nothing(let name): "Nothing on \(name) plays right now."
        }
    }
}

/// Plays what an own channel has on, through Pier's usual choice of a source, and goes on to the next title.
@MainActor
enum OwnChannelPlayer {
    typealias Told = @MainActor (MetaItem, Video?, String) -> Void

    /// Titles that nothing plays are passed over. Not without a connection, and not when debrid or a torrent asks the person something.
    static func request(_ first: OwnTune, told: Told? = nil) async throws -> PlaybackRequest {
        let store = OwnChannelStore.shared
        var tune = first, passed: String?
        while true {
            guard let channel = store.book.channel(tune.channel), let slot = channel.slot(at: tune.slot) else { throw OwnChannelProblem.gone }
            do { return try await request(tune, slot, note: passed.map { "No source plays \($0). The next one starts." }, told: told) } catch {
                try Task.checkCancellation()
                switch error {
                case is DebridStop, TorrentEngine.Problem.needsConsent, TorrentEngine.Problem.needsGrownUp: throw error
                default: break
                }
                guard !OfflineMode.shared.isOn else { throw error }
                guard !tune.givesUp(on: channel), let next = tune.next(on: channel, now: OwnChannelStore.now, failed: true) else { throw OwnChannelProblem.nothing(channel.name) }
                passed = slot.title
                tune = next
            }
        }
    }
    /// What follows on the channel; `failed` when nothing played this one.
    static func next(after tune: OwnTune, failed: Bool = false) async throws -> PlaybackRequest {
        let channel = OwnChannelStore.shared.book.channel(tune.channel)
        if failed, let channel, tune.givesUp(on: channel) { throw OwnChannelProblem.nothing(channel.name) }
        guard let next = tune.next(on: channel, now: OwnChannelStore.now, failed: failed) else { throw OwnChannelProblem.gone }
        return try await request(next)
    }

    private static func request(_ tune: OwnTune, _ slot: OwnChannel.Slot, note: String?, told: Told?) async throws -> PlaybackRequest {
        let plain = slot.item.meta
        told?(plain, nil, note ?? "Tuning in to \(tune.name)")
        let meta = await AddonStore.shared.meta(type: plain.type, id: plain.id) ?? plain
        if KidsGate.isActive, try await KidsGate.sifted([meta], age: KidsGate.age, key: TMDB.key).isEmpty { throw StreamResolveError.unplayable }
        let video = slot.season.map { self.video(meta, season: $0, episode: slot.episode ?? 1) }
        told?(meta, video, note ?? "Tuning in to \(tune.name)")
        let model = StreamPickerModel(meta: meta, video: video)
        let search = Task { await model.load() }
        defer { if Task.isCancelled { search.cancel() } }
        guard let pick = await model.autoPick() else { throw StreamResolveError.unplayable }
        await model.waitForSubtitles()
        var request = try await PlaybackBuilder.request(meta: meta, video: video, pick: pick, ranked: model.ranked, subtitles: model.subtitles,
                                                        automatic: true, startOver: true, from: model)
        try Task.checkCancellation()
        let start = Double(tune.start(OwnChannelStore.now)) / 1000
        request.own = tune
        request.resumeAt = start > 1 ? start : nil
        request.subtitle = [tune.name, request.subtitle].compactMap { $0 }.joined(separator: " · ")
        // The channel says what follows, not the show.
        request.episodes = []
        request.nextEpisodeId = nil
        request.nextEpisode = { try await next(after: tune) }
        return request
    }

    static func video(_ meta: MetaItem, season: Int, episode: Int) -> Video {
        let all = (meta.videos ?? []).filter { $0.season == season }.sorted { ($0.episode ?? 0) < ($1.episode ?? 0) }
        return all.first { $0.episode == episode }
            // A season that doesn't count from 1.
            ?? (all.indices.contains(episode - 1) ? all[episode - 1] : Video(id: "\(meta.id):\(season):\(episode)", season: season, episode: episode))
    }
}

/// Tuning in from a page: what the title is while its source is being found. It ends with the page.
@MainActor
@Observable
final class OwnTuner {
    private(set) var showing: (meta: MetaItem, video: Video?, status: String)?
    var problem: String?
    @ObservationIgnored private var task: Task<Void, Never>?

    func tune(_ channel: OwnChannel, fromStart: Bool = false) {
        guard let tune = OwnTune(channel, now: OwnChannelStore.now, fromStart: fromStart), let slot = channel.slot(at: tune.slot) else { return }
        Haptics.tap()
        task?.cancel()
        showing = (slot.item.meta, nil, "Tuning in to \(channel.name)")
        task = Task { [weak self] in
            do {
                let request = try await OwnChannelPlayer.request(tune) { self?.showing = ($0, $1, $2) }
                guard let self, !Task.isCancelled else { return }
                self.showing = nil
                PlayerPresenter.shared.play(request)
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.showing = nil
                self.problem = NothingStarts.words(for: error)
            }
        }
    }
    func cancel() {
        task?.cancel()
        showing = nil
    }
}

extension View {
    /// Shows what `tuner` is doing over the page.
    func ownTuning(_ tuner: OwnTuner) -> some View {
        overlay {
            if let now = tuner.showing {
                FindingSourceView(meta: now.meta, video: now.video, status: now.status, choose: nil, cancel: { tuner.cancel() }).transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: tuner.showing == nil)
        .alert("This channel can't be played", isPresented: Binding(get: { tuner.problem != nil }, set: { if !$0 { tuner.problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(tuner.problem ?? "") }
        .onDisappear { tuner.cancel() }
    }
}
