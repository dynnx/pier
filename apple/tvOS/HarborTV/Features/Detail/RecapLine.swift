import SwiftUI

extension LibraryStore {
    /// When something of this show was last watched or ticked, on any of this person's devices.
    func lastSeen(_ item: MediaItem, watched: [String]) -> Date? {
        let id = recordID(for: item)
        return ([shown.items[id]?.state.lastWatchedDate] + watched.map { shown.resume[$0].map { Date(timeIntervalSince1970: $0.at) } } + watched.map(ticks.tickedAt))
            .compactMap { $0 }.max()
    }
}

/// On a show's page, above the seasons: one quiet line, only after a long time away.
struct RecapLine: View {
    let model: TitleDetailModel
    let present: (DetailSheet) -> Void
    @State private var offer: RecapOffer?

    private struct Key: Equatable { var id: String, going: String?, count: Int, revision: Int, isOn: Bool }

    var body: some View {
        let library = LibraryStore.shared, settings = AppSettings.shared
        VStack(spacing: 0) {
            if let offer {
                Button { present(.recap(offer)) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 18) {
                        Text("Catch me up")
                        Text(offer.note).opacity(0.62)
                    }
                    .lineLimit(1)
                }
                .buttonStyle(HarborButtonStyle(.secondary))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Metrics.gutter)
                .focusSection()
            }
        }
        .task(id: Key(id: model.item.id, going: model.playTarget.episode?.id, count: model.allEpisodes.count, revision: library.revision, isOn: settings[.recapOffers])) {
            // Ticking a season comes as a burst.
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let found = settings[.recapOffers] ? await find() : nil
            if !Task.isCancelled, found != offer { offer = found }
        }
    }

    private func find() async -> RecapOffer? {
        let library = LibraryStore.shared, item = model.item, episodes = model.allEpisodes
        let rows = episodes.map { Recap.Episode(season: $0.season, episode: $0.number, name: $0.title, overview: $0.overview, still: $0.thumbnail?.absoluteString,
                                                isWatched: library.isWatched(item: item, episode: $0)) }
        let record = library.recordID(for: item)
        let seen = zip(episodes, rows).filter(\.1.isWatched).map { StremioLibraryIDs.videoID(recordID: record, episode: $0.0) }
        guard !seen.isEmpty else { return nil }
        let going = model.playTarget.episode
        return await RecapOffer.make(rows, last: library.lastSeen(item, watched: seen), away: Recap.pageBreak, going: episodes.firstIndex { $0.id == going?.id },
                                     showTexts: [item.overview, model.detail?.item.overview], showArt: [item.backdrop?.absoluteString, item.poster?.absoluteString])
    }
}

/// What this person has seen, in the words of the episodes themselves. Each part takes focus, so the remote scrolls through them.
struct RecapSheet: View {
    let title: String
    let recap: Recap
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        DetailSheetPanel(width: 1360) {
            VStack(alignment: .leading, spacing: 24) {
                DetailSheetHeader(title: title, about: "What you have seen, up to \(recap.upTo.label)")
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(recap.parts) { part in
                            Button {} label: { row(part) }.buttonStyle(DetailParagraphStyle())
                        }
                    }
                    .padding(.vertical, 8)
                }
                .frame(maxHeight: 660)
                Button("Close") { dismiss() }.buttonStyle(HarborButtonStyle(.secondary))
            }
        }
    }

    private func row(_ part: Recap.Part) -> some View {
        HStack(alignment: .top, spacing: 28) {
            if let still = part.still.flatMap(URL.init(string:)) {
                RemoteImage(url: still, maxPixel: 640) { ArtPlaceholder(symbol: "play.rectangle") }
                    .frame(width: 272, height: 153)
                    .clipShape(RoundedRectangle(cornerRadius: Studio.cardRadius, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 8) {
                Text([part.place.label, part.title].compactMap { $0 }.joined(separator: " · ")).font(.harborLabel).foregroundStyle(theme.inkMuted).lineLimit(1)
                Text(part.text).font(.harborBody).lineSpacing(5).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
