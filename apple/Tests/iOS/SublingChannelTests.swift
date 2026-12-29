import XCTest
@testable import Harbor

/// Subling on a live channel, with a silent sound file as the channel and made-up words as what is heard.
@MainActor
final class SublingChannelTests: XCTestCase {
    private var folder = URL(fileURLWithPath: "/")
    private var sound: URL { folder.appendingPathComponent("channel.wav") }

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try silence(seconds: 300).write(to: sound)
    }
    override func tearDown() async throws {
        unsetenv("HARBOR_FAKE_EARS")
        SublingEars.refused = []
        SublingRuntime.shutdownIfIdle() // (the profile tests ask it who is signed in)
        try? FileManager.default.removeItem(at: folder)
    }

    private func silence(seconds: Int) -> Data {
        let size = seconds * 16_000 * 2
        var data = Data("RIFF".utf8)
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        add(UInt32(36 + size)); data += Data("WAVEfmt ".utf8); add(UInt32(16)); add(UInt16(1)); add(UInt16(1))
        add(UInt32(16_000)); add(UInt32(32_000)); add(UInt16(2)); add(UInt16(16)); data += Data("data".utf8); add(UInt32(size))
        return data + Data(count: size)
    }

    /// Says one line for every ten seconds of sound it is given.
    private final class Voice: MadeEars {
        var onEvent: ((MadeEarsEvent) -> Void)?
        private var given = 0.0, said = 0
        var isStopped = false
        func start() { onEvent?(.ready) }
        func push(_ sound: Data, at stream: Double?) {
            given += Double(sound.count / 2) / MadeSound.rate
            while given >= Double(said + 1) * 10 {
                let from = Double(said) * 10 + 2
                said += 1
                onEvent?(.words([MadeWord(text: "Hola", start: from, end: from + 0.5)], final: true, from: from, to: from + 1))
            }
        }
        func stop() { isStopped = true; onEvent = nil }
    }

    private func eventually(_ what: String, seconds: Double = 15, _ isSo: () async -> Bool) async {
        let end = Date() + seconds
        while Date() < end { if await isSo() { return }; try? await Task.sleep(for: .milliseconds(50)) }
        XCTFail("never: \(what)")
    }

    // MARK: Listening

    private var picture: SublingChannelEars.Picture!
    private var told: [[String: Any]] = []
    private var voices: [Voice] = []

    private func ears() -> SublingChannelEars {
        picture = .init(url: sound)
        told = []
        voices = []
        let ears = SublingChannelEars()
        ears.picture = { [unowned self] in picture }
        ears.isTooHot = { false }
        ears.makeEars = { [unowned self] _ in let voice = Voice(); voices.append(voice); return voice }
        return ears
    }
    private func start(_ ears: SublingChannelEars) { ears.start("es") { [unowned self] in told.append($0) } }
    private var texts: [Double] { told.filter { $0["type"] as? String == "text" }.compactMap { (($0["words"] as? [[Any]])?.first)?[1] as? Double } }
    private var problem: String? { told.compactMap { $0["problem"] as? String }.last }
    private var add: Any? { told.last { $0["type"] as? String == "place" }?["add"] }

    func testLinesComeWithTheirPlace() async {
        let ears = ears()
        defer { ears.stop() }
        picture.position = 5
        start(ears)
        await eventually("words") { self.texts.count >= 3 }
        await eventually("the place") { (self.add as? Double).map { abs($0) < 0.3 } ?? false }
        XCTAssertEqual(texts.prefix(3), [2, 12, 22])
        XCTAssertLessThanOrEqual(texts.last ?? 0, 5 + LiveSoundPlace.ahead + 10, "no further ahead than it may")
    }

    func testAnAccountWithOneConnectionIsLeftAlone() {
        let ears = ears()
        XCTAssertNil(ears.problem())
        picture.isOnlyOne = true
        XCTAssertEqual(ears.problem(), LivePictureGuard.onlyOne)
    }

    func testThePictureThatStopsGetsItsConnectionBack() async {
        let ears = ears()
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.isPlaying = false
        ears.tick()
        XCTAssertEqual(problem, LivePictureGuard.gaveWay)
        XCTAssertFalse(ears.isReading)
        XCTAssertFalse(ears.isOn)
        XCTAssertTrue(voices.allSatisfy(\.isStopped))
    }

    /// In the background, on the lock screen, in picture in picture and while casting nobody sees the lines.
    func testNothingIsReadWhileNobodyLooks() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.isAway = true
        ears.tick()
        XCTAssertFalse(ears.isReading)
        XCTAssertTrue(ears.isOn)
        XCTAssertNil(problem)
        ears.tick()
        XCTAssertEqual(voices.count, 1)
        let before = texts.count, last = texts.max() ?? 0
        picture.isAway = false
        await eventually("words again") { self.texts.count > before }
        XCTAssertGreaterThan(texts[before], last, "the sound's clock goes on")
    }

    func testAnotherAddressLetsGoAtOnceAndGoesOnWhenItPlays() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.isPlaying = false
        ears.hangUp()
        XCTAssertFalse(ears.isReading)
        for _ in 0..<5 { ears.tick() }
        XCTAssertFalse(ears.isReading, "the picture first")
        XCTAssertNil(problem)
        XCTAssertTrue(add is NSNull)
        picture.isPlaying = true
        ears.tick()
        XCTAssertTrue(ears.isReading)
    }

    func testAnotherSoundTrackIsHeardAfresh() async {
        let ears = ears()
        defer { ears.stop() }
        picture.language = "spa"
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.language = "eng"
        await eventually("a second listener") { self.voices.count == 2 }
        picture.track = 2 // one more of the same language
        await eventually("a third listener") { self.voices.count == 3 }
        XCTAssertNil(problem)
    }

    func testAPausedChannelIsNotReadOn() async {
        let ears = ears()
        defer { ears.stop() }
        picture.isPaused = true
        start(ears)
        XCTAssertFalse(ears.isReading)
        picture.isPaused = false
        await eventually("words") { !self.texts.isEmpty }
    }

    /// A drop after a long while has nothing to do with the sound's connection: it goes on when the picture is back.
    func testADropAfterALongWhileIsNotTheEnd() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.isPlaying = false
        ears.tick(at: Date() + 300)
        XCTAssertNil(problem)
        XCTAssertFalse(ears.isReading)
        picture.isPlaying = true
        ears.tick()
        XCTAssertTrue(ears.isReading)
        // Again, and soon this time: that is the account's limit.
        await eventually("opened") { self.told.last { $0["type"] as? String == "state" }?["phase"] as? String == "listening" && self.voices.count == 2 }
        await eventually("the clock") { self.told.filter { $0["phase"] as? String == "listening" }.count == 2 }
        picture.isPlaying = false
        ears.tick()
        XCTAssertEqual(problem, LivePictureGuard.gaveWay)
    }

    /// The picture falls away while the sound's connection is still being made, each time.
    func testAnAccountThatDropsThePictureAtOnceIsNotAskedForever() {
        let ears = ears()
        start(ears)
        XCTAssertTrue(ears.isReading)
        ears.hangUp(isDrop: true)
        XCTAssertNil(problem)
        ears.tick()
        XCTAssertTrue(ears.isReading)
        ears.hangUp(isDrop: true)
        XCTAssertEqual(problem, LivePictureGuard.gaveWay)
        XCTAssertFalse(ears.isOn)
    }

    /// The picture waits for data after a long while: it gets the connection, and the sound isn't read again before it plays.
    func testNothingIsOpenedWhileThePictureWaits() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        picture.isHungry = true
        ears.tick(at: Date() + 100)
        ears.tick(at: Date() + 103)
        XCTAssertFalse(ears.isReading)
        ears.tick(at: Date() + 104)
        XCTAssertFalse(ears.isReading, "the picture first")
        XCTAssertNil(problem)
        picture.isHungry = false
        ears.tick()
        XCTAssertTrue(ears.isReading)
    }

    /// An account that is looked at every minute or two: the picture would break off for as long as Subling is on.
    func testAPictureThatIsDroppedAgainAndAgainWins() async {
        let ears = ears()
        start(ears)
        for round in 1...3 {
            await eventually("opened \(round)") { self.told.filter { $0["phase"] as? String == "listening" }.count == round }
            XCTAssertNil(problem)
            picture.isPlaying = false
            ears.tick(at: Date() + Double(round) * 90)
            picture.isPlaying = true
            ears.tick()
        }
        XCTAssertEqual(problem, LivePictureGuard.gaveWay)
        XCTAssertFalse(ears.isOn)
    }

    /// Two drops hours apart have nothing to do with each other.
    func testAnOldDropIsForgotten() {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        ears.hangUp(isDrop: true, at: Date() - 3600)
        ears.tick()
        ears.hangUp(isDrop: true)
        XCTAssertNil(problem)
    }

    func testAConnectionThatEndsAfterALongWhileIsMadeAgain() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        ears.handle(.failed("The stream ended"), at: Date() + 200)
        XCTAssertNil(problem)
        XCTAssertFalse(ears.isReading)
        ears.tick()
        XCTAssertTrue(ears.isReading)
    }

    func testAPictureThatKeepsStoppingGetsTheWholeConnection() async {
        let ears = ears()
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        for _ in 0..<5 {
            picture.isHungry = true; ears.tick()
            picture.isHungry = false; ears.tick()
        }
        XCTAssertEqual(problem, SublingChannelEars.tooSlow)
    }

    func testAJumpInTheSoundIsToldWithItsTime() async {
        let ears = ears()
        defer { ears.stop() }
        start(ears)
        await eventually("words") { !self.texts.isEmpty }
        ears.handle(.broken(at: 7))
        XCTAssertEqual(told.last { $0["type"] as? String == "gap" }?["at"] as? Double, 7)
    }

    func testAPhoneThatIsTooWarmStops() {
        let ears = ears()
        ears.isTooHot = { true }
        start(ears)
        XCTAssertEqual(problem, SublingChannelEars.tooHot)
        XCTAssertFalse(ears.isOn)
    }

    func testAPhoneThatCannotHearSaysSo() {
        let ears = ears()
        ears.makeEars = { _ in nil }
        start(ears)
        XCTAssertEqual(problem, "This iPhone can't turn speech into text.")
    }

    // MARK: In the player

    private func channel(_ id: String, connections: Int? = nil) -> PlaybackChannel {
        PlaybackChannel(id: id, name: id, logo: nil, url: sound, maxConnections: connections)
    }
    private func player(_ channels: [PlaybackChannel]) -> (PlayerViewModel, SublingOverlay) {
        var request = PlaybackRequest(url: sound, title: channels[0].name)
        request.isLive = true
        request.channelNeighbors = channels
        let vm = PlayerViewModel(request: request)
        vm.started = true
        vm.beginLoad(url: sound, headers: [:], start: nil)
        let overlay = SublingOverlay(vm: vm)
        overlay.view.frame = CGRect(x: 0, y: 0, width: 844, height: 390)
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first?.addSubview(overlay.view)
        vm.subling = overlay
        return (vm, overlay)
    }
    private func show(_ vm: PlayerViewModel) {
        vm.handle(.startFile)
        vm.handle(.fileLoaded)
        vm.handle(.playbackRestart)
    }
    /// What `beginLoad` does; without a video engine that one takes the overlay away.
    private func load(_ vm: PlayerViewModel, _ overlay: SublingOverlay) {
        vm.phase = .loading
        vm.isReady = false
        overlay.opensFile()
    }
    private func close(_ vm: PlayerViewModel, _ overlay: SublingOverlay) {
        overlay.view.removeFromSuperview()
        overlay.tearDown()
        vm.subling = nil
        vm.close()
    }
    private func run(_ overlay: SublingOverlay, _ js: String) async -> Any? {
        try? await overlay.webView.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: overlay.runtime.world)
    }
    private func script(_ lines: [(Double, String)]) throws {
        let list: [[String: Any]] = lines.map { time, line in
            let words = line.split(separator: " ").enumerated().map { index, word -> [Any] in
                let start = time + Double(index) * 0.4
                return [index == 0 ? String(word) : " " + word, start, start + 0.3]
            }
            return ["t": time, "end": time + 2, "final": true, "words": words]
        }
        let file = folder.appendingPathComponent("said.json")
        try JSONSerialization.data(withJSONObject: list).write(to: file)
        setenv("HARBOR_FAKE_EARS", file.absoluteString, 1)
    }

    /// The whole way: the page starts by itself on a channel, and the line said now is on screen.
    func testTheLineIsOnScreenWhenItIsSaid() async throws {
        try script([(4, "Buenos días a todos."), (12, "Hoy hace mucho sol.")])
        let (vm, overlay) = player([channel("one"), channel("two")])
        defer { close(vm, overlay) }
        await eventually("the page") { overlay.pageReady }
        show(vm)
        vm.handle(.property(name: "time-pos", value: .double(1)))
        var at = 1.0
        func say() async -> String { await run(overlay, "return SL.player ? SL.player.currentCues().map((i) => SL.player.primary().cues[i].text).join('|') : ''") as? String ?? "" }
        await eventually("the first line at 5 s", seconds: 40) {
            at = min(at + 0.05, 5)
            vm.handle(.property(name: "time-pos", value: .double(at)))
            return at >= 5 ? await say() == "Buenos días a todos." : false
        }
        let onAir = await run(overlay, "return SL.player.onAir() && SL.player.stuck(SL.player.primary())") as? Bool
        XCTAssertEqual(onAir, true)
        vm.handle(.property(name: "time-pos", value: .double(12.6)))
        await eventually("the second line") { await say() == "Hoy hace mucho sol." }

        // The same channel after a drop: the lines so far stay, and it listens again once it plays.
        load(vm, overlay)
        XCTAssertFalse(overlay.ears.channel.isReading)
        try await Task.sleep(for: .seconds(1))
        let kept = await run(overlay, "return SL.Made.run && SL.Tracks.list().length") as? Int
        XCTAssertEqual(kept, 1)
        show(vm)
        await eventually("listening again") { overlay.ears.channel.isReading }

        // Another channel: nothing of the first one stays, and its connection is let go.
        vm.channelIndex = 1
        load(vm, overlay)
        XCTAssertFalse(overlay.ears.channel.isReading)
        await eventually("no tracks") { await self.run(overlay, "return SL.Tracks.list().length") as? Int == 0 }
        // And a film after it is a film again.
        vm.isLive = false
        load(vm, overlay)
        show(vm)
        await eventually("off for films") { await self.run(overlay, "return globalThis.__slLive.tv.on") as? Bool == false }
    }

    /// What the page does with the app's messages, with words that are heard again after a jump of the clock.
    func testAJumpDoesNotSayALineTwice() async throws {
        try script([])
        let (vm, overlay) = player([channel("one")])
        defer { close(vm, overlay) }
        await eventually("the page") { overlay.pageReady }
        show(vm)
        vm.handle(.property(name: "time-pos", value: .double(1)))
        await eventually("it runs", seconds: 30) { await self.run(overlay, "return !!(SL.Made.run && SL.Made.run.port)") as? Bool == true }
        let lines = await run(overlay, """
        const id = SL.Made.run.port.id;
        const words = 'Hoy vamos a hablar de la comida en Madrid.'.split(' ').map((w, i) => [(i ? ' ' : '') + w, 1 + i * 0.4, 1.3 + i * 0.4]);
        __slEars({ id, type: 'text', words, final: false, heard: 9 });
        __slEars({ id, type: 'gap', at: 9 });
        __slEars({ id, type: 'text', words, final: true, heard: 12 });
        return SL.Tracks.list().flatMap((t) => t.cues.map((c) => c.text)).join('|');
        """) as? String
        XCTAssertEqual(lines, "Hoy vamos a hablar de la comida en Madrid.")

        // One before the first words counts too.
        let split = await run(overlay, """
        const id = SL.Made.run.port.id;
        __slEars({ id, type: 'gap' });
        __slEars({ id, type: 'gap', at: 21.5 });
        const words = ['El', ' tren', ' viaja', ' mañana', ' compre', ' ahora', ' su', ' coche.'].map((w, i) => [w, 20 + i * 0.4, 20.3 + i * 0.4]);
        __slEars({ id, type: 'text', words, final: true, heard: 26 });
        return SL.Tracks.list().flatMap((t) => t.cues.map((c) => c.text)).slice(1).join('|');
        """) as? String
        XCTAssertEqual(split, "El tren viaja mañana|compre ahora su coche.")

        // After a stop and another start of the picture the old place is not used any more.
        let place = await run(overlay, "SL.Made.stop(); __slLive.tv.add = 5; __slLive.forget(); return __slLive.tv.add === null") as? Bool
        XCTAssertEqual(place, true)
    }

    /// "Make subtitles" in Subling's menu, for a film without subtitles.
    func testAFilmCanBeHeardToo() async throws {
        try script([(4, "Buenos días a todos."), (12, "Hoy hace mucho sol.")])
        let vm = PlayerViewModel(request: PlaybackRequest(url: sound, title: "Film"))
        vm.started = true
        vm.beginLoad(url: sound, headers: [:], start: nil)
        let overlay = SublingOverlay(vm: vm)
        overlay.view.frame = CGRect(x: 0, y: 0, width: 844, height: 390)
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first?.addSubview(overlay.view)
        vm.subling = overlay
        defer { close(vm, overlay) }
        await eventually("the page") { overlay.pageReady }
        show(vm)
        vm.handle(.property(name: "duration", value: .double(300)))
        vm.handle(.property(name: "time-pos", value: .double(1)))
        await eventually("the player") { await self.run(overlay, "return !!SL.player && SL.player.video.duration === 300") as? Bool == true }
        let can = await run(overlay, "return SL.makeSubs.can()") as? Bool
        XCTAssertEqual(can, true)
        _ = await run(overlay, "SL.makeSubs.start(); return 1")
        await eventually("the lines") {
            await self.run(overlay, "return SL.Tracks.list().flatMap((t) => t.cues.map((c) => c.text + '@' + Math.round(c.start))).join('|')") as? String
                == "Buenos días a todos.@4|Hoy hace mucho sol.@12"
        }
    }

    func testAnotherLearningLanguageIsCheckedAgain() async throws {
        try script([])
        let (vm, overlay) = player([channel("one")])
        defer { close(vm, overlay) }
        await eventually("the page") { overlay.pageReady }
        show(vm)
        vm.handle(.property(name: "time-pos", value: .double(1)))
        await eventually("it runs", seconds: 30) { await self.run(overlay, "return !!SL.Made.run") as? Bool == true }
        _ = await run(overlay, "const w = SL.normLang(SL.S.targetLang); globalThis.__was = w; __slLive.tv.lang = w; SL.S.targetLang = w === 'fr' ? 'de' : 'fr'; return 1")
        await eventually("the note, and nothing heard in the wrong language") {
            await self.run(overlay, "return !SL.Made.run && !SL.player.note.hidden && SL.player.note.textContent.includes('is marked as')") as? Bool == true
        }
        _ = await run(overlay, "SL.S.targetLang = globalThis.__was; return 1")
        await eventually("it runs again without the note") { await self.run(overlay, "return !!SL.Made.run && SL.player.note.hidden") as? Bool == true }
    }

    /// Subling turned on while the channel plays already.
    func testTurnedOnLateItStillKnowsTheChannelsClock() async throws {
        let (vm, overlay) = player([channel("one")])
        defer { close(vm, overlay) }
        show(vm)
        let asked = overlay.startReads
        await eventually("asked again once the page is there") { overlay.pageReady && overlay.startReads > asked }
    }

    func testAChildIsNotAskedToDownload() {
        XCTAssertFalse(SublingEars.asks("es", isLive: true, isByHand: false, isChild: true))
        XCTAssertTrue(SublingEars.asks("es", isLive: true, isByHand: true, isChild: true))
        XCTAssertTrue(SublingEars.asks("es", isLive: true, isByHand: false, isChild: false))
        SublingEars.refused = ["es"]
        XCTAssertFalse(SublingEars.asks("es", isLive: true, isByHand: false, isChild: false), "a no counts for the next channel too")
        XCTAssertTrue(SublingEars.asks("es", isLive: true, isByHand: true, isChild: false))
        XCTAssertTrue(SublingEars.asks("es", isLive: false, isByHand: false, isChild: false), "films are started by hand only")
    }

    func testAnAccountWithOneConnectionSaysWhy() async throws {
        try script([(4, "Buenos días.")])
        let (vm, overlay) = player([channel("one", connections: 1)])
        defer { close(vm, overlay) }
        await eventually("the page") { overlay.pageReady }
        show(vm)
        await eventually("the message", seconds: 30) {
            vm.handle(.property(name: "time-pos", value: .double(1)))
            return await self.run(overlay, "return SL.Made.state.error || ''") as? String == LivePictureGuard.onlyOne
        }
        XCTAssertFalse(overlay.ears.channel.isReading)
    }
}
