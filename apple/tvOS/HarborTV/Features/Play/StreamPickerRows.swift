import SwiftUI

enum PlayPickerFocus: Hashable {
    case row(String)
    case autoPrimary
    case autoSecondary
    case emptyAction
    case refresh
}

enum PlayPickerFormat {
    /// "43:10", "1:02:33"
    static func clock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded()))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    /// The facts of a stream as short badges, leaving out what its title line already says.
    static func badges(for stream: RankedStream, configured: [DebridService]) -> [String] {
        if stream.offer.youtubeVideo != nil { return [StreamDisplay.youTubeNote] }
        let facts = stream.facts
        var out: [String] = facts.voice.mark == nil ? [facts.resolution.rawValue] : [facts.voice.line, facts.resolution.rawValue]
        if let hdr = facts.hdr { out.append(hdr.displayName) }
        if facts.source != .other { out.append(facts.source.rawValue) }
        if facts.videoCodec != .other { out.append(facts.videoCodec.rawValue) }
        if facts.audio.codec != .other {
            out.append([facts.audio.codec.rawValue, facts.audio.channelLayout].compactMap { $0 }.joined(separator: " "))
        } else if let layout = facts.audio.channelLayout {
            out.append(layout)
        }
        if let edition = facts.edition?.nilIfEmpty { out.append(edition.capitalized) }
        // Of an anime it comes first, behind its drawing.
        if facts.voice.mark == nil, !facts.voice.label.isEmpty { out.append(facts.voice.label) }
        if let size = facts.size { out.append(StreamFormat.bytes(size)) }
        // How it is shared is a grown-up's (BUG 757).
        if stream.isTorrent, !ParentalGate.isActive, let seeders = facts.seeders { out.append(seeders == 1 ? "1 seed" : "\(seeders) seeds") }
        if !ParentalGate.isActive { out.append(stream.origin.label) }
        let title = stream.titleLine.lowercased()
        var seen: Set<String> = []
        return out.filter { !title.contains($0.lowercased()) && seen.insert($0).inserted }
    }

    /// Studio: the same facts as one quiet line, without what has its own place in the row.
    static func words(for stream: RankedStream, configured: [DebridService]) -> String {
        let placed = [stream.facts.resolution.rawValue, stream.facts.hdr?.displayName, stream.facts.size.map { StreamFormat.bytes($0) }]
        return badges(for: stream, configured: configured).filter { !placed.contains($0) }.joined(separator: ", ")
    }

    /// Who found it and the file. Nothing for a child: file names carry sites and groups (BUG 801).
    static func footnote(for stream: RankedStream) -> String {
        guard !ParentalGate.isActive else { return "" }
        return [stream.addon.name, stream.facts.releaseGroup, stream.filename].compactMap { $0?.nilIfEmpty }.joined(separator: " · ")
    }

    /// "Real-Debrid" when a configured service holds the torrent, "Instant" for other instant streams.
    static func cachedLabel(for stream: RankedStream, configured: [DebridService]) -> String? {
        guard stream.isCached else { return nil }
        guard stream.isTorrent, !ParentalGate.isActive else { return "Instant" }
        let holders = configured.filter { stream.facts.cached[$0] == true || stream.facts.cacheVerified.contains($0) }
        return holders.first.map { "Cached on \($0.name)" } ?? "Cached"
    }
}

/// One language only: their own first, then what else was found. The remote's Back closes it, as every menu.
struct PlayLanguageMenu: View {
    let model: StreamPickerModel
    @Environment(\.theme) private var theme

    var body: some View {
        let found = model.languagesFound, picked = model.choice.language
        Menu {
            Picker("Language", selection: Binding(get: { picked }, set: { model.choice.language = $0 })) {
                Text("Any language").tag(String?.none)
                Section("Languages I understand") { ForEach(found.mine) { row($0) } }
                Section("Also found here") { ForEach(found.others.prefix(20)) { row($0) } }
            }
            .pickerStyle(.inline)
        } label: {
            Label(picked.map { LanguageBook.name($0) } ?? "Any language", systemImage: "globe")
        }
        .buttonStyle(ChipButtonStyle(selected: picked != nil))
        .accessibilityLabel("Language")
        .accessibilityValue(picked.map { LanguageBook.name($0) } ?? "Any language")
    }
    private func row(_ item: SourceChoice.Found) -> some View {
        Text("\(LanguageBook.name(item.code)) · \(item.count == 0 ? "Not found here" : String(item.count))").tag(Optional(item.code))
    }
}

