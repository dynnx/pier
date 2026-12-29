import SwiftUI

/// Top bar, centre transport and the bottom scrubber + actions row.
struct PlayerControls: View {
    let vm: PlayerViewModel
    /// How far down the title and the buttons beside it reach, for what is shown under them.
    @Binding var topEnd: CGFloat
    @Binding var bottomHeight: CGFloat
    let close: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var height

    static let topMargin: CGFloat = 10
    /// Play and the skips in the middle of the screen, which only the classic look has there.
    static let classicTransport = CGSize(width: 272, height: 76)
    /// The largest text has no room beside the buttons on a phone held upright.
    static func titleStandsBelow(_ size: DynamicTypeSize, _ height: UserInterfaceSizeClass?) -> Bool { size.isAccessibilitySize && height != .compact }

    var body: some View {
        if Studio.on { StudioPlayerControls(vm: vm, topEnd: $topEnd, bottomHeight: $bottomHeight, close: close) } else { classic }
    }

    private var classic: some View {
        ZStack {
            scrim
            VStack(spacing: 0) {
                topBar.reportsEnd($topEnd)
                Spacer(minLength: 0)
                if vm.phase == .playing {
                    bottomBar.reportsHeight($bottomHeight, margin: 8)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, PlayerControls.topMargin)
            .padding(.bottom, 8)

            if vm.phase == .playing {
                // The scrub thumbnail needs the middle of the screen on a phone.
                transport
                    .opacity(vm.isScrubbing ? 0 : 1)
                    .allowsHitTesting(!vm.isScrubbing)
                    .animation(.easeOut(duration: 0.15), value: vm.isScrubbing)
            }
        }
    }

    private var scrim: some View {
        VStack(spacing: 0) {
            LinearGradient(colors: [.black.opacity(0.7), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: max(130, topEnd + 50))
            Spacer(minLength: 0)
            LinearGradient(colors: [.black.opacity(0), .black.opacity(0.78)], startPoint: .top, endPoint: .bottom)
                .frame(height: 190)
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: Top

    private var topBar: some View {
        let isBelow = PlayerControls.titleStandsBelow(typeSize, height)
        return VStack(alignment: .leading, spacing: 8) {
            topRow(withTitle: !isBelow)
            if isBelow { heading }
        }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 1) {
            PlayerTitleLine(vm: vm, font: .display(18, weight: .semibold))
            if let subtitle = vm.subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Color.inkMuted)
                    .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            }
        }
        .shadow(color: .black.opacity(0.5), radius: 4, y: 1)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func topRow(withTitle: Bool) -> some View {
        HStack(alignment: .center, spacing: 12) {
            PlayerIconButton(symbol: "xmark", label: "Close player", action: close)
            if withTitle { heading }
            Spacer(minLength: 8)

            if vm.phase == .playing {
                GlassEffectContainer(spacing: 10) {
                    HStack(spacing: 10) {
                        if vm.canUsePiP {
                            PlayerIconButton(symbol: vm.pipActive ? "pip.exit" : "pip.enter",
                                             label: vm.pipActive ? "Leave picture in picture" : "Picture in picture",
                                             isOn: vm.pipActive) {
                                vm.togglePiP()
                                vm.scheduleHide()
                            }
                            .disabled(vm.pipStarting)
                        }
                        PlayerIconButton(symbol: vm.rotationLocked ? "lock.rotation" : "rotate.right",
                                         label: vm.rotationLocked ? "Unlock rotation" : "Lock rotation",
                                         isOn: vm.rotationLocked) {
                            vm.rotationLocked.toggle()
                            PlayerOrientation.setLocked(vm.rotationLocked)
                            vm.showToast(vm.rotationLocked ? "Rotation locked" : "Rotation unlocked")
                            vm.scheduleHide()
                        }
                        if (vm.currentURL.scheme?.hasPrefix("http") == true && vm.request.sounds[vm.currentURL] == nil) || vm.castTitle != nil || vm.castRefusal == .file {
                            CastButton(url: vm.currentURL, headers: vm.currentHeaders, title: vm.title,
                                       poster: vm.artwork, position: vm.position, duration: vm.duration, isLive: vm.isLive,
                                       onCastLoading: { [space = vm.space] in KidsClock.shared.sending($0, for: space) },
                                       onCastStart: { vm.castStarted() },
                                       onCastEnd: { [video = vm.media?.videoId] in vm.castEnded(at: $0, of: video) },
                                       onCastPlace: { [video = vm.media?.videoId] in vm.castReached($0, of: video) },
                                       harborJob: vm.castTitle != nil ? vm.castJob : nil, harborRefusal: vm.castRefusal,
                                       airPlay: CastAirPlay(problem: vm.airPlayVideoProblem) { vm.openInSystemPlayer(showingAirPlay: true) }, showing: Binding { vm.castListOpen } set: { vm.castListOpen = $0 })
                        }
                        PlayerIconButton(symbol: "lock.open", label: "Lock controls") { vm.setLocked(true) }
                    }
                }
            }
        }
    }

    // MARK: Centre

    private var transport: some View {
        GlassEffectContainer(spacing: 40) {
            HStack(spacing: 44) {
                if vm.isLive {
                    if vm.channels.count > 1 {
                        PlayerIconButton(symbol: "chevron.up", label: "Previous channel", size: 54, iconSize: 22) {
                            vm.zap(by: -1)
                        }
                    }
                } else {
                    PlayerIconButton(symbol: seekSymbol(forward: false, step: vm.seekBackStep),
                                     label: "Back \(vm.seekBackStep) seconds", size: 54, iconSize: 24) {
                        vm.stepSeek(forward: false)
                    }
                    .disabled(!vm.canSeek)
                }

                Button {
                    vm.togglePlay()
                } label: {
                    ZStack {
                        if vm.showSpinner {
                            ProgressView().controlSize(.large).tint(.white)
                        } else {
                            Image(systemName: vm.hasEnded ? "arrow.counterclockwise"
                                  : (vm.isPaused ? "play.fill" : "pause.fill"))
                                .font(.system(size: 34, weight: .semibold))
                                .foregroundStyle(Color.ink)
                                .contentTransition(.symbolEffect(.replace))
                        }
                    }
                    .frame(width: 76, height: 76)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .playerGlass(in: Circle(), interactive: true)
                .accessibilityLabel(vm.hasEnded ? "Replay" : (vm.isPaused ? "Play" : "Pause"))

                if vm.isLive {
                    if vm.channels.count > 1 {
                        PlayerIconButton(symbol: "chevron.down", label: "Next channel", size: 54, iconSize: 22) {
                            vm.zap(by: 1)
                        }
                    }
                } else {
                    PlayerIconButton(symbol: seekSymbol(forward: true, step: vm.seekStep),
                                     label: "Forward \(vm.seekStep) seconds", size: 54, iconSize: 24) {
                        vm.stepSeek(forward: true)
                    }
                    .disabled(!vm.canSeek)
                }
            }
        }
    }

    // MARK: Bottom

    private var bottomBar: some View {
        VStack(spacing: 4) {
            if vm.isLive {
                liveRow
            } else {
                if vm.duration > 0, !vm.hasEnded {
                    Text("Ends at \(Date().addingTimeInterval(max(vm.duration - vm.displayPosition, 0) / max(vm.speed, 0.1)).formatted(date: .omitted, time: .shortened))")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color.inkMuted)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                HStack(spacing: 12) {
                    Text(vm.displayPosition.clockString)
                        .frame(minWidth: 46, alignment: .leading)
                        .accessibilityHidden(true)
                    PlayerScrubber(vm: vm)
                    Button {
                        vm.showsRemaining.toggle()
                        vm.scheduleHide()
                    } label: {
                        Text(vm.showsRemaining ? "-" + max(vm.duration - vm.displayPosition, 0).clockString
                             : vm.duration.clockString)
                            .frame(minWidth: 52, minHeight: 44, alignment: .trailing)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(vm.showsRemaining ? "Time remaining" : "Total duration")
                    .accessibilityValue(vm.showsRemaining ? max(vm.duration - vm.position, 0).spokenDuration
                                        : vm.duration.spokenDuration)
                    .accessibilityHint("Switches between remaining and total time")
                }
                .font(.system(size: 13, weight: .semibold).monospacedDigit())
                .foregroundStyle(Color.ink)
            }

            ViewThatFits(in: .horizontal) {
                actions(titles: true)
                actions(titles: false)
            }
        }
    }

    private var liveRow: some View {
        HStack(spacing: 10) {
            Spacer()
            if vm.isSeekable, vm.cachedUntil > vm.position {
                Text(String(format: "%.0f s buffered", vm.cachedUntil - vm.position))
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .frame(minHeight: 44)
    }

    private func actions(titles: Bool) -> some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                if !vm.isLive {
                    PlayerPillButton(symbol: "gauge.with.dots.needle.67percent",
                                     title: vm.speed == 1 ? "Speed" : vm.speed.speedString,
                                     showsTitle: titles || vm.speed != 1, value: vm.speed.speedString) {
                        vm.open(.speed)
                    }
                    .accessibilityLabel("Playback speed")
                }
                PlayerPillButton(symbol: "waveform", title: "Audio", showsTitle: titles) { vm.open(.audio) }
                PlayerPillButton(symbol: "captions.bubble", title: "Subtitles", showsTitle: titles) { vm.open(.subtitles) }
                if !vm.sources.isEmpty {
                    PlayerPillButton(symbol: "square.stack.3d.up", title: "Sources", showsTitle: titles) {
                        vm.open(.sources)
                    }
                }
                if vm.isLive, vm.channels.count > 1 {
                    PlayerPillButton(symbol: "list.bullet", title: "Channels", showsTitle: titles) {
                        vm.open(.channels)
                    }
                }
                if vm.request.episodes.count > 1 {
                    PlayerPillButton(symbol: "list.number", title: "Episodes", showsTitle: titles) { vm.open(.episodes) }
                }
                if vm.hasNext {
                    PlayerPillButton(symbol: "forward.end.fill", title: "Next episode", showsTitle: titles) {
                        vm.playNext()
                    }
                    .disabled(vm.isLoadingNext)
                }
                Spacer(minLength: 0)
                PlayerPillButton(symbol: vm.aspect.symbol, title: vm.aspect.title, showsTitle: false,
                                 value: vm.aspect.title) {
                    vm.cycleAspect()
                    vm.scheduleHide()
                }
                .accessibilityLabel("Picture size")
                PlayerPillButton(symbol: "ellipsis", title: "More", showsTitle: false) { vm.open(.more) }
            }
        }
    }
}

// MARK: - Studio

/// Studio's controls: a back arrow and the title at the top left, one thin line at the bottom, and under it the
/// time, play with a skip either side in the middle, and the menus at the right. The phone has its own volume buttons.
private struct StudioPlayerControls: View {
    let vm: PlayerViewModel
    @Binding var topEnd: CGFloat
    @Binding var bottomHeight: CGFloat
    let close: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        ZStack {
            scrim
            VStack(spacing: 0) {
                topBar.reportsEnd($topEnd)
                Spacer(minLength: 0)
                if vm.phase == .playing { bottomBar.reportsHeight($bottomHeight, margin: 6) }
            }
            .padding(.horizontal, 16)
            .padding(.top, PlayerControls.topMargin)
            .padding(.bottom, 6)
        }
    }

    /// Only there so white text stays readable on a bright picture.
    private var scrim: some View {
        VStack(spacing: 0) {
            LinearGradient(colors: [.black.opacity(0.6), .black.opacity(0)], startPoint: .top, endPoint: .bottom).frame(height: max(140, topEnd + 50))
            Spacer(minLength: 0)
            LinearGradient(colors: [.black.opacity(0), .black.opacity(0.75)], startPoint: .top, endPoint: .bottom).frame(height: 200)
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: Top

    private var topBar: some View {
        // The loading and error screens name the title themselves.
        let isPlaying = vm.phase == .playing, isBelow = PlayerControls.titleStandsBelow(typeSize, height)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 2) {
                PlayerGlyphButton(symbol: "chevron.left", label: "Close player", iconSize: 20, action: close)
                    .padding(.leading, -12)
                if isPlaying, !isBelow { heading } else { Spacer(minLength: 0) }
                if isPlaying { corner }
            }
            if isPlaying, isBelow { heading }
        }
    }

    private var heading: some View {
        let line = vm.studioLine(), isBelow = PlayerControls.titleStandsBelow(typeSize, height)
        let layout = isBelow ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 6))
        return VStack(alignment: .leading, spacing: 2) {
            PlayerTitleLine(vm: vm, font: .studio(16, .semibold))
            if line.lead != nil || line.rest != nil {
                layout {
                    if let lead = line.lead { Text(lead).fontWeight(.medium).foregroundStyle(Color.ink.opacity(0.85)).fixedSize() }
                    if let rest = line.rest { Text(rest).foregroundStyle(Color.ink.opacity(0.6)) }
                }
                .font(.studio(Studio.metaSize)).lineLimit(isBelow ? 2 : 1).minimumScaleFactor(typeSize.isAccessibilitySize ? 0.7 : 1)
            }
        }
        .shadow(color: .black.opacity(0.45), radius: 3)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .allowsHitTesting(false)
    }

