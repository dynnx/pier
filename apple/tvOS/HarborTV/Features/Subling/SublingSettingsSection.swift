import SwiftUI

/// Subling's part of Settings, Subtitles: the master switch, languages, and the saved words and cards.
struct SublingSettingsSection: View {
    struct Counts: Decodable {
        struct Deck: Decodable, Identifiable { var lang: String; var name: String; var total: Int; var due: Int; var id: String { lang } }
        var learning: Int
        var known: Int
        var decks: [Deck]
    }

    @State private var settings = AppSettings.shared
    @State private var sync = SublingSync.shared
    @State private var languages: [SublingLanguage] = []
    @State private var counts: Counts?
    @State private var reviewing: Counts.Deck?
    @State private var browsing = false
    @State private var list: SublingListView.Kind?
    @State private var problem: String?

    var body: some View {
        SettingsStack(spacing: 14) {
            SettingsHeading("Language learning")
            ToggleRow(symbol: "character.book.closed", title: "Subling", detail: "Learn a language from subtitles: every word can be looked up and saved while you watch",
                      isOn: settings.binding(.sublingAvailable))
            ToggleRow(symbol: "waveform", title: "Keep subtitles in step with the sound", detail: "Now and then the Apple TV listens and moves the lines so they come with the words, drift included",
                      isOn: settings.binding(.sublingSoundMatch))
            if settings[.sublingAvailable] {
                SettingsHeading("Your languages")
                SettingsLinkRow(symbol: "graduationcap", title: "Learning", detail: "Saved pairs of languages, the same on all your devices",
                                value: SublingPresetsScreen.label(current, languages)) {
                    Route(id: "subling-presets") { SublingPresetsScreen(languages: languages) }
                }

                SettingsHeading("On the picture")
                ToggleRow(symbol: "text.bubble", title: "Translation under the line", isOn: settings.binding(.sublingTranslation))
                PickerRow(symbol: "text.below.photo", title: "Meanings under words", options: SublingMeanings.allCases, selection: settings.binding(.sublingMeanings)) { $0.label }
                ToggleRow(symbol: "textformat.superscript", title: "Furigana and pinyin", detail: "How to read Japanese and Chinese words, above them", isOn: settings.binding(.sublingReadings))
                ToggleRow(symbol: "underline", title: "Underline words", detail: "Blue for new words, amber for the ones you are learning", isOn: settings.binding(.sublingUnderlines))

                SettingsHeading("Words and cards")
                if let counts {
                    SettingsInfoRow(symbol: "textformat.abc", title: "\(name(settings[.sublingTarget])) words", value: "\(counts.known) known · \(counts.learning) learning")
                    ForEach(counts.decks) { deck in
                        SettingsActionRow(symbol: "rectangle.on.rectangle.angled", title: "Review \(deck.name) cards", value: deck.due > 0 ? "\(deck.due) due" : "Done for today") {
                            if deck.due > 0 { reviewing = deck }
                        }
                    }
                    if !counts.decks.isEmpty {
                        SettingsActionRow(symbol: "list.bullet.rectangle", title: "Saved cards", value: "\(counts.decks.reduce(0) { $0 + $1.total })") { browsing = true }
                    }
                }
                SettingsActionRow(symbol: "clock.arrow.circlepath", title: "Words you looked up", value: "") { list = .history }
                SettingsActionRow(symbol: "bookmark", title: "Lines you kept", value: "") { list = .bookmarks }
                if let problem { SettingsNote(problem) }

                SettingsHeading("Sync")
                SublingSyncPanel(sync: sync)
                SettingsNote("Lines and words are sent to Google Translate, Microsoft Translator or MyMemory to be translated, and words are looked up in Wiktionary, Tatoeba and Jisho. Google speaks them, and word lists come from GitHub.")
            }
            Color.clear.frame(height: 1)
                .onChange(of: sync.status?.lastSync) { reload() }
                .task(id: "\(settings[.sublingAvailable])\(settings[.sublingTarget])\(settings[.sublingNative])\(settings.activeProfileID)") { await load() }
                .fullScreenCover(item: $reviewing, onDismiss: reload) { SublingReviewView(deck: $0) }
                .fullScreenCover(item: $list) { SublingListView(kind: $0) }
                .fullScreenCover(isPresented: $browsing, onDismiss: reload) { SublingCardsView() }
                .settingsBlock()
        }
    }

