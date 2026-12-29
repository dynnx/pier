import SwiftUI

/// Makes a channel, or changes one.
struct OwnChannelEditor: View {
    let channel: OwnChannel?
    @State private var draft: OwnChannelDraft
    @State private var isAdding = false
    @State private var saving: Task<Void, Never>?
    @State private var done = 0
    @State private var problem: String?
    @State private var left: [String] = []
    @Environment(\.dismiss) private var dismiss

    init(channel: OwnChannel?) {
        self.channel = channel
        _draft = State(initialValue: OwnChannelDraft(channel))
    }

    private var canSave: Bool { !draft.name.trimmingCharacters(in: .whitespaces).isEmpty && !draft.titles.isEmpty && saving == nil }

    var body: some View {
        let titles = draft.titles
        NavigationStack {
            Form {
                Section { TextField("Channel name", text: $draft.name).submitLabel(.done) }
                Section {
                    Picker("What it plays", selection: source) {
                        Text("Titles I choose").tag("titles")
                        Text("Watchlist").tag("watchlist")
                        ForEach(ListsStore.shared.lists) { Text($0.name).tag("list:" + $0.id.lowercased()) }
                        if draft.isForeign { Text("As set on the computer").tag(source.wrappedValue) }
                    }
                    Picker("Order", selection: $draft.isMixed) {
                        Text("Mixed").tag(true)
                        Text("In order").tag(false)
                    }
                } footer: {
                    if draft.source.kind == "titles" { EmptyView() } else if titles.isEmpty { Text("This list has no films or shows yet.") } else {
                        Text("\(titles.count) titles. Pier on your computer brings in what you add to the list later.")
                    }
                }
                Section {
                    Toggle("Count as watched", isOn: $draft.counts)
                } footer: { Text("Off: this channel leaves Continue Watching and your history alone.") }
                if draft.source.kind == "titles" {
                    Section("\(titles.count) titles") {
                        if titles.count < OwnChannel.maxTitles {
                            Button("Add films and shows", systemImage: "plus") { isAdding = true }
                        }
                        ForEach(titles, id: \.id) { title in
                            HStack(spacing: 12) {
                                OwnTitlePoster(meta: title)
                                Text(title.name)
                                Spacer(minLength: 0)
                                Button { draft.chosen.removeAll { $0.id == title.id } } label: {
                                    Image(systemName: "xmark").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.inkSubtle)
                                        .frame(width: 44, height: 44).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Remove \(title.name)")
                            }
                        }
                        .onMove { draft.chosen.move(fromOffsets: $0, toOffset: $1) }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .harborBarBackground()
            .disabled(saving != nil)
            .navigationTitle(channel == nil ? "New channel" : "Edit channel")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { saving?.cancel(); dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: save).disabled(!canSave) }
            }
            .safeAreaInset(edge: .bottom) {
                if saving != nil {
                    HStack(spacing: 10) { ProgressView(); Text("Looking up \(done) of \(titles.count)").monospacedDigit() }
                        .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).padding(.vertical, 14).frame(maxWidth: .infinity).harborBarBackground()
                }
            }
            .navigationDestination(isPresented: $isAdding) { OwnTitlePicker(chosen: $draft.chosen) }
            .alert("The channel wasn't saved", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(problem ?? "") }
            .alert("Saved without \(left.count == 1 ? "one title" : "\(left.count) titles")", isPresented: Binding(get: { !left.isEmpty }, set: { if !$0 { left = []; dismiss() } })) {
                Button("OK", role: .cancel) {}
            } message: { Text("Left out: \(left.prefix(6).joined(separator: ", "))\(left.count > 6 ? " and more" : "").") }
        }
        .harborSheetBackground()
        .interactiveDismissDisabled(saving != nil)
        .onDisappear { saving?.cancel() }
    }

    private var source: Binding<String> {
        Binding {
            draft.source.kind + (draft.source.list.map { ":" + $0.lowercased() } ?? "")
        } set: { new in
            let parts = new.split(separator: ":", maxSplits: 1).map(String.init)
            draft.source = .init(kind: parts[0], list: parts.count > 1 ? parts[1] : nil)
        }
    }

    private func save() {
        guard channel != nil || !OwnChannelStore.shared.isFull else { problem = OwnChannelDraft.Problem.full.localizedDescription; return }
        done = 0
        let draft = draft
        saving = Task {
            defer { saving = nil }
            do {
                // Changed on another device while this was open: the newest is what gets changed.
                let was = channel.map { OwnChannelStore.shared.book.channel($0.id) ?? $0 }
                let made = try await draft.channel(was: was) { done = $0 }
                guard OwnChannelStore.shared.save(made.channel) else { throw OwnChannelDraft.Problem.full }
                Haptics.success()
                if made.left.isEmpty { dismiss() } else { left = made.left }
            } catch is CancellationError {} catch { problem = error.localizedDescription }
        }
    }
}

private struct OwnTitlePoster: View {
    let meta: MetaItem
    var body: some View {
        RemoteImage(url: meta.posterURL, maxPoints: 54) { Color.raised }
            .frame(width: 34, height: 51).clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous)).accessibilityHidden(true)
    }
}

/// Search for films and shows, and pick as many as wanted.
private struct OwnTitlePicker: View {
    @Binding var chosen: [MetaItem]
    @State private var model = SearchModel()
    @State private var query = ""

    private var hits: [MetaItem] {
        var seen = Set<String>()
        return model.groups.flatMap(\.items).filter { ["movie", "series"].contains($0.type) && seen.insert($0.id).inserted }
    }

    var body: some View {
        List {
            if query.trimmingCharacters(in: .whitespaces).count < SearchModel.minimumLength {
                Text("Search for a film or show").foregroundStyle(Color.inkMuted)
            } else if hits.isEmpty {
                Text(model.phase == .searching ? "Searching..." : OfflineMode.shared.isOn ? "The search needs an internet connection." : "No matches. Try another title.").foregroundStyle(Color.inkMuted)
            }
            ForEach(hits, id: \.id) { hit in
                let isIn = chosen.contains { $0.id == hit.id }
                Button {
                    Haptics.select()
                    if isIn { chosen.removeAll { $0.id == hit.id } } else if chosen.count < OwnChannel.maxTitles { chosen.append(hit) }
                } label: {
                    HStack(spacing: 12) {
                        OwnTitlePoster(meta: hit)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(hit.name).foregroundStyle(Color.ink)
                            Text([hit.isMovie ? "Film" : "Show", hit.releaseInfo.map { String($0.prefix(4)) }].compactMap { $0 }.joined(separator: " · "))
                                .font(.footnote).foregroundStyle(Color.inkMuted)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: isIn ? "checkmark" : "plus").font(.system(size: 15, weight: .semibold)).foregroundStyle(isIn ? Color.ink : Color.inkSubtle)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isIn ? .isSelected : [])
            }
            .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .harborBarBackground()
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Films and shows")
        .autocorrectionDisabled()
        .onChange(of: query) { _, new in model.queryChanged(new) }
        .navigationTitle(chosen.isEmpty ? "Add titles" : "\(chosen.count) chosen")
        .navigationBarTitleDisplayMode(.inline)
    }
}
