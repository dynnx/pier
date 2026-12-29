import UIKit

extension SettingKey where Value == Int {
    /// Minutes a child may watch in a day on this Apple TV. 0: no limit.
    static let kidsDailyMinutes = SettingKey("kids.dailyMinutes", default: 0)
}

/// The other TV a child's film may be on. A stand-in in the tests.
@MainActor
protocol KidsTV: AnyObject {
    /// Nil when nothing is cast.
    var film: KidsClock.Film? { get }
    var trace: CastTrace? { get }
    var ended: CastEnded? { get }
    func look(for trace: CastTrace) async -> CastTrace.Sight
    func stop(_ trace: CastTrace) async
    func stop() async
}
extension CastStore: KidsTV {
    var film: KidsClock.Film? {
        guard isCasting, let media else { return nil }
        return KidsClock.Film(url: media.url, place: position, heard: heardAt, isPlaying: !isPaused, isLive: media.isLive, tv: trace?.id)
    }
}

/// How long a child has watched today, against the limit in their profile. The same rules and numbers as on the iPhone
/// (iOS/Harbor/Features/Kids/KidsGate.swift); only a TV nobody sits at is new.
@MainActor
final class KidsClock {
    static let shared = KidsClock(tv: CastStore.shared)
    nonisolated static let choices = [0, 30, 60, 90, 120, 180]
    nonisolated static func label(_ n: Int) -> String {
        n == 0 ? "No limit" : n < 60 ? "\(n) minutes" : n % 60 == 0 ? "\(n / 60) \(n == 60 ? "hour" : "hours")" : "\(n / 60) h \(n % 60) min"
    }

    /// A child is here and nothing may start any more today. Only written on the main thread.
    nonisolated(unsafe) private(set) static var isClosed = false
    /// For who asks from another device.
    nonisolated static let closedNote = "The time for today is used up on the Apple TV."

    struct Film {
        var url: URL
        /// How far it has got, and when that was heard (nil: just now).
        var place: Double
        var heard: ContinuousClock.Instant?
        var isPlaying: Bool
        var isLive = false
        /// The device it is on.
        var tv: String?
    }

    private let tv: KidsTV
    /// A video, channels side by side, a book read aloud or a comic that scrolls by itself, on this TV.
    private let playsHere: @MainActor () -> Bool
    init(tv: KidsTV, playsHere: @escaping @MainActor () -> Bool = { ScreenAwake.isWatching || RadioShelf.player.isOn }) {
        self.tv = tv
        self.playsHere = playsHere
    }

    private(set) var isUp = false

    // MARK: What is kept

    /// All in one piece, under the child's own name. Not through AppSettings: each write there draws everything anew.
    private struct Kept: Codable {
        /// The day that was counted last.
        var day: SteadyDay?
        var seconds = 0
        /// Extra time a grown-up gave that day.
        var extra = 0
        /// What this child has on another TV: Pier may be closed or the Wi-Fi gone, and it plays on.
        var cast: LeftCast?
        /// TVs that still had something on when the child sent the next film to another one. Nil in what earlier versions wrote.
        var behind: [LeftCast]?
        /// Told to stop when the day's time was up, until the TV says that they are off (BUG 833). The next day begins without them.
        var owed: [CastTrace]?
        /// Sent, and the TV is still loading it. Closing Pier meanwhile doesn't end it (BUG 833).
        var loading: LeftCast?
        /// Sent, and the TV never answered (BUG 834).
        var unheard: [Unheard]?
    }
    /// A film that may be on all the same, so its TV is asked until it says. Nothing of it counts before that: most often the TV was
    /// only off.
    private struct Unheard: Codable {
        var film: LeftCast
        /// The same when it was last tried.
        var last: LeftCast
        /// What had been counted on that day when it was sent.
        var day: String, seconds: Double
        /// The same when it was last tried.
        var tried: Double?
        /// Somebody else sent something there since. Only the TV itself can say that this one is on (BUG 871).
        var isResting: Bool?
        /// The Apple TV slept while the other TV loaded it. That one has until then, in seconds since it was sent, to say how far it is;
        /// after that the time counts (BUG 873).
        var waits: Double?
        /// The TV showed a grown-up's just before, the very same film. This one only counts if its place says that it is the child's
        /// (BUG 880).
        var needsProof: Bool?

