import SwiftUI

/// In a show's download sheet: whether its new episodes are saved by themselves.
struct AutoDownloadRows: View {
    let meta: MetaItem
    private var store: AutoDownloads { .shared }

    var body: some View {
        SettingToggle(title: "Save new episodes",
                      detail: "Each new episode is downloaded when it comes out, on Wi-Fi.",
                      isOn: Binding(get: { store.isOn(meta) },
                                    set: { $0 ? store.turnOn(meta, resolution: .p1080) : store.turnOff(meta.id) }))
        if store.isOn(meta) { AutoDownloadQuality(id: meta.id, resolution: store.resolution(meta)) }
    }
}

private struct AutoDownloadQuality: View {
    let id: String
    let resolution: Resolution

    var body: some View {
        SettingPicker("Quality of new episodes", selection: Binding(get: { resolution }, set: { AutoDownloads.shared.set($0, for: id) })) {
            ForEach([Resolution.uhd, .p1080, .p720, .p480], id: \.rawValue) { Text($0.label).tag($0) }
        }
    }
}

/// Every show whose new episodes are saved, in Settings.
struct AutoDownloadsView: View {
    private var store: AutoDownloads { .shared }

    var body: some View {
        List {
            if store.shows.isEmpty {
                Text("No shows yet. Turn it on from the Download button of an episode.").foregroundStyle(Color.inkMuted)
                    .listRowBackground(Color.clear)
            } else {
                ForEach(store.shows) { show in
                    Section {
                        AutoDownloadQuality(id: show.id, resolution: Resolution(rawValue: show.resolution) ?? .p1080)
                        Button("Stop saving new episodes", role: .destructive) { withAnimation(.harbor()) { store.turnOff(show.id) } }
                    } header: { SettingsHeader("\(show.meta.name)") }
                    .harborRows()
                }
                if let problem = store.problem {
                    Section { Text(problem).foregroundStyle(Color.inkMuted) }.harborRows()
                }
            }
        }
        .harborList()
        .navigationTitle("New episodes")
        .navigationBarTitleDisplayMode(.inline)
    }
}
