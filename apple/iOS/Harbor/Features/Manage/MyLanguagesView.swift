import SwiftUI

/// "Languages I understand": best first, and whether sound and subtitles go by them.
struct MyLanguagesView: View {
    @Bindable var settings: AppSettings
    @State private var isAdding = false

    private var mine: Binding<[String]> { Binding(get: { settings.preferredLanguages }, set: { settings.setMyLanguages($0) }) }

    var body: some View {
        List {
            Section {
                ForEach(Array(mine.wrappedValue.enumerated()), id: \.element) { index, code in row(index, code) }
                    .onMove { from, to in mine.wrappedValue.move(fromOffsets: from, toOffset: to) }
                    .onDelete { mine.wrappedValue.remove(atOffsets: $0) }
                Button { isAdding = true } label: {
                    Label("Add language", systemImage: "plus").foregroundStyle(Color.ink).frame(minHeight: 28)
                }
            } footer: {
                Text(settings.preferredLanguages.isEmpty ? "Any language will do."
                     : "Pier picks sources, sound and subtitles in these languages, the first one first.")
            }
            .harborRows()

            Section {
                SettingPicker(selection: sound) {
                    if !settings.preferredLanguages.isEmpty { Text("Same as above").tag(Self.same) }
                    ForEach(LanguageCatalog.options(including: [settings.audioLanguage]).filter { !isFirst($0) }, id: \.self) { Text(LanguageCatalog.name($0)).tag($0) }
                } label: { SettingLabel(title: "Sound") }
                SettingPicker(selection: subtitles) {
                    if !settings.preferredLanguages.isEmpty { Text("Same as above").tag(Self.same) }
                    Text("Only when needed").tag(AppSettings.subtitlesWhenNeededTag)
                    Text("Off").tag("")
                    ForEach(LanguageCatalog.options(including: [settings.subtitleLanguage]).filter { !isFirst($0) }, id: \.self) { Text(LanguageCatalog.name($0)).tag($0) }
                } label: { SettingLabel(title: "Subtitles") }
            } footer: {
                Text("“Only when needed” shows subtitles when the sound isn’t in a language you understand.")
            }
            .harborRows()
        }
        .listStyle(.insetGrouped)
        .harborList()
        .navigationTitle("Languages I understand")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $isAdding) {
            LanguageSearchSheet(title: "Add language", leftOut: settings.preferredLanguages) { mine.wrappedValue.append($0) }
        }
    }

    private static let same = "same"
    /// The first one stands under "Same as above".
    private func isFirst(_ code: String) -> Bool { settings.preferredLanguages.first.map { LanguageBook.base($0) == LanguageBook.base(code) } ?? false }
    private var sound: Binding<String> {
        Binding(get: { settings.soundFollows ? Self.same : settings.audioLanguage },
                set: { settings.audioLanguage = $0 == Self.same ? settings.preferredLanguages.first.map(LanguageBook.base) ?? "en" : $0 })
    }
    private var subtitles: Binding<String> {
        Binding(get: { settings.subtitlesFollow ? Self.same : settings.subtitleChoice },
                set: { settings.subtitleChoice = $0 == Self.same ? settings.preferredLanguages.first.map(LanguageBook.base) ?? "" : $0 })
    }

    private func row(_ index: Int, _ code: String) -> some View {
        HStack(spacing: 12) {
            Text("\(index + 1)").foregroundStyle(Color.inkSubtle).monospacedDigit().frame(minWidth: 16).accessibilityHidden(true)
            LanguageName(code: code)
            Spacer(minLength: 8)
            Menu {
                if index > 0 { Button("Move up", systemImage: "arrow.up") { swap(index, index - 1) } }
                if index < mine.wrappedValue.count - 1 { Button("Move down", systemImage: "arrow.down") { swap(index, index + 1) } }
                Button("Remove", systemImage: "minus.circle", role: .destructive) { withAnimation { mine.wrappedValue.removeAll { $0 == code } } }
            } label: {
                Image(systemName: "ellipsis").foregroundStyle(Color.inkMuted).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Change \(LanguageBook.name(code))")
        }
        .padding(.vertical, -6)
    }
    private func swap(_ a: Int, _ b: Int) { withAnimation { mine.wrappedValue.swapAt(a, b) } }
}