        /// It counts, whether the TV says anything or not.
        var counts: Bool { isResting != true && (last.isCutOff == true || waits != nil) }
    }
    nonisolated static let keptName = "kids.clock"
    nonisolated static func key(_ profile: String) -> String { "harbor.p.\(profile).\(keptName)" }
    private var kept: Kept {
        get { Self.kept(of: me) ?? Kept() }
        set { Self.keep(newValue, of: me) }
    }
    private static func kept(of who: String) -> Kept? {
        UserDefaults.standard.data(forKey: key(who)).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
    }
    private static func keep(_ kept: Kept, of who: String) {
        if let data = try? JSONEncoder().encode(kept) { UserDefaults.standard.set(data, forKey: key(who)) }
    }
    /// The same as of today. A day ends at the midnight that was ahead of it, whatever the clock says; after a restart of the
    /// Apple TV the clock is asked, and an earlier date than the last one counted is still that day.
    private var today: Kept { Self.today(kept) }
    private static func today(_ kept: Kept) -> Kept {
        var kept = kept
        if kept.day?.isOn() == true { return kept }
        let here = Date().formatted(Date.ISO8601FormatStyle(timeZone: .autoupdatingCurrent).year().month().day())
        if let last = kept.day, last.name < here {
            (kept.seconds, kept.extra, kept.owed) = (0, 0, nil)
        }
        kept.day = SteadyDay(here, after: kept.day)
        return kept
    }

    private var me: String { AppSettings.shared.activeProfileID }
    /// Nil for a grown-up and for a child without one.
    private var limit: Int? {
        let settings = AppSettings.shared, minutes = settings[.kidsDailyMinutes]
        return settings.activeProfile.isKid && minutes > 0 ? minutes : nil
    }
    private var allowance: Double { Double((limit ?? 0) * 60 + today.extra) }
    private var sinceMidnight: Double { Self.sinceMidnight(kept) }
    private static func sinceMidnight(_ kept: Kept) -> Double { kept.day.flatMap { $0.isOn() ? $0.passed() : nil } ?? Date().timeIntervalSince(Calendar.current.startOfDay(for: Date())) }

    /// Nothing goes to another Pier: over there no PIN is asked and this time isn't counted.
    static var staysHere: Bool { shared.limit != nil }

    // MARK: Counting

    private var last: (at: ContinuousClock.Instant, who: String, counts: Bool, film: Film?)?
    /// What was watched and didn't make a whole second yet.
    private var rest = 0.0
    /// The Apple TV slept and the other TV hasn't said yet how far the film got: ask again soon.
    private(set) var isWaiting = false
    private var pressedAt = ContinuousClock.now
    /// Nobody sits there any more, when nothing plays either.
    private static let idle: Duration = .seconds(5 * 60)

    /// The remote was used.
    func pressed(now: ContinuousClock.Instant = .now) { pressedAt = now }