    private var corner: some View {
        HStack(spacing: 0) {
            if vm.canUsePiP {
                PlayerGlyphButton(symbol: vm.pipActive ? "pip.exit" : "pip.enter",
                                  label: vm.pipActive ? "Leave picture in picture" : "Picture in picture", isOn: vm.pipActive) {
                    vm.togglePiP()
                    vm.scheduleHide()
                }
                .disabled(vm.pipStarting)
            }
            if (vm.currentURL.scheme?.hasPrefix("http") == true && vm.request.sounds[vm.currentURL] == nil) || vm.castTitle != nil || vm.castRefusal == .file {
                CastButton(url: vm.currentURL, headers: vm.currentHeaders, title: vm.title,
                           poster: vm.artwork, position: vm.position, duration: vm.duration, isLive: vm.isLive,
                           onCastLoading: { [space = vm.space] in KidsClock.shared.sending($0, for: space) },
                           onCastStart: { vm.castStarted() },
                           onCastEnd: { [video = vm.media?.videoId] in vm.castEnded(at: $0, of: video) },
                           onCastPlace: { [video = vm.media?.videoId] in vm.castReached($0, of: video) },
                           harborJob: vm.castTitle != nil ? vm.castJob : nil, harborRefusal: vm.castRefusal,
                           airPlay: CastAirPlay(problem: vm.airPlayVideoProblem) { vm.openInSystemPlayer(showingAirPlay: true) }, showing: Binding { vm.castListOpen } set: { vm.castListOpen = $0 })
                    .shadow(color: .black.opacity(0.45), radius: 3)
            }
            PlayerGlyphButton(symbol: "lock.open", label: "Lock controls") { vm.setLocked(true) }
        }
        .padding(.trailing, -12)
    }