    private func name(_ code: String) -> String { languages.first { $0.code == code }?.name ?? code }
    private var current: SublingPreset { SublingPreset(target: settings[.sublingTarget], native: settings[.sublingNative]) }

    private func reload() { Task { await load() } }

    private func load() async {
        guard settings[.sublingAvailable] else { return }
        do {
            if languages.isEmpty {
                let all: [SublingLanguage] = try await SublingEngine.shared.call("langs")
                languages = all.sorted { $0.name < $1.name }
            }
            try await sync.agreeOnLanguages()
            counts = try await SublingEngine.shared.call("counts", ["lang": settings[.sublingTarget]])
            problem = nil
        } catch is CancellationError {
        } catch {
            problem = error.plainMessage
        }
    }
}

/// Busuu-style pairs: pick "Japanese from English" and both languages change together, on every device.
/// Lists are pushed screens, not menus: a menu of a hundred languages can't be steered with the iPhone's Remote app.
struct SublingPresetsScreen: View {
    let languages: [SublingLanguage]
    @State private var settings = AppSettings.shared
    @State private var draftTarget = ""
    @State private var draftNative = ""
    @FocusState private var focus: SublingPreset?

    static func name(_ code: String, _ languages: [SublingLanguage]) -> String {
        languages.first { $0.code == code }?.name ?? Locale.current.localizedString(forIdentifier: code) ?? code
    }

    static func label(_ pair: SublingPreset, _ languages: [SublingLanguage]) -> String {
        "\(name(pair.target, languages)) from \(name(pair.native, languages))"
    }

    /// The saved pairs, with the one in use first if it was never saved.
    static func pairs(_ settings: AppSettings) -> [SublingPreset] {
        let current = SublingPreset(target: settings[.sublingTarget], native: settings[.sublingNative])
        let saved = settings[.sublingPresets]
        return saved.contains(current) ? saved : [current] + saved
    }

    /// Uses a pair: both languages at once, and it is saved so the other devices have it too.
    static func use(_ pair: SublingPreset, _ settings: AppSettings) {
        let sync = SublingSync.shared
        sync.languagesChosen()
        let saved = pairs(settings)
        if settings[.sublingPresets] != saved { settings[.sublingPresets] = saved }
        if !saved.contains(pair) { settings[.sublingPresets] = saved + [pair] }
        if settings[.sublingTarget] != pair.target { settings[.sublingTarget] = pair.target }
        if settings[.sublingNative] != pair.native { settings[.sublingNative] = pair.native }
        Task { try? await sync.agreeOnLanguages() }
    }

    /// Pairs for one press, for someone who has made none of their own yet: the same ones in the same order as on the Mac.
    static func readyMade(native: String, yours: [SublingPreset]) -> [SublingPreset] {
        guard yours.count <= 1 else { return [] }
        return Array(["es", "fr", "de", "it", "ja", "ko", "en", "pt", "zh-CN"].map { SublingPreset(target: $0, native: native) }
            .filter { $0.target != native && !yours.contains($0) }.prefix(6))
    }

    private var current: SublingPreset { SublingPreset(target: settings[.sublingTarget], native: settings[.sublingNative]) }
    private var options: [SettingsOption] {
        languages.map { SettingsOption(id: $0.code, name: $0.name, detail: $0.native == $0.name ? nil : $0.native) }
    }