/// A small non-interactive capsule.
struct PlayBadge: View {
    let text: String
    var symbol: String? = nil
    var emphasized = false
    @Environment(\.rowIsFocused) private var focused
    @Environment(\.theme) private var theme

    var body: some View {
        if Studio.on { studio } else { classic }
    }

    private var studio: some View {
        HStack(spacing: 6) {
            if let symbol { Image(systemName: symbol).font(.system(size: 14, weight: .medium)) }
            Text(text).font(.studio(Studio.microSize, .medium)).lineLimit(1)
        }
        .foregroundStyle(focused ? theme.canvas : theme.ink)
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .background((focused ? theme.canvas : theme.ink).opacity(0.12), in: Capsule())
    }

    private var classic: some View {
        HStack(spacing: 6) {
            if let symbol { Image(systemName: symbol).font(.system(size: 15, weight: .bold)) }
            Text(text).font(.harborTiny).lineLimit(1)
        }
        .foregroundStyle(focused ? theme.canvas : (emphasized ? theme.accent : theme.inkMuted))
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
        .background((focused ? theme.canvas.opacity(0.14) : (emphasized ? theme.accentSoft : theme.raised.opacity(0.9))),
                    in: Capsule(style: .continuous))
    }
}

extension View {
    /// Studio: the sources are one flat list with hairlines instead of a card each.
    @ViewBuilder func playListRow(isFirst: Bool) -> some View {
        if Studio.on { modifier(PlayListRow(isFirst: isFirst)) } else { self }
    }
}

private struct PlayListRow: ViewModifier {
    let isFirst: Bool
    @Environment(\.theme) private var theme

    func body(content: Content) -> some View {
        content
            .environment(\.studioGrouped, true)
            .padding(.vertical, 2)
            .background(alignment: .top) {
                if !isFirst { Rectangle().fill(theme.edgeSoft).frame(height: 1).padding(.horizontal, 24) }
            }
    }
}

/// Studio's source: the quality on the left, what the file is in the middle, its size and how fast it starts on the right.
private struct PlayStudioRowLabel: View {
    var quality: String? = nil
    var qualityDetail: String? = nil
    /// In place of the quality.
    var symbol: String? = nil
    let title: String
    var badge: (text: String, symbol: String)? = nil
    var facts = ""
    var voice: SourceVoice.Kind?
    let footnote: String
    var footnoteSymbol: String? = nil
    var footnoteLines = 1
    var hasFailed = false
    var size: String? = nil
    var ready: String? = nil
    var playable = true
    /// Opens another app instead of playing here.
    var leaves = false
    let isResolving: Bool
    @Environment(\.rowIsFocused) private var focused
    @Environment(\.theme) private var theme

    private var secondary: Color { focused ? theme.canvas.opacity(0.72) : theme.inkMuted }

    var body: some View {
        HStack(alignment: .center, spacing: 24) {
            VStack(alignment: .leading, spacing: 2) {
                if let symbol { Image(systemName: symbol).font(.system(size: 28, weight: .regular)).foregroundStyle(secondary) }
                if let quality { Text(quality).font(.studio(Studio.bodySize, .semibold)) }
                if let qualityDetail { Text(qualityDetail).font(.studio(Studio.microSize)).foregroundStyle(secondary) }
            }
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(width: 116, alignment: .leading)
            .opacity(playable || focused ? 1 : 0.55)

            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 12) {
                    Text(title).font(.studio(Studio.labelSize, .semibold)).lineLimit(1)
                    if let badge { PlayBadge(text: badge.text, symbol: badge.symbol).fixedSize() }
                }
                .opacity(playable || focused ? 1 : 0.55)
                if !facts.isEmpty {
                    HStack(spacing: 10) {
                        if let voice { VoiceIcon(kind: voice, size: 26) }
                        Text(facts).lineLimit(1)
                    }
                    .font(.studio(Studio.metaSize)).foregroundStyle(secondary).opacity(playable || focused ? 1 : 0.55)
                }
                if !footnote.isEmpty { note }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .trailing, spacing: 4) {
                if let size { Text(size).font(.studio(Studio.metaSize, .medium)).monospacedDigit() }
                if let ready {
                    HStack(spacing: 6) {
                        Image(systemName: "bolt.fill").font(.system(size: 14))
                        Text(ready).font(.studio(Studio.microSize, .medium))
                    }
                }
            }
            .lineLimit(1)
            .fixedSize()

