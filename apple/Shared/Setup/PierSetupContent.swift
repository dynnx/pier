import Foundation
import Observation

/// What the new setup shows, the same in both apps: a film in each language, three short subtitle lines in every
/// language, the greetings and the poster wall. Pictures are never bundled: they load at run time by IMDb id, the
/// way Home loads them, and the views draw a calm fallback when they can't.
enum PierSetup {
    struct Film: Identifiable, Hashable {
        let lang: String
        let title: String
        let year: Int
        let minutes: Int
        let imdb: String
        let type: String
        var id: String { lang }

        var still: URL? { URL(string: "https://images.metahub.space/background/medium/\(imdb)/img") }
        /// The colour its fallback glows with while the picture can't load.
        var hue: Double {
            switch lang {
            case "ko": 0.33
            case "ja": 0.58
            case "es": 0.08
            case "fr": 0.02
            case "it": 0.11
            case "de": 0.62
            case "zh": 0.97
            case "pt": 0.14
            default: 0.75
            }
        }
    }

    /// One film per language, each made in that language.
    static let films: [Film] = [
        Film(lang: "ja", title: "Vinland Saga", year: 2019, minutes: 24, imdb: "tt10233448", type: "series"),
        Film(lang: "ko", title: "Parasite", year: 2019, minutes: 132, imdb: "tt6751668", type: "movie"),
        Film(lang: "es", title: "Y tu mamá también", year: 2001, minutes: 106, imdb: "tt0245574", type: "movie"),
        Film(lang: "fr", title: "Amélie", year: 2001, minutes: 122, imdb: "tt0211915", type: "movie"),
        Film(lang: "it", title: "Cinema Paradiso", year: 1988, minutes: 155, imdb: "tt0095765", type: "movie"),
        Film(lang: "de", title: "The Lives of Others", year: 2006, minutes: 137, imdb: "tt0405094", type: "movie"),
        Film(lang: "zh", title: "In the Mood for Love", year: 2000, minutes: 98, imdb: "tt0118694", type: "movie"),
        Film(lang: "pt", title: "I'm Still Here", year: 2024, minutes: 137, imdb: "tt14961016", type: "movie"),
        Film(lang: "en", title: "Lost in Translation", year: 2003, minutes: 102, imdb: "tt0335266", type: "movie"),
    ]

    static func film(_ lang: String) -> Film { films.first { $0.lang == lang } ?? films[0] }
    /// The films in other languages than the viewer's own.
    static func films(apartFrom native: String) -> [Film] { films.filter { $0.lang != native } }

    /// The language's name in the language Pier is shown in.
    static func name(_ code: String) -> String {
        Locale.current.localizedString(forLanguageCode: code)?.localizedCapitalized ?? code
    }

    /// Subling's code for a setup language.
    static func sublingCode(_ lang: String) -> String { lang == "zh" ? "zh-CN" : lang }

    /// The greeting is the language picker. [code, hello, the language's own name]
    static let greetings: [(code: String, hello: String, name: String)] = [
        ("en", "Hello", "English"), ("es", "Hola", "Español"), ("fr", "Bonjour", "Français"), ("de", "Hallo", "Deutsch"),
        ("it", "Ciao", "Italiano"), ("pt", "Olá", "Português"), ("ja", "こんにちは", "日本語"), ("ko", "안녕하세요", "한국어"),
        ("zh", "你好", "简体中文"), ("ru", "Привет", "Русский"), ("tr", "Merhaba", "Türkçe"), ("vi", "Xin chào", "Tiếng Việt"),
        ("hi", "नमस्ते", "हिन्दी"), ("ar", "مرحبا", "العربية"), ("pl", "Cześć", "Polski"), ("id", "Halo", "Indonesia"),
    ]

    // MARK: Subtitle lines