    // MARK: Play and the skips

    private var transport: some View {
        HStack(spacing: 10) {
            if vm.isLive {
                if vm.channels.count > 1 {
                    PlayerGlyphButton(symbol: "chevron.up", label: "Previous channel", iconSize: 22, width: 52, height: 52) { vm.zap(by: -1) }
                }
            } else {
                PlayerGlyphButton(symbol: seekSymbol(forward: false, step: vm.seekBackStep),
                                  label: "Back \(vm.seekBackStep) seconds", iconSize: 25, width: 52, height: 52) {
                    vm.stepSeek(forward: false)
                }
                .disabled(!vm.canSeek)
            }
            playButton
            if vm.isLive {
                if vm.channels.count > 1 {
                    PlayerGlyphButton(symbol: "chevron.down", label: "Next channel", iconSize: 22, width: 52, height: 52) { vm.zap(by: 1) }
                }
            } else {
                PlayerGlyphButton(symbol: seekSymbol(forward: true, step: vm.seekStep),
                                  label: "Forward \(vm.seekStep) seconds", iconSize: 25, width: 52, height: 52) {
                    vm.stepSeek(forward: true)
                }
                .disabled(!vm.canSeek)
            }
        }
    }

    private var playButton: some View {
        Button { vm.togglePlay() } label: {
            ZStack {
                if vm.showSpinner {
                    ProgressView().controlSize(.regular).tint(.white)
                } else {
                    Image(systemName: vm.hasEnded ? "arrow.counterclockwise" : (vm.isPaused ? "play.fill" : "pause.fill"))
                        .font(.system(size: 34, weight: .medium))
                        .foregroundStyle(Color.ink)
                        .contentTransition(.symbolEffect(.replace))
                        .shadow(color: .black.opacity(0.4), radius: 5)
                }
            }
            .frame(width: 60, height: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressScale)
        .accessibilityLabel(vm.hasEnded ? "Replay" : (vm.isPaused ? "Play" : "Pause"))
    }

    // MARK: Bottom

    private var bottomBar: some View {
        VStack(spacing: 0) {
            if !vm.isLive { PlayerScrubber(vm: vm).padding(.bottom, -8) }
            ViewThatFits(in: .horizontal) {
                // Both sides take the same width, so play sits in the middle of the screen.
                HStack(spacing: 8) {
                    HStack(spacing: 2) {
                        StudioPlayerTime(vm: vm, showsEnd: false).padding(.trailing, 8)
                        pictureTools(stretch: false)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    transport
                    HStack(spacing: 2) { streamTools(stretch: false) }
                    .padding(.trailing, -10)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        StudioPlayerTime(vm: vm)
                        Spacer(minLength: 8)
                    }
                    transport
                    HStack(spacing: 0) { pictureTools(stretch: true); streamTools(stretch: true) }.padding(.horizontal, -10)
                }
            }
        }
    }

    /// The tools under the line. Each is a plain symbol; VoiceOver and a long press in large text read its name.
    @ViewBuilder private func streamTools(stretch: Bool) -> some View {
        if vm.hasNext {
            PlayerGlyphButton(symbol: "forward.end", label: "Next episode", stretches: stretch) { vm.playNext() }
                .disabled(vm.isLoadingNext)
        }
        if !vm.isLive {
            PlayerGlyphButton(symbol: "gauge.with.dots.needle.67percent", label: "Playback speed",
                              text: vm.speed == 1 ? nil : vm.speed.speedString, value: vm.speed.speedString, stretches: stretch) {
                vm.open(.speed)
            }
        }
        if !vm.sources.isEmpty {
            PlayerGlyphButton(symbol: "square.stack.3d.up", label: "Sources", stretches: stretch) { vm.open(.sources) }
        }
        if vm.isLive, vm.channels.count > 1 {
            PlayerGlyphButton(symbol: "list.bullet", label: "Channels", stretches: stretch) { vm.open(.channels) }
        }
        if vm.request.episodes.count > 1 {
            PlayerGlyphButton(symbol: "list.number", label: "Episodes", stretches: stretch) { vm.open(.episodes) }
        }
        PlayerGlyphButton(symbol: "waveform", label: "Audio", stretches: stretch) { vm.open(.audio) }
        PlayerGlyphButton(symbol: "captions.bubble", label: "Subtitles", stretches: stretch) { vm.open(.subtitles) }
        PlayerGlyphButton(symbol: "ellipsis", label: "More", stretches: stretch) { vm.open(.more) }
    }

    @ViewBuilder private func pictureTools(stretch: Bool) -> some View {
        PlayerGlyphButton(symbol: vm.aspect.symbol, label: "Picture size", value: vm.aspect.title, stretches: stretch) {
            vm.cycleAspect()
            vm.scheduleHide()
        }
        PlayerGlyphButton(symbol: vm.rotationLocked ? "lock.rotation" : "rotate.right",
                          label: vm.rotationLocked ? "Unlock rotation" : "Lock rotation", isOn: vm.rotationLocked, stretches: stretch) {
            vm.rotationLocked.toggle()
            PlayerOrientation.setLocked(vm.rotationLocked)
            vm.showToast(vm.rotationLocked ? "Rotation locked" : "Rotation unlocked")
            vm.scheduleHide()
        }
    }
}

/// "22:57 / 25:53" and, quieter, when it ends. Tapping switches the second number to what is left. On its own so the
/// ticking clock does not redraw the buttons beside it.
private struct StudioPlayerTime: View {
    let vm: PlayerViewModel
    var showsEnd = true