    /// Called every few seconds, and whenever the app comes and goes or the profile changes. The time since the last call counts
    /// by what was going on then: somebody in front of Pier, something playing, or a film on another TV.
    func beat(isActive: Bool, now: ContinuousClock.Instant = .now) {
        let film = hasTV ? tv.film : nil, before = rest, wasHere = last?.who == me
        let passed = last.map { max((now - $0.at) / .seconds(1), 0) } ?? 0
        isWaiting = false
        if sleptFrom == nil, sender == me, let loading = kept.loading, min(passed, loading.away) > 20 { sleptFrom = Double(today.seconds) + rest }
        if let last, wasHere {
            if passed <= 20 {
                if last.counts { rest += passed }
            } else if let before = last.film {
                // Nobody looked for a while. The other TV may have been stopped meanwhile, so only as much counts as the film moved
                // on. What became of it when that TV can't say any more: it played on. A grown-up can give time back.
                if let film, film.url == before.url {
                    isWaiting = now - (film.heard ?? now) > .seconds(10)
                    if !isWaiting { rest += LeftCast.today(film.isLive ? (last.counts ? passed : 0) : LeftCast.moved(from: before.place, to: film.place), ago: passed, sinceMidnight) }
                } else if let end = tv.ended, end.url == before.url, end.tv == nil || end.tv == before.tv, !end.isLost || kept.cast?.trace.url != end.url {
                    // One that Pier only lost sight of is asked for below, and counts there.
                    rest += LeftCast.today(LeftCast.moved(from: before.place, to: end.place) + end.unseen, ago: passed, sinceMidnight)
                }
            } else if last.counts {
                // The Apple TV slept.
                rest += 20
            }
        }
        if wasHere, rest > before, sender == me, sleptFrom == nil { kept.loading?.countedHere() }
        if !isWaiting {
            let isSeen = isActive && AppGates.isPastGates && now - pressedAt <= Self.idle
            last = (now, me, film?.isPlaying == true || isSeen || playsHere(), film)
            followTV(passed: wasHere ? passed : nil, counted: rest - before)
        }
        checkNetwork()
        stopOwed()
        askUnheard()
        settle()
    }

    /// Writes down what was watched, and ends it all when the time is up.
    private func settle() {
        tick(Int(rest))
        rest -= rest.rounded(.down)
        if isUp {
            // The channels side by side close themselves (LiveMultiviewView).
            AppGates.closeWhatIsOpen()
            if hasTV {
                // The TV may not hear it, and says nothing then.
                if let trace = tv.trace { owe(trace) }
                Task { await tv.stop(); stopOwed() }
            }
        }
    }

    func tick(_ passed: Int) {
        if let limit {
            var now = today
            if passed > 0, !isUp {
                now.seconds += passed
                kept = now
            }
            isUp = now.seconds >= limit * 60 + now.extra
        } else {
            isUp = false
        }
        guard isUp != Self.isClosed else { return }
        Self.isClosed = isUp
        if isUp { NotificationCenter.default.post(name: AppGates.closing, object: nil) }
        KidsTimePage.shared.update()
    }

    /// A grown-up's extra time, from now on and for today only.
    func addTime(minutes: Int) {
        guard let limit else { return }
        var now = today
        now.extra = max(now.seconds - limit * 60, 0) + minutes * 60
        kept = now
        pressed()
        tick(0)
    }

    // MARK: A stop that is owed (BUG 833). The same as on the iPhone.

    private var stopping: Task<Void, Never>?

    /// None of it counts as watched.
    private func owe(_ film: CastTrace) {
        guard film.canTell else { return }
        var now = today
        now.owed = (now.owed ?? []).filter { $0.id != film.id } + [film]
        kept = now
    }

    private func stopOwed() {
        let films = today.owed ?? [], who = me, tv = tv
        guard stopping == nil, !films.isEmpty else { return }
        stopping = Task {
            defer { stopping = nil }
            for film in films {
                let sight = await tv.look(for: film)
                guard who == me else { return }
                var now = today
                guard sight != .silent, now.owed?.contains(where: { $0.isSame(as: film) }) == true else { continue }
                // It stays until the TV itself says that it is off.
                if case .on = sight, isUp { await tv.stop(film); continue }
                now.owed?.removeAll { $0.isSame(as: film) }
                // A grown-up gave more time since: it counts on, like one that Pier lost sight of.
                if case .on = sight, limit != nil, !lost.contains(where: { $0.trace.isSame(as: film) }) { now.behind = (now.behind ?? []) + [LeftCast(film)] }
                kept = now
            }
        }
    }

