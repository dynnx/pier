import CoreGraphics
import Foundation

// The welcome page without its looks: which picture it shows, its words in every language, where things stand on it, and
// what "How do you want to watch?" saves. The same rules as the computers' welcome.ts, night-layout.ts and watch.ts.

/// The pier from above by day, "Hello" over the dark water by night.
enum WelcomeTime: Equatable {
    case day, night

    /// Day from seven in the morning until seven in the evening, by the device's clock.
    init(hour: Int) { self = (7 ..< 19).contains(hour) ? .day : .night }
    init(_ date: Date, calendar: Calendar = .current) { self.init(hour: calendar.component(.hour, from: date)) }
}

/// What Pier opens with. Setup is for a new viewer only: who has set Pier up never sees it by itself again, and a child never at all.
enum FirstPage: Equatable {
    case kids, app, setup
    static func of(isKid: Bool, hasOnboarded: Bool) -> FirstPage { isKid ? .kids : hasOnboarded ? .app : .setup }
}

/// What the page says, in the language that is picked on it.
struct WelcomeWords: Equatable {
    let goOn: String, all: String, skip: String
    let question: String, just: String, learn: String
    /// "{language}" is the language to learn.
    let with: String
    let toLearn: String, back: String

    func with(_ language: String) -> String { with.replacingOccurrences(of: "{language}", with: language) }

    static func of(_ code: String) -> WelcomeWords { table[code] ?? table["en"]! }

    private static let table: [String: WelcomeWords] = [
        "en": .init(goOn: "Continue in English", all: "All languages", skip: "Skip setup", question: "How do you want to watch?", just: "Just watch", learn: "I'm learning a language", with: "Continue with {language}", toLearn: "Language to learn", back: "Back"),
        "ar": .init(goOn: "المتابعة بالعربية", all: "كل اللغات", skip: "تخطّي الإعداد", question: "كيف تريد أن تشاهد؟", just: "المشاهدة فقط", learn: "أتعلم لغة", with: "المتابعة مع {language}", toLearn: "لغة التعلم", back: "رجوع"),
        "de": .init(goOn: "Weiter auf Deutsch", all: "Alle Sprachen", skip: "Einrichtung überspringen", question: "Wie möchtest du schauen?", just: "Einfach schauen", learn: "Ich lerne eine Sprache", with: "Weiter mit {language}", toLearn: "Sprache zum Lernen", back: "Zurück"),
        "es": .init(goOn: "Continuar en español", all: "Todos los idiomas", skip: "Omitir configuración", question: "¿Cómo quieres verlo?", just: "Solo ver", learn: "Estoy aprendiendo un idioma", with: "Continuar con {language}", toLearn: "Idioma que aprendes", back: "Atrás"),
        "fr": .init(goOn: "Continuer en français", all: "Toutes les langues", skip: "Ignorer la configuration", question: "Comment voulez-vous regarder ?", just: "Juste regarder", learn: "J'apprends une langue", with: "Continuer : {language}", toLearn: "Langue à apprendre", back: "Retour"),
        "hi": .init(goOn: "हिन्दी में जारी रखें", all: "सभी भाषाएँ", skip: "सेटअप स्किप करें", question: "आप कैसे देखना चाहते हैं?", just: "बस देखें", learn: "मैं भाषा सीख रहा/रही हूँ", with: "{language} के साथ आगे बढ़ें", toLearn: "सीखने की भाषा", back: "वापस"),
        "id": .init(goOn: "Lanjutkan dalam Bahasa Indonesia", all: "Semua bahasa", skip: "Lewati penyiapan", question: "Kamu mau menonton bagaimana?", just: "Tonton saja", learn: "Aku sedang belajar bahasa", with: "Lanjutkan dengan bahasa {language}", toLearn: "Bahasa yang dipelajari", back: "Kembali"),
        "it": .init(goOn: "Continua in italiano", all: "Tutte le lingue", skip: "Salta la configurazione", question: "Come vuoi guardare?", just: "Solo guardare", learn: "Sto imparando una lingua", with: "Continua: {language}", toLearn: "Lingua da imparare", back: "Indietro"),
        "ja": .init(goOn: "日本語で続ける", all: "すべての言語", skip: "設定をスキップ", question: "どうやって観ますか？", just: "そのまま観る", learn: "言語を学んでいます", with: "{language}を学ぶ", toLearn: "学ぶ言語", back: "戻る"),
        "ko": .init(goOn: "한국어로 계속", all: "모든 언어", skip: "설정 건너뛰기", question: "어떻게 볼까요?", just: "그냥 보기", learn: "언어를 배우고 있어요", with: "{language} 배우기", toLearn: "배울 언어", back: "뒤로"),
        "pl": .init(goOn: "Kontynuuj po polsku", all: "Wszystkie języki", skip: "Pomiń konfigurację", question: "Jak chcesz oglądać?", just: "Po prostu oglądaj", learn: "Uczę się języka", with: "Dalej: {language}", toLearn: "Język do nauki", back: "Wstecz"),
        "pt": .init(goOn: "Continuar em português", all: "Todos os idiomas", skip: "Pular configuração", question: "Como você quer assistir?", just: "Só assistir", learn: "Estou aprendendo um idioma", with: "Continuar com {language}", toLearn: "Idioma para aprender", back: "Voltar"),
        "ru": .init(goOn: "Продолжить на русском", all: "Все языки", skip: "Пропустить настройку", question: "Как вы хотите смотреть?", just: "Просто смотреть", learn: "Я учу язык", with: "Продолжить: {language}", toLearn: "Язык для изучения", back: "Назад"),
        "tr": .init(goOn: "Türkçe devam et", all: "Tüm diller", skip: "Kurulumu atla", question: "Nasıl izlemek istersin?", just: "Sadece izle", learn: "Bir dil öğreniyorum", with: "{language} ile devam et", toLearn: "Öğrenilecek dil", back: "Geri"),
        "vi": .init(goOn: "Tiếp tục bằng tiếng Việt", all: "Tất cả ngôn ngữ", skip: "Bỏ qua thiết lập", question: "Bạn muốn xem thế nào?", just: "Chỉ xem thôi", learn: "Tôi đang học ngôn ngữ", with: "Tiếp tục với {language}", toLearn: "Ngôn ngữ muốn học", back: "Quay lại"),
        "zh": .init(goOn: "用简体中文继续", all: "所有语言", skip: "跳过设置", question: "你想怎么看？", just: "直接观看", learn: "我在学一门语言", with: "继续，学{language}", toLearn: "要学的语言", back: "返回"),
    ]
}