    var body: some View {
        if vm.isLive { live } else {
            HStack(spacing: 14) {
                Button {
                    vm.showsRemaining.toggle()
                    vm.scheduleHide()
                } label: {
                    HStack(spacing: 4) {
                        Text(vm.displayPosition.clockString).foregroundStyle(Color.ink)
                        Text("/").foregroundStyle(Color.ink.opacity(0.5))
                        Text(vm.showsRemaining ? "-" + max(vm.duration - vm.displayPosition, 0).clockString : vm.duration.clockString)
                            .foregroundStyle(Color.ink)
                    }
                    .font(.system(size: 14, weight: .medium).monospacedDigit())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle())
                .accessibilityLabel(vm.showsRemaining ? "Time remaining" : "Total duration")
                .accessibilityValue(vm.showsRemaining ? max(vm.duration - vm.position, 0).spokenDuration : vm.duration.spokenDuration)
                .accessibilityHint("Switches between remaining and total time")
                if showsEnd, vm.duration > 0, !vm.hasEnded {
                    Text("Ends at \(Date().addingTimeInterval(max(vm.duration - vm.displayPosition, 0) / max(vm.speed, 0.1)).formatted(date: .omitted, time: .shortened))")
                        .font(.studio(Studio.metaSize)).foregroundStyle(Color.ink.opacity(0.6))
                }
            }
            .lineLimit(1).fixedSize()
        }
    }