    /// Another TV was just given something from here. What anybody's stop was meant for is off, and the new film may have the same address.
    /// What it plays from here on is only this person's (BUG 861). The same as on the iPhone.
    func castBegan(by who: String) {
        let before = castBy, sent = sender == who && who == me ? kept.loading : nil
        castBy = who
        sender = nil
        if let last, last.who != who { self.last = nil }
        guard let trace = tv.trace else { return }
        let id = trace.id, whose = who == me ? AppSettings.shared.activeProfile : AppSettings.shared.profiles.first { $0.id == who }
        give(id, to: who, after: before)
        GrownUpFilms.began(trace, isGrownUps: whose?.isKid != true)
        if let sent, sent.trace.id == id, let from = slept(sent) {
            var now = kept
            now.loading = nil
            noAnswer(sent, &now, sleptFrom: from)
            kept = now
        }
    }

    /// From here on that TV is this person's, or nobody's. The notes about other TVs stay. `before`: who had sent the last one. `sent`:
    /// it was only sent so far. What was somebody else's there then rests, and nothing of it counts until that TV itself shows it again
    /// (BUG 871).
    private func give(_ id: String, to who: String?, after before: String?, sent: CastTrace? = nil) {
        let isGrownUps = !AppSettings.shared.activeProfile.isKid
        // Nobody could tell it from the child's own, and a grown-up's film is never stopped.
        func isTheirs(_ film: CastTrace) -> Bool { sent.map { isGrownUps && film.looksLike($0) } ?? true }
        for owner in AppSettings.shared.profiles.map(\.id) {
            guard var now = Self.kept(of: owner), owner != who || sent == nil else { continue }
            let films = owner == who ? [] : letGo(of: id, &now, owner, wasLast: owner == before)
            var all = (now.unheard ?? []).filter { $0.film.trace.id != id }
            if sent != nil {
                all += (now.unheard ?? []).filter { $0.film.trace.id == id && !$0.counts && !isTheirs($0.film.trace) }.map { var one = $0; one.isResting = true; return one }
                for film in films where !isTheirs(film.trace) && !all.contains(where: { $0.film.trace.isSame(as: film.trace) }) {
                    all.append(Unheard(film: film, last: film, day: now.day?.name ?? "", seconds: Double(now.seconds), isResting: true))
                }
            }
            now.unheard = all.isEmpty ? nil : all.suffix(8)
            now.owed?.removeAll { $0.id == id && isTheirs($0) }
            Self.keep(now, of: owner)
        }
    }

    /// Somebody else has that TV now, so nothing of this person's is on it any more. What it had on until then counts first, like when
    /// the TV doesn't say. Returns the films that were not over.
    private func letGo(of id: String, _ now: inout Kept, _ owner: String, wasLast: Bool) -> [LeftCast] {
        let day = Self.today(now), sinceMidnight = Self.sinceMidnight(now)
        // Several TVs at once are the same time.
        var watched = 0.0, films: [LeftCast] = []
        // `already`: what counted since then for another reason.
        func goOn(_ film: LeftCast, already: Double = 0) {
            var film = film
            let away = film.away
            watched = max(watched, LeftCast.today(film.goOn(away), ago: away, sinceMidnight) - already)
            if !film.isOver, !films.contains(where: { $0.trace.isSame(as: film.trace) }) { films.append(film) }
        }
        if let film = now.cast {
            // It may be known how far that got, and only now: the next end is another person's.
            let end = tv.ended.flatMap { wasLast && !$0.isLost && $0.isEnd(of: film) ? $0 : nil }
            if let end { watched = film.ended(at: end.place, unseen: end.unseen, sinceMidnight: sinceMidnight) } else if film.trace.id == id { goOn(film) }
            if end != nil || film.trace.id == id { now.cast = nil }
        }
        if let film = now.loading, film.trace.id == id {
            if GrownUpFilms.claim(film) != .theirs { goOn(film) }
            now.loading = nil
        }
        // The next look would have counted it.
        now.unheard?.filter { $0.counts && $0.last.trace.id == id }.forEach { goOn($0.last, already: max(Double(day.seconds) - ($0.day == day.day?.name ? $0.tried ?? $0.seconds : 0), 0)) }
        now.behind?.filter { $0.trace.id == id }.forEach { goOn($0) }
        now.behind?.removeAll { $0.trace.id == id }
        guard watched >= 1 else { return films }
        // Never more than was left of the day's time.
        let minutes = AppSettings.shared.value(.kidsDailyMinutes, of: owner)
        let open = minutes > 0 ? max(Double(minutes * 60 + day.extra - day.seconds), 0) : watched
        (now.day, now.seconds, now.extra, now.owed) = (day.day, day.seconds + Int(min(watched, open)), day.extra, day.owed)
        return films
    }