enum Welcome {
    /// The languages of the row, in its order.
    static let order = ["en", "es", "fr", "de", "pt", "it", "pl", "tr", "ru", "ar", "hi", "ja", "zh", "ko", "vi", "id"]

    static func hello(_ code: String) -> String { PierSetup.greetings.first { $0.code == code }?.hello ?? "Hello" }
    static func nativeName(_ code: String) -> String { code == "id" ? "Bahasa Indonesia" : PierSetup.greetings.first { $0.code == code }?.name ?? code }
    /// The language's name in another one, as it stands in a sentence or, `alone`, on its own.
    static func name(_ code: String, in ui: String, alone: Bool = false) -> String {
        let locale = Locale(identifier: ui)
        guard let name = locale.localizedString(forLanguageCode: code), !name.isEmpty else { return code }
        if ui == "vi", !alone { return name.prefix(1).lowercased() + name.dropFirst() }
        return alone ? name.prefix(1).uppercased(with: locale) + name.dropFirst() : name
    }
    static func isRightToLeft(_ code: String) -> Bool { code == "ar" }
    /// Letters the page's own typeface has not got, or that need more room above and below.
    static func isTallScript(_ code: String) -> Bool { ["hi", "ar", "ja", "zh", "ko"].contains(code) }
    static func hasOwnFont(_ code: String) -> Bool { !["vi", "ru", "hi", "ar", "ja", "zh", "ko"].contains(code) }

    /// The first language: what was chosen before, else the first one the device speaks that Pier has.
    static func start(saved: String?, device: [String]) -> String {
        func known(_ code: String) -> String? { let c = String(code.lowercased().prefix { $0 != "-" && $0 != "_" }); return order.contains(c) ? c : nil }
        return saved.flatMap(known) ?? device.lazy.compactMap(known).first ?? "en"
    }

    /// The row begins with the picked language by day, and has it in the middle by night.
    static func row(_ codes: [String], picked: String, centered: Bool) -> [String] {
        guard let at = codes.firstIndex(of: picked), !codes.isEmpty else { return codes }
        let before = centered ? (codes.count + 1) / 2 - 1 : 0
        return codes.indices.map { codes[(at + $0 - before + codes.count) % codes.count] }
    }

    // MARK: Night

    /// Where the word, the pier and the lamps stand at night. The baked picture was drawn with the same numbers.
    struct Night: Equatable {
        /// One unit of the drawing in points; the pier is 40 of them away.
        var unit: CGFloat, font: CGFloat
        var horizon: CGFloat, deck: CGFloat, baseline: CGFloat, water: CGFloat
        var pierStart: CGFloat
        var lamps: [CGFloat]
    }

