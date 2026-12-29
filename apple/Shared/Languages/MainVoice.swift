import SwiftUI

/// "I mainly watch", for anime (`voice-choice.ts`). Kept in the computers' words.
enum MainVoice: String, CaseIterable, Codable, Sendable {
    case none, sub, dub
    var title: String {
        switch self {
        case .none: "No preference"
        case .sub: "Sub"
        case .dub: "Dub"
        }
    }
    static let detail = "For anime. A title you already watch stays in the voices you watch it in, and another source never changes them."

    /// The voices of the next source: what the title was watched in, else what is mainly watched. nil: nothing is asked for.
    static func wanted(heard: SourceVoice.Kind?, main: MainVoice) -> SourceVoice.Kind? {
        if let heard, heard != .dual { return heard }
        return SourceVoice.Kind(rawValue: main.rawValue)
    }

    @MainActor static func line(read: @escaping () -> MainVoice, write: @escaping (MainVoice) -> Void) -> LinkLine {
        .one("set|web|animeMainVoice", start: .string(MainVoice.none.rawValue), read: { .string(read().rawValue) }) { value in
            // A word of a newer version changes nothing here.
            guard let new = value.isNull ? MainVoice.none : value.string.flatMap(MainVoice.init) else { return }
            if new != read() { write(new) }
        }
    }
}

extension SourceVoice.Kind {
    var words: String {
        switch self {
        case .sub: "Sub"
        case .dub: "Dub"
        case .dual: "Sub and Dub"
        }
    }
}

extension SourceVoice {
    /// Only of anime is there more to say than its languages.
    var mark: Kind? { isAnime == true ? animeKind : nil }
    /// What is heard from it. An anime release that says nothing has the original voices; one with both tells nothing.
    var heard: Kind? { isAnime != true || animeKind == .dual ? nil : animeKind ?? .sub }
    func keeps(_ wanted: Kind?) -> Bool { wanted == nil || isAnime != true || animeKind == .dual || (animeKind ?? .sub) == wanted }

    /// For a row: "Dub in German". One that says nothing claims nothing.
    var line: String {
        guard let mark else { return label }
        var others = self
        others.languages = languages.filter { LanguageBook.code($0) != "ja" }
        guard mark != .sub, !others.languages.isEmpty else { return mark.words }
        return mark.words + " in " + others.label
    }
}

extension LanguageWish {
    /// Whether it has the voices this title goes on in. Without a word for it an anime release is the original.
    func keepsVoice(_ voice: SourceVoice) -> Bool {
        guard isAnime, let wanted = self.voice else { return true }
        return voice.animeKind == .dual || (voice.animeKind ?? .sub) == wanted
    }
    /// Why nothing starts by itself although there are sources.
    func lack(among voices: [SourceVoice]) -> String? {
        guard let voice, !voices.isEmpty, !voices.contains(where: keepsVoice) else { return nil }
        return "No source has it in \(voice.words). Pick another one, and this title goes on in its voices."
    }
}

/// Pier's own drawings: words under a picture, a voice, and both. On a grid of 24, like the computer's.
struct VoiceGlyph: Shape {
    var kind: SourceVoice.Kind

    func path(in rect: CGRect) -> Path {
        var p = Path()
        func line(_ a: (Double, Double), _ b: (Double, Double)) { p.move(to: CGPoint(x: a.0, y: a.1)); p.addLine(to: CGPoint(x: b.0, y: b.1)) }
        func box(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double) {
            p.addRoundedRect(in: CGRect(x: x, y: y, width: w, height: h), cornerSize: CGSize(width: r, height: r))
        }
        /// The holder under a microphone.
        func cup(_ x: Double, _ y: Double, _ r: Double) {
            p.move(to: CGPoint(x: x - r, y: y))
            p.addArc(center: CGPoint(x: x, y: y), radius: r, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: true)
        }
        switch kind {
        case .sub:
            box(2.5, 4, 19, 16, 3)
            line((6.5, 12.2), (17.5, 12.2)); line((9, 15.9), (15, 15.9))
        case .dub:
            box(8, 2.5, 8, 11.5, 4)
            cup(12, 11.5, 7.3)
            line((12, 18.8), (12, 21.5)); line((1.7, 5.5), (1.7, 9)); line((22.3, 5.5), (22.3, 9))
        case .dual:
            p.move(to: CGPoint(x: 9.5, y: 19)); p.addLine(to: CGPoint(x: 5.5, y: 19))
            p.addArc(center: CGPoint(x: 5.5, y: 16), radius: 3, startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
            p.addLine(to: CGPoint(x: 2.5, y: 6.5))
            p.addArc(center: CGPoint(x: 5.5, y: 6.5), radius: 3, startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false)
            p.addLine(to: CGPoint(x: 18.5, y: 3.5))
            p.addArc(center: CGPoint(x: 18.5, y: 6.5), radius: 3, startAngle: .degrees(270), endAngle: .degrees(334), clockwise: false)
            line((6.5, 11), (10, 11)); line((6.5, 14.8), (9, 14.8))
            box(14.75, 8.2, 5, 7.6, 2.5)
            cup(17.25, 14, 5.05)
            line((17.25, 19.1), (17.25, 21.5))
        }
        let scale = min(rect.width, rect.height) / 24
        return p.applying(.init(translationX: rect.midX - 12 * scale, y: rect.midY - 12 * scale).scaledBy(x: scale, y: scale))
    }
}

/// The drawing beside its word, which a row has already: so it is not read out.
struct VoiceIcon: View {
    var kind: SourceVoice.Kind
    var size: CGFloat = 14
    var body: some View {
        VoiceGlyph(kind: kind).stroke(style: StrokeStyle(lineWidth: size / 12, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size).accessibilityHidden(true)
    }
}