    // MARK: A film that another TV is still loading, or never answered (BUG 833, 834)

    /// Whose film is on its way right now.
    private var sender: String?

    /// The Apple TV slept while the other TV was loading. What had been counted before that (BUG 873).
    private var sleptFrom: Double?
    /// Nobody was looking for so long, so the film may have run meanwhile: like after closing Pier.
    private func slept(_ film: LeftCast) -> Double? { sleptFrom ?? (film.away > Self.startTakes ? Double(today.seconds) + rest : nil) }

    func sending(_ news: CastSending, for who: String) {
        switch news {
        case .refused: GrownUpFilms.answered(isRefused: true)
        case .unanswered: GrownUpFilms.answered(isRefused: false)
        default: break
        }
        // Pier itself ended whatever was on there, and nobody's goes on.
        if case .stopped(let id) = news { GrownUpFilms.over(on: id); return give(id, to: nil, after: nil) }
        // The last one who sends decides, also when that TV never answers. Only somebody who is let in.
        if case .loading(let film) = news, who == me, AppGates.isPastGates, !AppSettings.shared.needsChoice {
            if let last, last.who != who { self.last = nil }
            // What this person sent there before is still asked about, until the TV takes this one.
            give(film.id, to: who, after: castBy, sent: film)
            if AppSettings.shared.activeProfile.isKid { GrownUpFilms.childSent(film) } else { GrownUpFilms.sent(film) }
        }
        guard var now = Self.kept(of: who) ?? (who == me ? Kept() : nil) else { return }
        let sent = who == me ? now.loading : nil, isSending = sender == who
        var stays = false
        now.loading = nil
        sender = nil
        defer { if !stays { sleptFrom = nil } }
        switch news {
        case .loading(let film):
            if film.canTell, who == me, limit != nil {
                sender = who
                // The Apple TV slept during the first try: it counts from there (BUG 873).
                if isSending, var first = sent, first.trace.isSame(as: film), let from = slept(first) {
                    first.sentAgain(film)
                    (now.loading, sleptFrom, stays) = (first, from, true)
                } else {
                    now.loading = LeftCast(sent: film, limit: allowance)
                }
            }
        case .unanswered:
            if let sent { noAnswer(sent, &now, sleptFrom: slept(sent)) }
        case .refused, .stopped: break
        }
        Self.keep(now, of: who)
    }

    private func needProof(_ film: LeftCast, _ now: inout Kept) {
        let all = now.unheard ?? [], day = today
        guard !all.contains(where: { $0.film.trace.isSame(as: film.trace) }) else { return }
        var film = film
        film.isInDoubt = true
        now.unheard = (all + [Unheard(film: film, last: film, day: day.day?.name ?? "", seconds: Double(day.seconds) + rest, isResting: true, needsProof: true)]).suffix(8)
    }
    private func noAnswer(_ film: LeftCast, _ now: inout Kept, sleptFrom: Double?) {
        let claim = GrownUpFilms.claim(film)
        guard claim != .theirs else { return needProof(film, &now) }
        var all = now.unheard ?? [], film = film
        film.isInDoubt = claim == .inDoubt ? true : nil
        let day = today, counted = sleptFrom ?? Double(day.seconds) + rest, waits = sleptFrom == nil ? nil : film.away + Self.startTakes
        film.checkNetwork(isStarting: true)
        // Tried again: the TV may have had it since the first time.
        if let i = all.firstIndex(where: { $0.film.trace.isSame(as: film.trace) }) {
            (all[i].last, all[i].tried) = (film, counted)
            (all[i].isResting, all[i].waits, all[i].needsProof, all[i].film.isInDoubt) = (nil, waits, nil, film.isInDoubt)
        } else {
            all.append(Unheard(film: film, last: film, day: day.day?.name ?? "", seconds: counted, waits: waits))
        }
        now.unheard = all.suffix(8)
    }
    /// The Apple TV left its network while the other TV may have been starting the film, so Pier can't hear that it plays: then the
    /// time counts, like after closing Pier. When only that TV is silent it doesn't (BUG 870).
    private func checkNetwork() {
        var now = kept
        guard sender == me && now.loading != nil || now.unheard?.isEmpty == false else { return }
        if sender == me { now.loading?.checkNetwork(isStarting: true) }
        now.unheard = now.unheard?.map { var one = $0; if one.isResting != true { one.last.checkNetwork(isStarting: one.last.away <= Self.startTakes) }; return one }
        kept = now
    }

