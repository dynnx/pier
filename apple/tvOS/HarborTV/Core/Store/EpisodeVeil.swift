import Foundation

extension SettingKey where Value == Bool {
    /// "Episode 4" in place of an episode's name until it is started.
    static let hideSpoilerNames = SettingKey("appearance.hideSpoilerNames", default: false)
    /// No story of an episode until it is started.
    static let hideSpoilerStories = SettingKey("appearance.hideSpoilerStories", default: false)
}

extension Episode {
    static let hiddenStory = "The story shows up once you start this episode."

    /// The episode as lists show it. Started means what it means for the blurred pictures: watched, or 2 % seen.
    func veiled(started: Bool, names: Bool, stories: Bool) -> Episode {
        guard !started, names || stories else { return self }
        var copy = self
        if names { copy.title = season == 0 ? "Special \(number)" : "Episode \(number)" }
        if stories, overview?.nilIfEmpty != nil { copy.overview = Self.hiddenStory }
        return copy
    }

    /// The same with this profile's switches and what it has seen of `show`.
    @MainActor func veiled(for show: MediaItem) -> Episode {
        let names = AppSettings.shared[.hideSpoilerNames], stories = AppSettings.shared[.hideSpoilerStories]
        guard names || stories else { return self }
        let library = LibraryStore.shared
        let saved = library.progress(for: show, episodeID: id)
        let seen = saved.map { $0.duration > 0 ? $0.position / $0.duration : 0 } ?? 0
        return veiled(started: seen >= 0.02 || library.isWatched(item: show, episode: self), names: names, stories: stories)
    }
}

extension CalendarEntry {
    /// `episodeLabel` without the episode's name while that is hidden: "S02E05".
    @MainActor var shownLabel: String? {
        guard let label = episodeLabel, let season, let episode, let cut = label.range(of: " · ") else { return episodeLabel }
        let real = Episode(id: "\(item.id):\(season):\(episode)", title: "", season: season, number: episode)
        return AppSettings.shared[.hideSpoilerNames] && !real.veiled(for: item).title.isEmpty ? String(label[..<cut.lowerBound]) : label
    }
}