    var body: some View {
        SettingsPage(title: "Learning", subtitle: "Pick a pair to switch both languages at once. Hold a pair to remove it.") {
            SettingsStack(spacing: 14) {
                SettingsHeading("Your pairs")
                ForEach(Self.pairs(settings), id: \.self) { pair in
                    Button { Self.use(pair, settings) } label: {
                        ListRowLabel(title: Self.label(pair, languages), checked: pair == current)
                    }
                    .buttonStyle(ListRowButtonStyle(selected: pair == current))
                    .focused($focus, equals: pair)
                    .contextMenu {
                        if pair != current {
                            Button("Remove", role: .destructive) { settings[.sublingPresets].removeAll { $0 == pair } }
                        }
                    }
                }

                let ready = Self.readyMade(native: current.native, yours: Self.pairs(settings))
                if !ready.isEmpty {
                    SettingsHeading("Ready-made pairs")
                    ForEach(ready, id: \.self) { pair in
                        SettingsActionRow(symbol: "plus", title: Self.label(pair, languages)) {
                            Self.use(pair, settings)
                            focus = pair
                        }
                    }
                }

                SettingsHeading("Add a pair")
                SettingsLinkRow(symbol: "graduationcap", title: "I'm learning", value: Self.name(draftTarget, languages)) {
                    SettingsChoiceScreen.route(id: "subling-new-target", title: "I'm learning", options: options, selection: $draftTarget)
                }
                SettingsLinkRow(symbol: "person", title: "I speak", value: Self.name(draftNative, languages)) {
                    SettingsChoiceScreen.route(id: "subling-new-native", title: "I speak", options: options, selection: $draftNative)
                }
                if Self.pairs(settings).contains(SublingPreset(target: draftTarget, native: draftNative)) {
                } else if draftTarget == draftNative {
                    SettingsNote("Pick two different languages.")
                } else {
                    SettingsActionRow(symbol: "plus", title: "Add and use \(Self.label(SublingPreset(target: draftTarget, native: draftNative), languages))") {
                        Self.use(SublingPreset(target: draftTarget, native: draftNative), settings)
                        focus = current
                    }
                }
            }
        }
        .defaultFocus($focus, current)
        .onAppear {
            if draftTarget.isEmpty { draftTarget = settings[.sublingTarget] }
            if draftNative.isEmpty { draftNative = settings[.sublingNative] }
        }
    }
}

struct SublingSavedCard: Decodable, Identifiable {
    var id: String
    var lang: String
    var word: String
    var reading: String
    var sentence: String
    var sentenceTranslation: String
    var wordTranslation: String
    var definition: String
    var title: String
}

/// Reviewing saved cards: the line with its word, then the answer and how well it went.
struct SublingReviewView: View {
    struct Turn: Decodable { var card: SublingSavedCard?; var left: Int; var buttons: [String] }

    let deck: SublingSettingsSection.Counts.Deck
    @State private var turn: Turn?
    @State private var revealed = false
    @State private var busy = false
    @State private var problem: String?
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    /// The answer's "Good", and the button that reveals it.
    private enum Target { case reveal, good }
    @FocusState private var target: Target?