    /// Pier was closed before it heard how that went: the TV is asked, like about any that Pier lost sight of. When it can't say, the
    /// time counts: a limit must have no way around it (BUG 862).
    private func takeOver() {
        var now = kept
        guard sender != me, var film = now.loading else { return }
        let claim = GrownUpFilms.claim(film)
        if claim == .inDoubt { film.isInDoubt = true }
        let isHere = hasTV && tv.trace?.isSame(as: film.trace) == true
        if isHere || tv.ended.map({ $0.isEnd(of: film) && !$0.isLost }) == true {
            now.loading = nil
        } else if claim == .theirs {
            now.loading = nil
            needProof(film, &now)
        } else {
            let known = (now.behind ?? []) + [now.cast].compactMap { $0 }
            if !known.contains(where: { $0.trace.isSame(as: film.trace) && $0.away <= film.away }) {
                now.behind = known.filter { !$0.trace.isSame(as: film.trace) }
                now.cast = film
            }
            if !isStarting(film) { now.loading = nil }
        }
        kept = now
    }
    /// So long a TV may say that nothing is on, until the first picture.
    private static let startTakes = 45.0
    private func isStarting(_ film: LeftCast) -> Bool { kept.loading.map { $0.trace.isSame(as: film.trace) && $0.away <= Self.startTakes } == true }

    private var hearing: Task<Void, Never>?
    private func askUnheard() {
        guard hearing == nil, limit != nil, let all = kept.unheard, !all.isEmpty else { return }
        // Over by now, whatever became of it.
        let asked = all.filter { $0.counts || $0.last.away < $0.last.longest }
        if asked.count < all.count { kept.unheard = asked }
        guard !asked.isEmpty else { return }
        let who = me, tv = tv
        hearing = Task {
            defer { hearing = nil }
            for one in asked {
                let isCutOff = one.counts && one.last.isCutOff == true, sight = isCutOff ? .silent : await tv.look(for: one.film.trace)
                guard who == me else { return }
                var now = today
                guard var held = now.unheard?.first(where: { $0.film.trace.isSame(as: one.film.trace) }) else { continue }
                var isOn = false, isKnown = false, film = held.counts ? held.last : held.film
                switch sight {
                case .on where held.needsProof == true || film.isInDoubt == true:
                    let whose = GrownUpFilms.whose(held.film, sight)
                    if whose == .theirs || whose == .inDoubt && held.needsProof == true {
                        if held.film.away > Self.startTakes { now.unheard?.removeAll { $0.film.trace.isSame(as: held.film.trace) }; kept = now }
                        continue
                    }
                    (isOn, isKnown) = (true, true)
                case .on: (isOn, isKnown) = (true, true)
                case _ where held.isResting == true: continue
                case _ where !isCutOff && held.waits != nil && (sight == .silent || sight == .gone(at: nil)):
                    if held.last.away <= held.waits ?? 0 { continue }
                    (isOn, isKnown) = (sight == .silent, true)
                case .silent:
                    guard isCutOff else { continue }
                    (isOn, isKnown) = (true, true)
                case .gone(let place):
                    if held.last.away <= Self.startTakes { continue }
                    isKnown = place != nil
                case .failed: break
                }
                if isKnown {
                    let watched = film.settle(sight, away: film.away, sinceMidnight: sinceMidnight)
                    // The time in front of Pier since then has counted already, or on another TV.
                    let since = max(Double(now.seconds) + rest - (held.day == now.day?.name ? (held.counts ? held.tried : nil) ?? held.seconds : 0), 0)
                    rest += max(min(watched - since, allowance - Double(now.seconds) - rest), 0)
                }
                if isOn {
                    now.behind = ((now.behind ?? []) + [now.cast].compactMap { $0 }).filter { !$0.trace.isSame(as: held.film.trace) }
                    now.cast = film
                    // Back in the network within seconds: that TV may still say that nothing is on.
                    if isCutOff, sender != me, now.loading == nil, held.last.away <= Self.startTakes { now.loading = held.last }
                }
                now.unheard?.removeAll { $0.film.trace.isSame(as: held.film.trace) }
                kept = now
                settle()
            }
        }
    }