            Group {
                if isResolving {
                    PlayerRowSpinner()
                } else {
                    Image(systemName: leaves ? "arrow.up.forward" : playable ? "play.fill" : "lock.fill").font(.system(size: 20, weight: .medium))
                        .foregroundStyle(focused ? theme.canvas : theme.inkMuted)
                }
            }
            .frame(width: 36)
        }
    }

    private var note: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let footnoteSymbol { Image(systemName: footnoteSymbol).font(.system(size: 17)) }
            Text(footnote).lineLimit(footnoteLines).truncationMode(.middle)
        }
        .font(.studio(Studio.microSize))
        .foregroundStyle(hasFailed && !focused ? theme.danger : secondary)
    }
}

/// One stream in the picker.
struct PlayStreamRow: View {
    let stream: RankedStream
    let model: StreamPickerModel
    let light: PlayRowLight
    var focus: FocusState<PlayPickerFocus?>.Binding
    let onRemedy: (String) -> Void
    @Environment(\.navigate) private var navigate

    var body: some View {
        let playable = stream.playability.isPlayable
        Button {
            if let video = stream.offer.youtubeVideo {
                model.cancelAuto()
                SportsHandoff.youtube(id: video, start: 0, title: model.item.title) { navigate($0) }
            } else if !playable, let reason = stream.playability.reason, let remedy = StreamPickerModel.remedy(for: reason) {
                onRemedy(remedy.section)
            } else {
                model.select(stream)
            }
        } label: {
            PlayStreamRowLabel(stream: stream,
                               configured: model.feed?.preferences.activeDebrids ?? [],
                               isResolving: model.resolvingID == stream.id,
                               resolvingCaption: model.resolvingCaption,
                               hasFailed: model.failedIDs.contains(stream.id),
                               playedLast: model.wasPlayedLast(stream), nothingPlays: model.onlyUnsupported)
                .modifier(PlayRowLightReport(id: stream.id, light: light))
        }
        .buttonStyle(ListRowButtonStyle(selected: stream.isBestPick))
        .focused(focus, equals: .row(stream.id))
    }
}

/// Which source is lit, as the rows themselves see it. The system can still name a row that the list has taken away (BUG 852).
@MainActor
final class PlayRowLight {
    private(set) var id: String?
    /// The row that is getting the light back.
    var wanted: String?
    /// The lit row lost its light to new rows above it, not to the viewer.
    var onLost: ((String) -> Void)?
    /// How far down the screen each row is: 0 at the top, 1 at the bottom.
    var places: [String: CGFloat] = [:]
    /// How high each line of the list is, by its id in the list, and the room between two.
    var heights: [String: CGFloat] = [:]
    var spacing: CGFloat = 0
    /// How far the list is scrolled, and how much of it is on the screen.
    var offset: CGFloat = 0, screen: CGFloat = 0
    /// The last move of the light came from the remote. A move by the system has no direction.
    var isPress = false
    private(set) var last: String?
    private var leftAt = Date.distantPast
    /// This row went dark while rows came in, and no press followed. On a busy device it takes a while until another one is lit (BUG 937).
    private var pushed: String?
    private var rows: [String] = [], fresh: Set<String> = [], changedAt = Date.distantPast

    func listed(_ now: [String], at time: Date = Date()) {
        if !rows.isEmpty {
            // Many come in steps, and those of the steps just before are as new (BUG 937).
            let before = time.timeIntervalSince(changedAt) < 0.3 ? fresh : []
            (fresh, changedAt) = (Set(now).subtracting(rows).union(before), time)
        }
        rows = now
    }

