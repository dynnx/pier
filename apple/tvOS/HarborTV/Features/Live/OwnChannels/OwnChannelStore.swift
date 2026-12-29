import Foundation

extension SettingKey where Value == OwnChannelBook {
    static let ownChannels = SettingKey("live.ownChannels", default: OwnChannelBook())
}

/// The TV channels a person made from their own titles. They are made on an iPhone or a computer; here they are watched and deleted.
@MainActor
enum OwnChannelShelf {
    static var now: Int { Int(Date().timeIntervalSince1970 * 1000) }
    static var book: OwnChannelBook {
        get { AppSettings.shared[.ownChannels] }
        set { if newValue != AppSettings.shared[.ownChannels] { AppSettings.shared[.ownChannels] = newValue } }
    }
    /// A child doesn't see a channel that holds a title above their age, nor one with a title nobody knows the age of yet.
    static var channels: [OwnChannel] {
        let all = book.channels
        guard ParentalGate.isActive else { return all }
        return all.filter { titles($0).allSatisfy(ParentalGate.suits) }
    }
    static func checkForChild() async {
        guard ParentalGate.isActive else { return }
        for channel in book.channels where !Task.isCancelled { _ = await ParentalGate.lookedUp(titles(channel)) }
    }
    static func delete(_ id: String) { book.delete(id, now: now) }

    private static func titles(_ channel: OwnChannel) -> [MediaItem] {
        Dictionary(channel.lineups.flatMap(\.items).map { ($0.i, $0.media) }) { a, _ in a }.map(\.value)
    }
}

extension OwnChannel.Item {
    var media: MediaItem {
        MediaItem(id: i, type: !isSeries ? .movie : StremioLibraryIDs.isAnime(i) ? .anime : .series, title: n, poster: poster.flatMap(URL.init(string:)))
    }
}

/// Plays what a channel has on, through Pier's usual choice of a source, and goes on to the next title.
@MainActor
enum OwnChannelPlayback {
    enum Answer {
        case plays(PlaybackRequest)
        /// Why nothing plays, for whoever is watching.
        case nothing(String)
    }

    /// Titles that nothing plays are passed over, but not without a connection. When debrid stopped, the player asks what to do.
    static func start(_ first: OwnTune) async -> Answer {
        var tune = first, passed: String?
        while !Task.isCancelled {
            guard let channel = OwnChannelShelf.book.channel(tune.channel), let slot = channel.slot(at: tune.slot) else { return .nothing("This channel has nothing on.") }
            if let request = await request(tune, slot) {
                if let passed { say("No source plays \(passed). The next one starts.", on: channel.name) }
                return .plays(request)
            }
            guard await isOnline() else { return .nothing(PlainError.network(.notConnectedToInternet)) }
            guard !tune.givesUp(on: channel), let next = tune.next(on: channel, now: OwnChannelShelf.now, failed: true) else {
                return .nothing("Nothing on \(channel.name) plays right now.")
            }
            passed = slot.title
            tune = next
        }
        return .nothing("")
    }

    static func next(after tune: OwnTune, failed: Bool = false) async -> Answer {
        let channel = OwnChannelShelf.book.channel(tune.channel)
        if failed, let channel, tune.givesUp(on: channel) { return .nothing("Nothing on \(channel.name) plays right now.") }
        guard let next = tune.next(on: channel, now: OwnChannelShelf.now, failed: failed) else { return .nothing("This channel has nothing on.") }
        return await start(next)
    }

    static func say(_ words: String, on name: String) {
        guard !words.isEmpty else { return }
        InAppBanners.shared.show(InAppBanner(id: "own-channel", symbol: "tv", title: name, message: words))
    }

    /// Asked only after nothing was found: a TV without internet would otherwise pass over everything there is.
    static func isOnline() async -> Bool {
        var request = URLRequest(url: URL(string: "https://v3-cinemeta.strem.io/manifest.json")!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.httpMethod = "HEAD"
        do { _ = try await URLSession.shared.data(for: request); return true } catch {
            return ![.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .cannotFindHost, .dnsLookupFailed].contains((error as? URLError)?.code)
        }
    }

    private static func request(_ tune: OwnTune, _ slot: OwnChannel.Slot) async -> PlaybackRequest? {
        let item = slot.item.media
        if ParentalGate.isActive, await ParentalGate.lookedUp([item]).isEmpty { return nil }
        var episode: Episode?
        if let season = slot.season {
            episode = Self.episode(await PlayEngine.episodes(for: item), season: season, number: slot.episode ?? 1)
            guard episode != nil else { return nil }
        }
        guard var request = await PlayEngine.autoRequest(item: item, episode: episode, episodes: [], preferServer: true) else { return nil }
        request.own = tune
        request.startAt = Double(tune.start(OwnChannelShelf.now)) / 1000
        request.subtitle = [tune.name, request.subtitle].compactMap { $0 }.joined(separator: " · ")
        request.episodes = []
        return request
    }

    static func episode(_ all: [Episode], season: Int, number: Int) -> Episode? {
        let season = all.filter { $0.season == season }.sorted { $0.number < $1.number }
        // A season that doesn't count from 1.
        return season.first { $0.number == number } ?? (season.indices.contains(number - 1) ? season[number - 1] : nil)
    }
}