    var body: some View {
        ZStack {
            theme.background
            if let card = turn?.card {
                VStack(spacing: 34) {
                    Text("\(deck.name) · \(turn?.left ?? 0) left").font(.harborLabel).foregroundStyle(theme.inkMuted)
                    Spacer(minLength: 0)
                    Text(marked(card)).font(.system(size: Studio.on ? 54 : 58, weight: .semibold)).foregroundStyle(theme.ink).multilineTextAlignment(.center).lineLimit(4)
                    VStack(spacing: 18) {
                        Text([card.word, card.reading].filter { !$0.isEmpty }.joined(separator: "  ·  ")).font(.harborRowTitle).foregroundStyle(theme.inkMuted)
                        Text(card.wordTranslation).font(.harborTitle).foregroundStyle(Studio.on ? theme.ink : theme.accent)
                        Text(card.sentenceTranslation).font(.harborRowTitle).foregroundStyle(theme.ink)
                        Text(card.definition).font(.harborBody).foregroundStyle(theme.inkMuted).lineLimit(3)
                        Text(card.title).font(.harborCaption).foregroundStyle(Studio.on ? theme.inkMuted : theme.inkSubtle)
                    }
                    .multilineTextAlignment(.center)
                    .opacity(revealed ? 1 : 0)
                    Spacer(minLength: 0)
                    HStack(spacing: 26) {
                        if revealed {
                            ForEach(Array(["Again", "Hard", "Good", "Easy"].enumerated()), id: \.offset) { index, label in
                                Button { grade(card, index + 1) } label: {
                                    VStack(spacing: 2) {
                                        Text(label)
                                        if let wait = turn?.buttons, wait.indices.contains(index) { Text(wait[index]).font(.harborTiny).opacity(0.7) }
                                    }
                                    .frame(minWidth: 130)
                                }
                                .buttonStyle(HarborButtonStyle(index == 2 ? .primary : .secondary))
                                .focused($target, equals: index == 2 ? .good : nil)
                            }
                        } else {
                            Button("Show the answer") { revealed = true }.buttonStyle(HarborButtonStyle(.primary)).focused($target, equals: .reveal)
                        }
                        Button { SublingVoice.shared.say(card.sentence.isEmpty ? card.word : card.sentence, lang: card.lang) } label: { Image(systemName: "speaker.wave.2") }
                            .accessibilityLabel("Hear it")
                            .buttonStyle(HarborButtonStyle(.secondary))
                    }
                }
                .padding(80)
            } else if turn != nil || problem != nil, Studio.on {
                StudioEmpty(title: problem ?? "Done for today", actionTitle: "Close") { dismiss() }
            } else if turn != nil || problem != nil {
                VStack(spacing: 30) {
                    Text(problem ?? "Done for today").font(.harborTitle).foregroundStyle(theme.ink)
                    Button("Close") { dismiss() }.buttonStyle(HarborButtonStyle(.primary))
                }
            } else {
                ProgressView()
            }
        }
        .onChange(of: revealed) { _, revealed in focus(revealed ? .good : .reveal) }
        .task { await next() }
    }

    /// The button that had focus is gone by now, and its successor is only there on the next turn.
    private func focus(_ next: Target) { Task { target = next } }

    private func marked(_ card: SublingSavedCard) -> AttributedString {
        var text = AttributedString(card.sentence.isEmpty ? card.word : card.sentence)
        if let range = text.range(of: card.word, options: .caseInsensitive) {
            if Studio.on { text[range].underlineStyle = .single } else { text[range].foregroundColor = theme.accent }
        }
        return text
    }

    private func next() async {
        do {
            turn = try await SublingEngine.shared.call("next", ["lang": deck.lang])
            revealed = false
        } catch { problem = error.plainMessage; turn = nil }
        busy = false
    }

    private func grade(_ card: SublingSavedCard, _ grade: Int) {
        struct Graded: Decodable {}
        guard !busy else { return }
        busy = true
        Task {
            do {
                let _: Graded = try await SublingEngine.shared.call("cards.grade", ["id": card.id, "grade": grade])
                await next()
            } catch { problem = error.plainMessage; turn = nil; busy = false }
        }
    }
}

/// Every saved card, newest first. Clicking one asks before removing it.
struct SublingCardsView: View {
    @State private var cards: [SublingSavedCard]?
    @State private var removing: SublingSavedCard?
    @State private var problem: String?
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            theme.background
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    Text("Saved cards").font(.harborTitle).foregroundStyle(theme.ink).padding(.bottom, 16)
                    if let problem { SettingsNote(problem) }
                    if cards == nil, problem == nil { SublingListSkeleton() }
                    if cards?.isEmpty == true {
                        if Studio.on {
                            StudioEmpty(title: "No cards yet", message: "Open a word while watching and choose Save card.",
                                        actionTitle: "Close") { dismiss() }
                        } else {
                            SettingsNote("No cards yet. Open a word while watching and choose Save card.")
                        }
                    }
                    ForEach(cards ?? []) { card in
                        Button { removing = card } label: {
                            ListRowLabel(title: card.word.isEmpty ? card.sentence : "\(card.word)  –  \(card.wordTranslation)", detail: card.sentence, value: card.title)
                        }
                        .buttonStyle(ListRowButtonStyle())
                    }
                }
                .padding(.horizontal, 240).padding(.vertical, 80)
            }
        }
        .task { await load() }
        .systemDialog("Remove this card?", isPresented: Binding(get: { removing != nil && !Studio.on }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { card in
            Button("Remove", role: .destructive) { remove(card) }
            Button("Keep", role: .cancel) {}
        } message: { Text($0.word.isEmpty ? $0.sentence : $0.word) }
        .fullScreenCover(item: Binding(get: { Studio.on ? removing : nil }, set: { removing = $0 })) { card in
            SublingRemoveDialog(title: "Remove this card?", message: card.word.isEmpty ? card.sentence : card.word) { remove(card) }
        }
    }

    private func remove(_ card: SublingSavedCard) {
        Task {
            let _: Bool? = try? await SublingEngine.shared.call("cards.remove", ["id": card.id])
            await load()
        }
    }

    private func load() async {
        do { cards = try await SublingEngine.shared.call("cards") } catch { problem = error.plainMessage }
    }
}