    func set(_ row: String, _ isLit: Bool, at time: Date = Date()) {
        guard isLit else {
            if id == row {
                (id, leftAt) = (nil, time)
                pushed = held != nil || time.timeIntervalSince(changedAt) < 1 ? row : nil
            }
            return
        }
        let before = last, out = time.timeIntervalSince(leftAt), wasLit = id != nil || out < 0.3 || (pushed != nil && pushed == before && out < 3)
        (id, last, pushed) = (row, row, nil)
        guard wanted == nil, let before, before != row, wasLit, !isStep(before, row, time) else { return }
        onLost?(before)
    }

    /// The light moved somewhere in Pier, by a press on the remote or by the system.
    func moved(byPress: Bool, upOrDown: Bool) {
        isPress = byPress && upOrDown
        if byPress { pushed = nil }
    }

    /// The lit row and its place while new rows come in above it in steps.
    var held: (id: String, y: CGFloat)?

    /// Where the lit row has to stay on the screen when these rows come. Nil: nothing is lit, or the row is gone. With a row above it
    /// there is room for that one, or Up would go to the filters. Not at the bottom edge either: the list can be a little off at first.
    func place(in now: [String]) -> (id: String, y: CGFloat)? {
        guard let id, let y = places[id], let index = now.firstIndex(of: id) else { return nil }
        if let held, held.id == id { return held }
        return (id, index == 0 ? min(1, max(0, y)) : min(0.8, max(0.25, y)))
    }

    /// How far the list has to be scrolled for the lit row to stay where it is when these lines come instead of the old ones. This can be
    /// set together with the new lines. Going to the row itself is one drawing too late: in that one it is off the screen, and gone.
    /// Nil when nothing changes above it.
    func offset(from old: [String], to new: [String], in rows: [String]) -> CGFloat? {
        guard let lit = place(in: rows), let y = places[lit.id] else { return nil }
        let row = "row:" + lit.id
        guard old.contains(row), new.contains(row), Array(old.prefix { $0 != row }) != Array(new.prefix { $0 != row }) else { return nil }
        let room = (lit.y - y) * max(0, screen - height(of: row))
        return max(0, offset + top(of: row, in: new) - top(of: row, in: old) - room)
    }

    private func top(of row: String, in lines: [String]) -> CGFloat {
        lines.prefix { $0 != row }.reduce(0) { $0 + height(of: $1) + spacing }
    }

    /// A line that wasn't drawn yet is as high as the others of its kind.
    private func height(of line: String) -> CGFloat {
        if let known = heights[line] { return known }
        let kind = line.hasPrefix("row:") ? "row:" : "header:"
        let same = heights.filter { $0.key.hasPrefix(kind) }.values
        return same.isEmpty ? 100 : same.reduce(0, +) / CGFloat(same.count)
    }

    func rowLeft(_ row: String, at time: Date = Date()) {
        guard id == row else { return }
        (id, leftAt) = (nil, time)
        if wanted == nil { onLost?(row) }
    }

    /// The remote goes one row at a time. Right after the list changed, any other move is the system's: the lit row was pushed off the
    /// screen, and it took one that is still there. A press onto a row that only just came counts (BUG 866).
    private func isStep(_ from: String, _ to: String, _ time: Date) -> Bool {
        let since = time.timeIntervalSince(changedAt)
        guard since < (isPress ? 1 : 3), let a = rows.firstIndex(of: from), let b = rows.firstIndex(of: to) else { return true }
        return abs(a - b) == 1 && (isPress || !(since < 0.3 && fresh.contains(to)))
    }
}

private struct PlayRowLightReport: ViewModifier {
    let id: String
    let light: PlayRowLight
    @Environment(\.rowIsFocused) private var focused

    func body(content: Content) -> some View {
        content
            .onChange(of: focused, initial: true) { _, isLit in light.set(id, isLit) }
            .onDisappear { light.rowLeft(id) }
    }
}

private struct PlayStreamRowLabel: View {
    let stream: RankedStream
    let configured: [DebridService]
    let isResolving: Bool
    let resolvingCaption: String?
    let hasFailed: Bool
    let playedLast: Bool
    let nothingPlays: Bool
    @Environment(\.rowIsFocused) private var focused
    @Environment(\.theme) private var theme

    private var secondary: Color { focused ? theme.canvas.opacity(0.72) : theme.inkMuted }

    var body: some View {
        if Studio.on { studio } else { classic }
    }