    // MARK: Another TV

    /// Whose film is on it.
    private(set) var castBy: String?
    /// It plays what this child sent there; a grown-up's film is left alone.
    private var hasTV: Bool { castBy == me && tv.film != nil }

    /// The TVs are being asked what became of their films while nobody looked. Until they answer nothing of that time counts.
    private(set) var isAsking = false
    private var question: Task<Void, Never>?
    /// Counted up to the last call, so only what passed since then is open.
    private var isFollowed = false
    /// What counted already of the time they are asked about.
    private var counted = 0.0

    /// What Pier has no contact with: the last film, unless it is the one that is on now, and those before it.
    private var lost: [LeftCast] {
        let kept = kept
        return ((kept.behind ?? []) + [kept.cast].compactMap { $0 }).filter(isLost)
    }
    private func isLost(_ film: LeftCast) -> Bool { !hasTV || tv.trace?.isSame(as: film.trace) == false }

    /// `passed`: since the last call, nil when that was somebody else's or never. `counted`: what of it counts already.
    private func followTV(passed: Double?, counted: Double) {
        guard limit != nil else { return }
        takeOver()
        if let film = kept.cast, let end = tv.ended, end.isEnd(of: film), !end.isLost, isLost(film) {
            // It is known how that ended.
            if passed == nil { rest += film.ended(at: end.place, unseen: end.unseen, sinceMidnight: sinceMidnight) }
            kept.cast = nil
        }
        if hasTV, let trace = tv.trace {
            if var film = kept.cast, film.trace.isSame(as: trace), passed == nil || isAsking && film.away > 20 {
                // It played on while somebody else was here, or was sent again before the TV had answered.
                let away = film.away
                let watched = isAsking || trace.isLive ? LeftCast.today(film.goOn(away), ago: away, sinceMidnight) : film.ended(at: trace.place, unseen: 0, sinceMidnight: sinceMidnight)
                rest += max(min(watched - counted, allowance - Double(today.seconds) - rest), 0)
            }
            // Another TV may go on with the film before. One that was given the next film has stopped that one, but it may have
            // to say yet what it did while nobody looked.
            let others = lost.filter { isAsking || $0.trace.id != trace.id }
            kept.behind = others.isEmpty ? nil : others
            kept.cast = LeftCast(trace)
        }
        guard !lost.isEmpty else {
            (isFollowed, isAsking) = (hasTV, false)
            return
        }
        if isFollowed, let passed, passed <= 20 {
            // Two TVs at once are the same time, and so is somebody in front of Pier.
            var most = 0.0
            follow { film in
                most = max(most, film.goOn(passed))
                return !film.isOver
            }
            rest += max(most - counted, 0)
        } else {
            if !isAsking { self.counted = 0 }
            (isFollowed, isAsking) = (false, true)
            self.counted += counted
        }
        askTVs()
    }

    /// Changes each of them, and forgets those that `change` says no to.
    private func follow(_ change: (inout LeftCast) -> Bool) {
        var now = kept
        let others = (now.behind ?? []).compactMap { var film = $0; return !isLost(film) || change(&film) ? film : nil }
        now.behind = others.isEmpty ? nil : others
        if var film = now.cast, isLost(film) { now.cast = change(&film) ? film : nil }
        kept = now
    }