    /// Three short lines, the same three in every language, so the line underneath can always be the viewer's.
    /// "text=meaning=reading" split by " | "; "_" is a space; {kanji|kana} is furigana; no "=" means punctuation.
    private static let lines: [String: (cjk: Bool, ruby: Bool, lines: [String])] = [
        "en": (false, false, [
            "I=the speaker | didn't_think=did not expect | you'd=you would | come_back=return | .",
            "Stay=don't go | a_little_longer=for a bit more time | . | It's=it is | still=even now | early=not late | .",
            "This_time=now, unlike before | , | tell_me=say to me | the_truth=what really happened | .",
        ]),
        "es": (false, false, [
            "No=not | pensé=I thought | que=that | volverías=you would come back | .",
            "Quédate=stay | un_poco_más=a little longer | . | Todavía=still | es=it is | temprano=early | .",
            "Esta_vez=this time | , | dime=tell me | la=the | verdad=truth | .",
        ]),
        "fr": (false, false, [
            "Je=I | ne_pensais_pas=didn't think | que=that | tu=you | reviendrais=would come back | .",
            "Reste=stay | encore_un_peu=a little longer | . | Il_est=it is | encore=still | tôt=early | .",
            "Cette_fois=this time | , | dis-moi=tell me | la=the | vérité=truth | .",
        ]),
        "de": (false, false, [
            "Ich=I | dachte=thought | nicht=not | , | dass=that | du=you | zurückkommst=come back | .",
            "Bleib=stay | noch_ein_bisschen=a little longer | . | Es_ist=it is | noch=still | früh=early | .",
            "Diesmal=this time | sag=tell | mir=me | die=the | Wahrheit=truth | .",
        ]),
        "it": (false, false, [
            "Non=not | pensavo=I thought | che=that | saresti_tornato=you would come back | .",
            "Resta=stay | ancora_un_po'=a little longer | . | È=it is | ancora=still | presto=early | .",
            "Questa_volta=this time | , | dimmi=tell me | la=the | verità=truth | .",
        ]),
        "pt": (false, false, [
            "Não=not | achei=I thought | que=that | você=you | voltaria=would come back | .",
            "Fica=stay | mais_um_pouco=a little longer | . | Ainda=still | é=it is | cedo=early | .",
            "Desta_vez=this time | , | me_diz=tell me | a=the | verdade=truth | .",
        ]),
        "ja": (true, false, [
            "{戻|もど}ってくる=to come back=もどってくる | とは=(quotes a thought) | {思|おも}わなかった=didn't think=おもわなかった | 。",
            "もう{少|すこ}し=a little more=もうすこし | いて=stay | 。 | まだ=still | {早|はや}い=early=はやい | よ=(you know) | 。",
            "{今度|こんど}こそ=this time, for sure=こんどこそ | {本当|ほんとう}の=true=ほんとうの | こと=thing | を=(marks the object) | {言|い}って=tell me=いって | 。",
        ]),
        "ko": (false, false, [
            "네가=you=nega | 돌아올_줄=that you'd come back=doraol jul | 몰랐어=I didn't know=mollasseo | .",
            "조금만_더=just a little more=jogeumman deo | 있어=stay=isseo | . | 아직=still=ajik | 이르잖아=it's early, you know=ireujana | .",
            "이번엔=this time=ibeonen | 진실을=the truth=jinsireul | 말해_줘=tell me=malhae jwo | .",
        ]),
        "zh": (true, true, [
            "我=I=wǒ | 没想到=didn't expect=méi xiǎngdào | 你=you=nǐ | 会=would=huì | 回来=come back=huílái | 。",
            "再=a bit more=zài | 待=stay=dāi | 一会儿=a moment=yíhuìr | 吧=(soft suggestion)=ba | 。 | 还=still=hái | 早=early=zǎo | 呢=(softener)=ne | 。",
            "这次=this time=zhè cì | ， | 告诉=tell=gàosu | 我=me=wǒ | 真相=the truth=zhēnxiàng | 。",
        ]),
    ]

    /// The language a viewer's lines are written in: theirs when there are lines for it, otherwise English.
    static func linesLanguage(_ code: String) -> String { lines[code] != nil ? code : "en" }

    /// A piece of a word drawn with its pronunciation above it (furigana, pinyin), or without.
    struct Piece: Hashable { let base: String; let ruby: String? }

    struct Token: Identifiable, Hashable {
        let id: Int
        let plain: String
        let pieces: [Piece]
        let gloss: String?
        let reading: String?
        /// Space before it when the line is put together.
        let spaced: Bool
        var isWord: Bool { gloss != nil }
    }

    static func tokens(_ lang: String, line: Int) -> [Token] {
        guard let set = lines[linesLanguage(lang)], set.lines.indices.contains(line) else { return [] }
        var out: [Token] = []
        for (index, raw) in set.lines[line].components(separatedBy: " | ").enumerated() {
            let parts = raw.components(separatedBy: "=")
            let text = parts[0].replacingOccurrences(of: "_", with: " ")
            let gloss = parts.count > 1 ? parts[1] : nil
            let reading = parts.count > 2 ? parts[2] : nil
            var pieces = pieces(of: text)
            let plain = pieces.map(\.base).joined()
            if set.ruby, let reading { pieces = [Piece(base: plain, ruby: reading)] }
            let punctuation = gloss == nil && [".", ",", "!", "?", ";", ":"].contains(plain)
            let afterOpener = out.last.map { ["¿", "¡"].contains($0.plain) } ?? false
            out.append(Token(id: index, plain: plain, pieces: pieces, gloss: gloss, reading: reading,
                             spaced: index > 0 && !set.cjk && !punctuation && !afterOpener))
        }
        return out
    }