    private var studio: some View {
        let isYouTube = stream.offer.youtubeVideo != nil
        let playable = stream.playability.isPlayable || isYouTube
        let note = self.note(playable: playable)
        return PlayStudioRowLabel(quality: isYouTube ? nil : stream.facts.resolution.rawValue, qualityDetail: stream.facts.hdr?.displayName,
                                  symbol: isYouTube ? "play.rectangle" : nil,
                                  title: stream.titleLine, badge: playedLast ? ("Played last", "clock.arrow.circlepath") : nil,
                                  facts: PlayPickerFormat.words(for: stream, configured: configured), voice: stream.facts.voice.mark,
                                  footnote: note.text, footnoteSymbol: note.symbol, footnoteLines: playable ? 1 : 2,
                                  hasFailed: hasFailed && !isResolving, size: stream.facts.size.map { StreamFormat.bytes($0) },
                                  ready: PlayPickerFormat.cachedLabel(for: stream, configured: configured),
                                  playable: playable, leaves: isYouTube, isResolving: isResolving)
    }

    private func note(playable: Bool) -> (text: String, symbol: String?) {
        if isResolving, let resolvingCaption { return (resolvingCaption, nil) }
        if hasFailed { return ("Unavailable, try another", "exclamationmark.triangle.fill") }
        if !playable, let reason = stream.playability.reason { return (words(reason) ?? "", "exclamationmark.circle") }
        return (PlayPickerFormat.footnote(for: stream), nil)
    }

    private func words(_ reason: String) -> String? { PlayRemedy.note(for: reason, isChild: ParentalGate.isActive, nothingPlays: nothingPlays) }

    private var classic: some View {
        let isYouTube = stream.offer.youtubeVideo != nil
        let playable = stream.playability.isPlayable || isYouTube
        return HStack(alignment: .center, spacing: 24) {
            Text(stream.offer.youtubeVideo == nil ? stream.tier.label : "YouTube")
                .font(.harborCaption).fontWeight(.bold).lineLimit(1).minimumScaleFactor(0.8)
                .frame(width: 132)
                .padding(.vertical, 10)
                .background((focused ? theme.canvas.opacity(0.14) : theme.raised), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 12) {
                    Text(stream.titleLine).font(.harborLabel).fontWeight(.semibold).lineLimit(1)
                    if stream.isBestPick { PlayBadge(text: "Best pick", symbol: "star.fill", emphasized: true) }
                    if playedLast { PlayBadge(text: "Played last", symbol: "clock.arrow.circlepath") }
                }
                HStack(spacing: 8) {
                    if let cached = PlayPickerFormat.cachedLabel(for: stream, configured: configured) {
                        PlayBadge(text: cached, symbol: "bolt.fill", emphasized: true)
                    }
                    ForEach(PlayPickerFormat.badges(for: stream, configured: configured), id: \.self) { PlayBadge(text: $0) }
                }
                footnote(playable: playable)
            }
            .opacity(playable || focused ? 1 : 0.5)

            Spacer(minLength: 12)
            if isResolving {
                ProgressView()
            } else {
                Image(systemName: isYouTube ? "arrow.up.forward" : playable ? "play.fill" : "lock.fill")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(focused ? theme.canvas.opacity(0.7) : theme.inkSubtle)
            }
        }
    }

    @ViewBuilder
    private func footnote(playable: Bool) -> some View {
        if isResolving, let resolvingCaption {
            Text(resolvingCaption).font(.harborCaption).foregroundStyle(secondary).lineLimit(1)
        } else if hasFailed {
            Label("Unavailable, try another", systemImage: "exclamationmark.triangle.fill")
                .font(.harborCaption).foregroundStyle(focused ? theme.canvas : theme.danger).lineLimit(1)
        } else if !playable, let reason = stream.playability.reason {
            if let words = words(reason) {
                Label(words, systemImage: "exclamationmark.circle").font(.harborCaption).foregroundStyle(secondary).lineLimit(2)
            }
        } else {
            Text(PlayPickerFormat.footnote(for: stream))
                .font(.harborCaption).foregroundStyle(secondary).lineLimit(1).truncationMode(.middle)
        }
    }
}

/// A copy of the title on one of the user's media servers.
struct PlayServerRow: View {
    let copy: MediaServerCopy
    let model: StreamPickerModel
    var focus: FocusState<PlayPickerFocus?>.Binding