    private func askTVs() {
        guard question == nil else { return }
        let films = lost.map(\.trace), who = me, tv = tv
        question = Task {
            var sights: [CastTrace.Sight] = []
            await withTaskGroup(of: (Int, CastTrace.Sight).self) { group in
                for (i, trace) in films.enumerated() { group.addTask { @MainActor in (i, await tv.look(for: trace)) } }
                var told: [Int: CastTrace.Sight] = [:]
                for await (i, sight) in group { told[i] = sight }
                sights = films.indices.map { told[$0] ?? .silent }
            }
            question = nil
            guard who == me else { return isAsking = false }
            let wasAsking = isAsking
            var most = 0.0, on: [CastTrace] = []
            if wasAsking, var film = kept.cast, !isLost(film), let i = films.firstIndex(where: { $0.isSame(as: film.trace) }) {
                // The child sent it there once more before the TV had answered. What it did until then counts all the same.
                most = film.settle(sights[i], away: film.away, sinceMidnight: sinceMidnight)
                kept.cast = film
            }
            follow { film in
                guard let i = films.firstIndex(where: { $0.isSame(as: film.trace) }) else { return true }
                // It was the grown-up's all along. The child's may still be loading.
                if film.isInDoubt == true, GrownUpFilms.whose(film, sights[i]) == .theirs { return isStarting(film) }
                most = max(most, film.settle(sights[i], away: wasAsking ? film.away : 0, sinceMidnight: sinceMidnight))
                switch sights[i] {
                case .on: if film.isInDoubt != true { on.append(film.trace) }
                case .gone: return isStarting(film)
                case .failed: return false
                case .silent: break
                }
                return !film.isOver
            }
            // Never more than was left of the day's time.
            if wasAsking { rest += max(min(most - counted, allowance - Double(today.seconds) - rest), 0) }
            (isAsking, isFollowed, counted) = (false, true, 0)
            settle()
            if isUp {
                follow { film in !on.contains { $0.isSame(as: film.trace) } }
                for trace in on { owe(trace); await tv.stop(trace) }
                stopOwed()
            }
        }
    }

    // MARK: Running

    private var loop: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []

    func start() {
        guard loop == nil else { return }
        tick(0)
        let center = NotificationCenter.default
        func on(_ name: Notification.Name, _ run: @escaping @MainActor (KidsClock, Notification) -> Void) {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                MainActor.assumeIsolated { if let self { run(self, note) } }
            })
        }
        on(UIApplication.didBecomeActiveNotification) { clock, _ in clock.pressed(); clock.beat(isActive: true) }
        on(UIApplication.willResignActiveNotification) { clock, _ in clock.beat(isActive: false) }
        on(.harborProfileChanged) { clock, _ in clock.beat(isActive: UIApplication.shared.applicationState == .active) }
        on(UIFocusSystem.didUpdateNotification) { clock, _ in clock.pressed() }
        on(UIWindow.didBecomeKeyNotification) { _, note in
            guard let window = note.object as? UIWindow else { return }
            if window.gestureRecognizers?.contains(where: { $0 is PressWatcher }) != true { window.addGestureRecognizer(PressWatcher()) }
            KidsTimePage.shared.becameKey(window)
        }
        loop = Task { [weak self] in
            while !Task.isCancelled, let self {
                self.beat(isActive: UIApplication.shared.applicationState == .active)
                try? await Task.sleep(for: .seconds(self.isWaiting || self.isAsking ? 2 : 15))
            }
        }
    }

    /// For the tests, which bring a clock of their own.
    func pause() {
        loop?.cancel()
        loop = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        last = nil
    }
}

/// Sees every button of the remote and takes none.
private final class PressWatcher: UIGestureRecognizer {
    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        allowedPressTypes = [UIPress.PressType.upArrow, .downArrow, .leftArrow, .rightArrow, .select, .menu, .playPause, .pageUp, .pageDown]
            .map { NSNumber(value: $0.rawValue) }
    }
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent) {
        KidsClock.shared.pressed()
        state = .failed
    }
}