    /// `wide`: how wide the word is for a letter size of 1.
    static func night(_ size: CGSize, wide: CGFloat, tallScript: Bool) -> Night {
        let w = max(size.width, 1), h = max(size.height, 1), narrow = w / h < 0.8, unit = 1.7 / 40 * h
        let font = min((narrow ? 0.15 : 0.262) * h * (tallScript ? 0.8 : 1), (narrow ? 0.8 : 0.62) * w / max(wide, 0.1))
        let horizon = h * (0.5 - (narrow ? 0.1 : 0.075)), deck = horizon - (1.62 - 1.35) * unit, half = wide * font / 2
        let first = w / 2 + half + 3.2 * unit
        return Night(unit: unit, font: font, horizon: horizon, deck: deck, baseline: deck - 0.24 * font, water: horizon + 1.35 * unit,
                     pierStart: w / 2 - half - 1.7 * unit, lamps: (0 ..< 9).map { first + CGFloat($0) * 5.4 * unit }.filter { $0 < w + unit })
    }

    /// Hello by day: large, and beside the boat unless the page is upright.
    static func dayWordSize(_ size: CGSize, wide: CGFloat) -> CGFloat {
        let largest = min(196, 0.13 * size.width, 0.3 * size.height)
        // On an upright phone the word may run over the pier, but not off the page.
        return size.width / max(size.height, 1) < 1.2 ? min(max(largest, 0.2 * size.width), (size.width - 48) / max(wide, 0.1)) : min(largest, besideBoat(size, wide: wide))
    }
    private static func besideBoat(_ size: CGSize, wide: CGFloat) -> CGFloat { (size.width - (size.height < 960 ? 0.655 : 0.551) * size.height - 110) / max(wide, 0.1) }

    /// The question as large as fits on one line, and by day beside the boat.
    static func questionSize(_ size: CGSize, wide: CGFloat, time: WelcomeTime = .night) -> CGFloat {
        let room = (size.width <= 700 ? 0.86 : 0.8) * size.width / max(wide, 0.1)
        let fits = time == .day && size.width / max(size.height, 1) >= 1.2 ? min(room, besideBoat(size, wide: wide)) : room
        return max(20, min(68, 0.09 * size.height, fits))
    }

    // MARK: How do you want to watch?

    /// Subling's code as one of the languages of the row.
    static func film(ofSubling code: String) -> String? {
        let short = String(code.lowercased().prefix { $0 != "-" })
        return PierSetup.films.contains { $0.lang == short } ? short : nil
    }

    /// The languages to learn: all of the row's but the viewer's own, and first the one already learned when it isn't one of them.
    static func toLearn(ui: String, learned: String?) -> [String] {
        let own = PierSetup.films.map(\.lang).sorted { (order.firstIndex(of: $0) ?? 99) < (order.firstIndex(of: $1) ?? 99) }.filter { $0 != ui }
        guard let learned, !learned.isEmpty, film(ofSubling: learned) == nil, learned.lowercased().prefix(while: { $0 != "-" }) != ui else { return own }
        return [learned] + own
    }

    /// The language learned until now, else Japanese, and English for somebody who reads Japanese.
    static func guess(ui: String, learned: String?) -> String {
        if let learned, !learned.isEmpty {
            if let film = film(ofSubling: learned) { if film != ui { return film } } else if toLearn(ui: ui, learned: learned).first == learned { return learned }
        }
        return ui == "ja" ? "en" : "ja"
    }

    enum Subling: Equatable { case keep, off, on(target: String, native: String) }

    /// What finishing the setup does to Subling. Whoever goes on without choosing anything else keeps all they had.
    static func subling(learning: Bool, language: String, wasOn: Bool, learned: String, greetingChanged: Bool, native: String) -> Subling {
        guard learning else { return wasOn ? .off : .keep }
        let target = PierSetup.sublingCode(language), own = PierSetup.sublingCode(native)
        let stays = wasOn && !learned.isEmpty && (language == learned || film(ofSubling: learned) == language)
        if stays { return greetingChanged ? .on(target: learned, native: own) : .keep }
        return .on(target: target, native: own)
    }

    /// The second half of a double tap does not count: the button only just became that one.
    static func counts(tap: TimeInterval, after turned: TimeInterval?) -> Bool { turned.map { tap - $0 > 0.35 } ?? true }
}