/// Words looked up, or lines kept, newest first.
struct SublingListView: View {
    enum Kind: String, Identifiable { case history, bookmarks; var id: String { rawValue } }
    struct Entry: Decodable, Identifiable { var id: String; var word: String; var translation: String; var sentence: String; var title: String }
    let kind: Kind
    @State private var entries: [Entry]?
    @State private var removing: Entry?
    @State private var problem: String?
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            theme.background
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    Text(kind == .history ? "Words you looked up" : "Lines you kept").font(.harborTitle).foregroundStyle(theme.ink).padding(.bottom, 16)
                    if let problem { SettingsNote(problem) }
                    if entries == nil, problem == nil { SublingListSkeleton() }
                    if entries?.isEmpty == true, Studio.on {
                        StudioEmpty(title: "Nothing here yet",
                                    message: kind == .history ? "Words you open while watching show up here" : "Open a word while watching and choose Keep line",
                                    actionTitle: "Close") { dismiss() }
                    } else if entries?.isEmpty == true {
                        Button {} label: { ListRowLabel(title: "Nothing here yet", detail: kind == .history ? "Words you open while watching show up here" : "Open a word while watching and choose Keep line") }
                            .buttonStyle(ListRowButtonStyle())
                    }
                    ForEach(entries ?? []) { entry in
                        Button { if kind == .bookmarks { removing = entry } } label: {
                            ListRowLabel(title: entry.translation.isEmpty ? entry.word : "\(entry.word)  –  \(entry.translation)", detail: entry.sentence.nilIfEmpty, value: entry.title)
                        }
                        .buttonStyle(ListRowButtonStyle())
                    }
                }
                .padding(.horizontal, 240).padding(.vertical, 80)
            }
        }
        .task { await load() }
        .systemDialog("Remove this line?", isPresented: Binding(get: { removing != nil && !Studio.on }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { entry in
            Button("Remove", role: .destructive) { remove(entry) }
            Button("Keep", role: .cancel) {}
        } message: { Text($0.word) }
        .fullScreenCover(item: Binding(get: { Studio.on ? removing : nil }, set: { removing = $0 })) { entry in
            SublingRemoveDialog(title: "Remove this line?", message: entry.word) { remove(entry) }
        }
    }

    private func remove(_ entry: Entry) {
        Task {
            let _: Bool? = try? await SublingEngine.shared.call("bookmarks.remove", ["id": entry.id])
            await load()
        }
    }

    private func load() async {
        do { entries = try await SublingEngine.shared.call(kind.rawValue) } catch { problem = error.plainMessage }
    }
}

/// Studio's question before a card or a line goes.
private struct SublingRemoveDialog: View {
    let title: String
    let message: String
    let remove: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        StudioDialog(title: title, message: message) {
            HStack(spacing: 18) {
                Button("Remove", role: .destructive) { dismiss(); remove() }.buttonStyle(.studio(.danger))
                Button("Keep") { dismiss() }.buttonStyle(.studio())
            }
        }
        .presentationBackground(.clear)
    }
}

/// Rows still loading; the classic look shows nothing.
private struct SublingListSkeleton: View {
    var body: some View {
        if Studio.on { ForEach(0..<7, id: \.self) { _ in StudioSkeleton().frame(height: 88) } }
    }
}