    private var live: some View {
        HStack(spacing: 0) {
            if vm.isSeekable, vm.cachedUntil > vm.position {
                Text(String(format: "%.0f s buffered", vm.cachedUntil - vm.position))
                    .font(.studio(Studio.metaSize).monospacedDigit()).foregroundStyle(Color.ink.opacity(0.6))
                    .lineLimit(1).fixedSize().frame(minHeight: 44)
            }
        }
    }
}

/// The title at the top of the player with its small signs. The largest text takes the lines it needs, and gets smaller when
/// even those are too few.
struct PlayerTitleLine: View {
    let vm: PlayerViewModel
    let font: Font
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        let isLarge = typeSize.isAccessibilitySize
        let layout = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Text(vm.title).font(font).foregroundStyle(Color.ink)
                .lineLimit(!isLarge ? 1 : height == .compact ? 2 : 3).minimumScaleFactor(isLarge ? 0.5 : 1)
            if vm.isLive || vm.isHDR {
                HStack(spacing: 8) {
                    if vm.isLive { LiveBadge() }
                    if vm.isHDR { TagBadge(text: "HDR") }
                }
            }
        }
    }
}

private extension View {
    /// Tells how far down the player's top bar reaches.
    func reportsEnd(_ end: Binding<CGFloat>) -> some View {
        reportsHeight(end, margin: PlayerControls.topMargin)
    }
    /// The same from the bottom edge, for the seek bar and what is under it.
    func reportsHeight(_ height: Binding<CGFloat>, margin: CGFloat) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height.wrappedValue = $0 + margin }
    }
}

struct LiveBadge: View {
    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(Color.white).frame(width: 6, height: 6)
            Text(Studio.on ? "Live" : "LIVE").font(.system(size: 11, weight: Studio.on ? .semibold : .heavy)).tracking(Studio.on ? 0 : 0.6)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Color.danger, in: Capsule())
        .accessibilityLabel("Live")
    }
}

struct TagBadge: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.system(size: Studio.on ? 11 : 10, weight: Studio.on ? .semibold : .heavy))
            .tracking(Studio.on ? 0 : 0.5)
            .foregroundStyle(Color.ink)
            .padding(.horizontal, 6)
            .padding(.vertical, 3)
            .background(Color.ink.opacity(Studio.on ? 0.2 : 0), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(Color.ink.opacity(Studio.on ? 0 : 0.7), lineWidth: 1))
    }
}