    /// The whole line as plain text.
    static func line(_ lang: String, _ index: Int) -> String {
        tokens(lang, line: index).map { ($0.spaced ? " " : "") + $0.plain }.joined()
    }

    /// "{戻|もど}ってくる" → 戻 with もど over it, then ってくる.
    private static func pieces(of text: String) -> [Piece] {
        var out: [Piece] = []
        var rest = Substring(text)
        while let open = rest.firstIndex(of: "{"), let bar = rest[open...].firstIndex(of: "|"), let close = rest[bar...].firstIndex(of: "}") {
            if open > rest.startIndex { out.append(Piece(base: String(rest[..<open]), ruby: nil)) }
            out.append(Piece(base: String(rest[rest.index(after: open)..<bar]), ruby: String(rest[rest.index(after: bar)..<close])))
            rest = rest[rest.index(after: close)...]
        }
        if !rest.isEmpty { out.append(Piece(base: String(rest), ruby: nil)) }
        return out
    }

    /// Each line is on screen this long, then a short gap; the three loop.
    static let lineOn = 4.4, lineGap = 0.7
    static var loop: Double { (lineOn + lineGap) * 3 }

    enum WordState: String, CaseIterable, Hashable {
        case new, learning, known
    }

    // MARK: Taste

    /// The poster wall: well-known films and shows, loaded by IMDb id.
    static let wall: [(imdb: String, type: String)] = [
        ("tt15239678", "movie"), ("tt0903747", "series"), ("tt1375666", "movie"), ("tt0468569", "movie"),
        ("tt0111161", "movie"), ("tt21357150", "movie"), ("tt16358384", "series"), ("tt33764258", "movie"),
        ("tt33043892", "series"), ("tt36475261", "series"), ("tt0097958", "movie"), ("tt31038430", "series"),
        ("tt34890576", "movie"), ("tt2056785", "movie"), ("tt21285562", "movie"), ("tt26598805", "series"),
        ("tt37196475", "series"), ("tt45368240", "movie"), ("tt38973703", "movie"), ("tt31614143", "series"),
    ]
    /// What VoiceOver calls the posters.
    static let wallNames: [String: String] = [
        "tt34890576": "Clayface",
        "tt36475261": "Pride and Prejudice",
        "tt1375666": "Inception",
        "tt16358384": "Tulsa King",
        "tt37196475": "Frisco King",
        "tt21285562": "The Dog Stars",
        "tt21357150": "Avengers: Doomsday",
        "tt31038430": "The Hunting Wives",
        "tt0903747": "Breaking Bad",
        "tt2056785": "Wildwood",
        "tt26598805": "Nocturne",
        "tt0097958": "National Lampoon's Christmas Vacation",
        "tt33043892": "Dexter: Resurrection",
        "tt15239678": "Dune: Part Two",
        "tt38973703": "En nombre de otro",
        "tt45368240": "You Can See Everything",
        "tt0468569": "The Dark Knight",
        "tt0111161": "The Shawshank Redemption",
        "tt33764258": "The Odyssey",
        "tt31614143": "The Murder of JonBenét Ramsey",
    ]
    static func poster(_ imdb: String) -> URL? { URL(string: "https://images.metahub.space/poster/medium/\(imdb)/img") }
    static func wallType(_ imdb: String) -> String { wall.first { $0.imdb == imdb }?.type ?? "movie" }

    /// The titles picked on the wall, for "Because you loved these". Kept on this device.
    static var loved: [String] {
        get { UserDefaults.standard.stringArray(forKey: lovedKey) ?? [] }
        set { UserDefaults.standard.set(Array(newValue.prefix(5)), forKey: lovedKey) }
    }
    private static let lovedKey = "pier.setup.loved"

    /// Puts recommendations from several loved titles together: each title once, none of the loved ones, in turn
    /// from each source so one title doesn't fill the row.
    static func merged<T>(_ lists: [[T]], id: (T) -> String, leavingOut: Set<String>, limit: Int = 20) -> [T] {
        var seen = leavingOut
        var out: [T] = []
        let longest = lists.map(\.count).max() ?? 0
        for index in 0..<longest {
            for list in lists where index < list.count {
                let item = list[index]
                guard seen.insert(id(item)).inserted else { continue }
                out.append(item)
                if out.count == limit { return out }
            }
        }
        return out
    }
}