    var body: some View {
        let id = StreamPickerModel.rowID(copy)
        Button { model.select(copy) } label: {
            PlayServerRowLabel(copy: copy, isResolving: model.resolvingID == id, resolvingCaption: model.resolvingCaption,
                               hasFailed: model.failedIDs.contains(id))
        }
        .buttonStyle(ListRowButtonStyle())
        .focused(focus, equals: .row(id))
    }
}

private struct PlayServerRowLabel: View {
    let copy: MediaServerCopy
    let isResolving: Bool
    let resolvingCaption: String?
    let hasFailed: Bool
    @Environment(\.rowIsFocused) private var focused
    @Environment(\.theme) private var theme

    var body: some View {
        if Studio.on {
            let working = isResolving ? resolvingCaption : nil
            PlayStudioRowLabel(symbol: "server.rack", title: copy.title.nilIfEmpty ?? (ParentalGate.isActive ? "Video" : copy.connection.name),
                               footnote: working ?? (hasFailed ? "Unavailable, try another" : copy.detail),
                               footnoteSymbol: hasFailed && !isResolving ? "exclamationmark.triangle.fill" : nil,
                               hasFailed: hasFailed && !isResolving, ready: copy.willDirectPlay ? "Direct play" : "Transcode", isResolving: isResolving)
        } else {
            classic
        }
    }

    private var classic: some View {
        HStack(spacing: 24) {
            Image(systemName: "server.rack")
                .font(.system(size: 30, weight: .medium))
                .frame(width: 132)
                .padding(.vertical, 8)
                .background((focused ? theme.canvas.opacity(0.14) : theme.raised), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 12) {
                    Text(copy.title.nilIfEmpty ?? (ParentalGate.isActive ? "Video" : copy.connection.name)).font(.harborLabel).fontWeight(.semibold).lineLimit(1)
                    PlayBadge(text: copy.willDirectPlay ? "Direct play" : "Transcode", symbol: "bolt.fill", emphasized: true)
                }
                Group {
                    if isResolving, let resolvingCaption {
                        Text(resolvingCaption)
                    } else if hasFailed {
                        Text("Unavailable, try another")
                    } else {
                        Text(copy.detail)
                    }
                }
                .font(.harborCaption).lineLimit(1)
                .foregroundStyle(focused ? theme.canvas.opacity(0.72) : (hasFailed ? theme.danger : theme.inkMuted))
            }
            Spacer(minLength: 12)
            if isResolving {
                ProgressView()
            } else {
                Image(systemName: "play.fill").font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(focused ? theme.canvas.opacity(0.7) : theme.inkSubtle)
            }
        }
    }
}

/// "Torrentio  ·  24" / spinner / "none" / "failed" for one addon.
struct PlayAddonStatusChip: View {
    let status: StreamAddonStatus
    @Environment(\.theme) private var theme

    var body: some View {
        if Studio.on { studio } else { classic }
    }

