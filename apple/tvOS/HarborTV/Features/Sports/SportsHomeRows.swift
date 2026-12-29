import SwiftUI

// The personal rows of the Sports home: games you can watch, highlights, channels and news. Teams are on the page itself.

extension SportsClip {
    /// Plays in Harbor's own player, streamed from ESPN.
    @MainActor func play() {
        var request = PlaybackRequest(kind: .trailer, url: file ?? url, title: headline)
        request.subtitle = [leagueDef?.name, "Highlights from ESPN"].compactMap { $0 }.joined(separator: " · ")
        PlayerPresenter.shared.play(request)
        SportsFavoritesStore.shared.noteOpened(leagueKey: leagueDef?.key)
    }
}

/// Highlights that play right here.
struct SportsClipRail: View {
    let title: String
    var subtitle: String? = nil
    let clips: [SportsClip]
    @Environment(\.theme) private var theme

    private static let size = CGSize(width: 440, height: 248)

    var body: some View {
        if !clips.isEmpty {
            CardRow(title: title, subtitle: subtitle, items: clips, id: \.id, spacing: SportsLook.gap(34)) { clip in
                VStack(alignment: .leading, spacing: Studio.on ? 22 : 16) {
                    Button { clip.play() } label: {
                        RemoteImage(url: clip.imageURL, maxPixel: 880, contentMode: .fill) { theme.raised }
                            .frame(width: Self.size.width, height: Self.size.height)
                            .overlay { if !Studio.on { LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .center, endPoint: .bottom) } }
                            .overlay(alignment: .bottomLeading) {
                                if Studio.on {
                                    StudioBadge(text: clip.length, symbol: "play.fill").padding(12)
                                } else {
                                    HStack(spacing: 10) {
                                        Image(systemName: "play.fill").font(.system(size: 22, weight: .bold))
                                        Text(clip.length).font(.harborTiny).monospacedDigit()
                                    }
                                    .foregroundStyle(.white).padding(16)
                                }
                            }
                            .overlay(alignment: .topTrailing) {
                                if let league = clip.leagueDef {
                                    SportsLogo(url: league.logoURL, name: league.name, size: 34).padding(8)
                                        .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 10, style: .continuous)).padding(12)
                                }
                            }
                    }
                    .buttonStyle(CardButtonStyle())
                    .accessibilityLabel("Play \(clip.headline)")
                    Text(clip.headline).font(Studio.on ? .studio(Studio.labelSize, .medium) : .harborCaption).foregroundStyle(Studio.on ? theme.ink : theme.inkMuted).lineLimit(2, reservesSpace: true)
                        .frame(width: Self.size.width, alignment: .leading)
                }
            }
        }
    }
}

/// The size of an esports team's tile.
enum SportsTeamTile { static let size = CGSize(width: 520, height: 300) }

/// Live games the viewer's own channels should be showing. Pressing one starts it.
struct SportsWatchRail: View {
    let items: [SportsWatchable]
    @State private var favorites = SportsFavoritesStore.shared
    @Environment(\.theme) private var theme
    @Environment(\.navigate) private var navigate

    var body: some View {
        CardRow(title: "Watch now", subtitle: "On your Live TV channels", items: items, id: \.id, spacing: SportsLook.gap(30)) { item in
            VStack(alignment: .leading, spacing: Studio.on ? 22 : 14) {
                SportsGameCard(game: item.game, followed: favorites.involvesFollowedTeam(item.game)) {
                    favorites.noteOpened(leagueKey: item.game.leagueDef?.key)
                    SportsWatchHooks.playChannel(item.match.channel, item.game)
                }
                .contextMenu { Button("Match centre") { navigate(SportsRoutes.match(item.game)) } }
                Label(item.isCertain ? "Watch on \(item.match.label)" : "Probably on \(item.match.label)", systemImage: "play.fill")
                    .font(.harborTiny).foregroundStyle(item.isCertain ? theme.ink : theme.inkMuted).lineLimit(1).frame(width: SportsGameCard.size.width, alignment: .leading)
            }
        }
    }
}

/// The viewer's own sports channels, with what is on.
struct SportsChannelRail: View {
    let channels: [SportsChannelCandidate]

    var body: some View {
        let list = channels.compactMap { IPTVStore.shared.channel(id: $0.id) }
        if !list.isEmpty {
            CardRow(title: "Sports channels", subtitle: "From your Live TV", items: list, id: \.id) { LiveChannelCard(channel: $0, scope: .list(id: "sports-home", channels: list)) }
        }
    }
}