/// The choices made during setup, shared by its steps and the film on screen.
@Observable @MainActor
final class PierSetupState {
    /// The greeting picked: the viewer's language.
    var greeting: String
    var film: String
    var learn = false
    /// What the viewer had before the welcome, so finishing it only writes what they changed:
    /// someone who set up an older Pier and taps through keeps their subtitles and Subling.
    var learnBefore = false
    var greetingBefore = ""
    func keep(learning: Bool) { learn = learning; learnBefore = learning; greetingBefore = greeting }
    var learnChanged: Bool { learn != learnBefore }
    var greetingChanged: Bool { greeting != greetingBefore }
    var states: [String: PierSetup.WordState] = [:]
    var saved: Set<String> = []
    /// Seconds into the three-line loop.
    var clock: Double = 0
    /// The word whose card is open: line and token. The film waits while it is.
    var card: (line: Int, token: Int)?
    var loved: [String] = PierSetup.loved
    /// Bumped when the "Japanese, English underneath" note should show.
    var chip = 0

    init() {
        let device = Locale.current.language.languageCode?.identifier ?? "en"
        greeting = PierSetup.greetings.contains { $0.code == device } ? device : "en"
        film = PierSetup.films(apartFrom: PierSetup.linesLanguage(device)).first?.lang ?? "ja"
    }

    /// The language of the line underneath.
    var native: String { PierSetup.linesLanguage(greeting) }
    var current: PierSetup.Film { PierSetup.film(film) }
    var films: [PierSetup.Film] { PierSetup.films(apartFrom: native) }

    func pick(greeting code: String) {
        greeting = code
        if film == native { film = films.first?.lang ?? "ja" }
    }

    func pick(film lang: String) {
        guard lang != film else { return }
        card = nil
        film = lang
        clock = 0
        if learn { chip += 1 }
    }

    func toggleLearning() {
        card = nil
        learn.toggle()
        if learn { chip += 1 }
    }

    /// A word has the remote's focus (Apple TV): the film waits while the viewer reads.
    var hovering = false
    var playing: Bool { card == nil && !hovering }

    func tick(_ seconds: Double) {
        if playing { clock = (clock + seconds).truncatingRemainder(dividingBy: PierSetup.loop) }
    }

    /// The line on screen now, or nil in the gap between lines.
    var shownLine: Int? {
        let slot = Int(clock / (PierSetup.lineOn + PierSetup.lineGap))
        return clock - Double(slot) * (PierSetup.lineOn + PierSetup.lineGap) < PierSetup.lineOn ? min(slot, 2) : nil
    }

    /// Where the film is, in seconds, for the progress bar.
    var position: Double { Double(current.minutes * 60) * 0.38 + clock }
    var length: Double { Double(current.minutes * 60) }

    private func key(_ plain: String) -> String { "\(film):\(plain)" }

    /// How well a word is known; new words start as a mix, the way a real viewer's would.
    func state(of token: PierSetup.Token, wordIndex: Int) -> PierSetup.WordState {
        states[key(token.plain)] ?? [.new, .known, .learning, .known, .new][wordIndex % 5]
    }

    func set(_ state: PierSetup.WordState, for token: PierSetup.Token) { states[key(token.plain)] = state }
    func isSaved(_ token: PierSetup.Token) -> Bool { saved.contains(key(token.plain)) }
    func save(_ token: PierSetup.Token, wordIndex: Int) {
        saved.insert(key(token.plain))
        if state(of: token, wordIndex: wordIndex) == .new { set(.learning, for: token) }
    }

    /// The word to show on the phone's card in the sync picture: one that was saved, or a word of the first line.
    var cardWord: PierSetup.Token? {
        let words = (0..<3).flatMap { PierSetup.tokens(film, line: $0) }.filter(\.isWord)
        return words.first { saved.contains(key($0.plain)) } ?? words.dropFirst(4).first ?? words.first
    }

    func love(_ imdb: String) {
        if let at = loved.firstIndex(of: imdb) { loved.remove(at: at) } else {
            if loved.count >= 5 { loved.removeFirst() }
            loved.append(imdb)
        }
    }

    /// The word count of a token in its line, as the colours count them.
    static func wordIndex(_ tokens: [PierSetup.Token], _ token: PierSetup.Token) -> Int {
        tokens.prefix { $0.id != token.id }.filter(\.isWord).count
    }
}