    private var studio: some View {
        HStack(spacing: 12) {
            Text(status.name).font(.studio(Studio.metaSize)).foregroundStyle(theme.ink)
            Spacer(minLength: 12)
            if case .failed = status.state { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 16)).foregroundStyle(theme.danger) }
            if status.state == .loading { ProgressView().scaleEffect(0.5).frame(width: 18, height: 18) }
            Text(detail).font(.studio(Studio.microSize)).foregroundStyle(theme.inkMuted).monospacedDigit()
        }
        .lineLimit(1)
        .frame(height: 30)
        .accessibilityElement(children: .combine)
    }

    private var classic: some View {
        HStack(spacing: 10) {
            switch status.state {
            case .loading:
                ProgressView().scaleEffect(0.6).frame(width: 22, height: 22)
            case .ok:
                Image(systemName: "checkmark.circle.fill").foregroundStyle(theme.accent)
            case .empty:
                Image(systemName: "minus.circle").foregroundStyle(theme.inkSubtle)
            case .failed:
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(theme.danger)
            }
            Text(status.name).foregroundStyle(theme.ink).lineLimit(1)
            Spacer(minLength: 8)
            Text(detail).foregroundStyle(theme.inkMuted).lineLimit(1)
        }
        .font(.harborTiny)
        .padding(.horizontal, 16)
        .padding(.vertical, 9)
        .background(theme.surface.opacity(0.7), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var detail: String {
        switch status.state {
        case .loading: return "Loading"
        case .ok(let count): return count == 1 ? "1 stream" : "\(count) streams"
        case .empty: return "Nothing"
        case .failed(let failure): return ParentalGate.isActive ? "Nothing" : failure.message
        }
    }
}

/// The same in Studio: the title over its artwork, what is about to play, and the way to the list.
struct PlayAutoStage: View {
    let model: StreamPickerModel
    var focus: FocusState<PlayPickerFocus?>.Binding
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 34) {
            Spacer(minLength: 0)
            StudioHeroText(item: model.item, eyebrow: model.episode?.code, detail: model.episode?.veiled(for: model.item).title, overviewLines: 0)
            VStack(alignment: .leading, spacing: 10) { status }
                .frame(maxWidth: 980, alignment: .leading)
            HStack(spacing: 20) { buttons }.focusSection()
            if let resume = model.resumeSeconds { PlayResumeChoice(model: model, seconds: resume, sideBySide: true) }
        }
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }

    @ViewBuilder
    private var status: some View {
        switch model.auto {
        case .off:
            EmptyView()
        case .searching:
            HStack(spacing: 18) {
                ProgressView()
                headline("Finding the best source")
            }
            detail(model.summaryLine)
        case .starting(let target, _):
            let remaining = model.countdownRemaining
            headline(remaining > 0 ? "Playing in \(remaining)" : "Starting").monospacedDigit().contentTransition(.numericText())
            detail([target.title, target.detail].filter { !$0.isEmpty }.joined(separator: " · "))
        case .exhausted(let tried):
            let words = model.exhaustedWords(tried)
            headline(words.title)
            detail(words.message)
        }
    }

    private func headline(_ text: String) -> Text { Text(text).font(.studio(30, .semibold)).foregroundStyle(theme.ink) }
    private func detail(_ text: String) -> some View {
        Text(text).font(.studio(Studio.labelSize)).foregroundStyle(theme.inkMuted).lineSpacing(4).lineLimit(3)
    }

    @ViewBuilder
    private var buttons: some View {
        switch model.auto {
        case .off:
            EmptyView()
        case .searching:
            Button("Choose manually") { model.cancelAuto() }.buttonStyle(.studio(size: .large)).focused(focus, equals: .autoSecondary)
        case .starting:
            Button { model.playNow() } label: { Label("Play now", systemImage: "play.fill") }
                .buttonStyle(.studio(.primary, size: .large)).focused(focus, equals: .autoPrimary)
            Button("Choose manually") { model.cancelAuto() }.buttonStyle(.studio(size: .large)).focused(focus, equals: .autoSecondary)
        case .exhausted:
            Button(ParentalGate.isActive ? "Go back" : "Browse sources") { if ParentalGate.isActive { dismiss() } else { model.browseManually() } }.buttonStyle(.studio(.primary, size: .large)).focused(focus, equals: .autoSecondary)
        }
    }
}

/// "Resume from 43:10" or "Start over", for a title that was left half-way.
struct PlayResumeChoice: View {
    let model: StreamPickerModel
    let seconds: Double
    var sideBySide = false

    var body: some View {
        let layout = sideBySide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        layout {
            Chip(title: "Resume from \(PlayPickerFormat.clock(seconds))", symbol: "play.fill", selected: !model.startOver) { model.startOver = false }
            Chip(title: "Start over", symbol: "arrow.counterclockwise", selected: model.startOver) { model.startOver = true }
        }
        .focusSection()
    }
}