/// What somebody calls a language, with its own name beside it where that is another one.
struct LanguageName: View {
    let code: String
    var body: some View {
        let name = LanguageBook.name(code), own = LanguageBook.own(code)
        (Text(name).foregroundStyle(Color.ink) + Text(own.lowercased() == name.lowercased() || own.isEmpty ? "" : "  \(own)").foregroundStyle(Color.inkSubtle))
            .lineLimit(2)
    }
}

/// Every language, found by any of its names.
struct LanguageSearchSheet: View {
    let title: String
    var leftOut: [String] = []
    var pick: (String) -> Void
    @State private var typed = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let taken = Set(leftOut.map(LanguageBook.code))
        let found = LanguageBook.find(typed, in: LanguageBook.entries().filter { !taken.contains($0.code) })
        NavigationStack {
            List {
                ForEach(found, id: \.code) { entry in
                    Button { Haptics.select(); pick(entry.code); dismiss() } label: {
                        LanguageName(code: entry.code).frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).contentShape(Rectangle())
                    }
                }
                .harborRows()
                if found.isEmpty { Text("No language by that name.").foregroundStyle(Color.inkMuted).harborRows() }
            }
            .listStyle(.plain)
            .harborList()
            .searchable(text: $typed, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search languages")
            .autocorrectionDisabled()
            .onSubmit(of: .search) { if let first = found.first { pick(first.code); dismiss() } }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .tint(Color.accent)
    }
}

/// The languages of a list of sources: one's own first, then what was really found, then any by its name.
struct SourceLanguagePicker: View {
    let found: (mine: [SourceChoice.Found], others: [SourceChoice.Found])
    @Binding var selection: String?
    @State private var typed = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let search = typed.trimmingCharacters(in: .whitespaces)
        NavigationStack {
            List {
                if search.isEmpty {
                    row("Any language", code: nil, count: nil).harborRows()
                    if !found.mine.isEmpty { Section("Languages I understand") { ForEach(found.mine) { row($0) } }.harborRows() }
                    if !found.others.isEmpty { Section("Also found here") { ForEach(found.others) { row($0) } }.harborRows() }
                    if let selection, !all.contains(where: { $0.code == selection }) { row(.init(code: selection, count: 0)).harborRows() }
                } else {
                    let hits = LanguageBook.find(search, in: LanguageBook.entries())
                    ForEach(hits, id: \.code) { entry in row(all.first { $0.code == entry.code } ?? .init(code: entry.code, count: 0)) }.harborRows()
                    if hits.isEmpty { Text("No language by that name.").foregroundStyle(Color.inkMuted).harborRows() }
                }
            }
            .listStyle(.insetGrouped)
            .harborList()
            .searchable(text: $typed, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search languages")
            .autocorrectionDisabled()
            .navigationTitle("Language")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Color.accent)
        .presentationDetents([.medium, .large])
    }

    private var all: [SourceChoice.Found] { found.mine + found.others }
    private func row(_ item: SourceChoice.Found) -> some View { row(nil, code: item.code, count: item.count) }
    private func row(_ title: String?, code: String?, count: Int?) -> some View {
        Button {
            Haptics.select()
            withAnimation(.harbor()) { selection = code }
            dismiss()
        } label: {
            HStack {
                if let code { LanguageName(code: code) } else { Text(title ?? "").foregroundStyle(Color.ink) }
                Spacer(minLength: 8)
                if let count { Text(count == 0 ? "Not found here" : "\(count)").foregroundStyle(Color.inkSubtle).monospacedDigit() }
                if selection == code { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accent) }
            }
            .frame(minHeight: 28)
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(selection == code ? .isSelected : [])
    }
}