/// The card shown while auto-play is deciding or counting down.
struct PlayAutoCard: View {
    let model: StreamPickerModel
    var focus: FocusState<PlayPickerFocus?>.Binding
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 26) {
            switch model.auto {
            case .off:
                EmptyView()
            case .searching:
                ProgressView().scaleEffect(1.5).padding(.bottom, 6)
                Text("Finding the best source").font(.harborRowTitle).foregroundStyle(theme.ink)
                Text(model.summaryLine).font(.harborLabel).foregroundStyle(theme.inkMuted)
                Button("Choose manually") { model.cancelAuto() }
                    .buttonStyle(HarborButtonStyle(.secondary))
                    .focused(focus, equals: .autoSecondary)
            case .starting(let target, _):
                let remaining = model.countdownRemaining
                Text(remaining > 0 ? "Playing in \(remaining)" : "Starting")
                    .font(.harborTitle).foregroundStyle(theme.ink).monospacedDigit()
                    .contentTransition(.numericText())
                VStack(spacing: 8) {
                    Text(target.title).font(.harborRowTitle).foregroundStyle(theme.ink).lineLimit(1)
                    Text(target.detail).font(.harborLabel).foregroundStyle(theme.inkMuted).lineLimit(2).multilineTextAlignment(.center)
                }
                HStack(spacing: 24) {
                    Button { model.playNow() } label: { Label("Play now", systemImage: "play.fill") }
                        .buttonStyle(HarborButtonStyle(.primary))
                        .focused(focus, equals: .autoPrimary)
                    Button("Choose manually") { model.cancelAuto() }
                        .buttonStyle(HarborButtonStyle(.secondary))
                        .focused(focus, equals: .autoSecondary)
                }
            case .exhausted(let tried):
                let words = model.exhaustedWords(tried)
                Image(systemName: "exclamationmark.triangle").font(.system(size: 64, weight: .light)).foregroundStyle(theme.inkSubtle)
                Text(words.title).font(.harborRowTitle).foregroundStyle(theme.ink)
                Text(words.message)
                    .font(.harborBody).foregroundStyle(theme.inkMuted).multilineTextAlignment(.center)
                Button(ParentalGate.isActive ? "Go back" : "Browse sources") { if ParentalGate.isActive { dismiss() } else { model.browseManually() } }
                    .buttonStyle(HarborButtonStyle(.primary))
                    .focused(focus, equals: .autoSecondary)
            }
        }
        .padding(56)
        .frame(maxWidth: 900)
        .background(theme.surface.opacity(0.85), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(theme.edgeSoft, lineWidth: 1))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .focusSection()
    }
}

/// An inline message above the list: a failed pick, an unplayable pick, a notice.
struct PlayPickerBanner<Actions: View>: View {
    let symbol: String
    let message: String
    var isError = false
    /// Each time this grows the card stands out for a moment, and VoiceOver reads it.
    var answers = 0
    /// False when no button follows: an empty line of them leaves room under the words.
    var hasActions = true
    @ViewBuilder var actions: () -> Actions
    @State private var standsOut = false
    @Environment(\.theme) private var theme

    var body: some View {
        Group { if Studio.on { studio } else { classic } }
            .overlay {
                RoundedRectangle(cornerRadius: Studio.on ? Studio.groupRadius : 18, style: .continuous)
                    .strokeBorder(theme.ink, lineWidth: 4).opacity(standsOut ? 1 : 0)
            }
            .task(id: answers) {
                guard answers > 0 else { return }
                UIAccessibility.post(notification: .announcement, argument: message)
                withAnimation(.studio(0.15)) { standsOut = true }
                try? await Task.sleep(for: .seconds(1.6))
                withAnimation(.studio(0.26)) { standsOut = false }
            }
    }

    private var showsActions: Bool { hasActions && Actions.self != EmptyView.self }

    private var studio: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(alignment: .firstTextBaseline, spacing: 16) {
                Image(systemName: symbol).font(.system(size: 22)).foregroundStyle(isError ? theme.danger : theme.inkMuted)
                Text(message).font(.studio(Studio.labelSize, .medium)).foregroundStyle(theme.ink).lineLimit(3)
            }
            if showsActions { HStack(spacing: 18) { actions() } }
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: Studio.groupRadius, style: .continuous))
        .focusSection()
    }

    private var classic: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Red letters on the red card are too faint (3.3 to 1), so only the sign is red.
            Label { Text(message).foregroundStyle(theme.ink) } icon: { Image(systemName: symbol).foregroundStyle(isError ? theme.danger : theme.ink) }
                .font(.harborLabel)
                .lineLimit(3)
            if showsActions { HStack(spacing: 18) { actions() } }
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background((isError ? theme.danger.opacity(0.12) : theme.surface.opacity(0.8)), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .focusSection()
    }
}
