import SwiftUI

/// Under the list of other Piers, in the cast sheet and in the player's panel: what the search is doing, "Search again"
/// (one can be missing while others are found), and "Add by address".
struct HarborFinderView: View {
    @Bindable var cast = HarborCast.shared
    var inset: CGFloat = 4

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if cast.looking {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    note(cast.peers.isEmpty ? "Looking for other Pier apps…" : "Looking for more…")
                }
                .frame(minHeight: 44)
            } else {
                if cast.peers.isEmpty, cast.problem == nil {
                    note("No other Pier found on this Wi-Fi. Open Pier on the TV or computer. On a computer, also let other devices find it in Settings, Remotes.")
                }
                Button("Search again") {
                    Haptics.tap()
                    cast.searchAgain()
                }
                .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                .frame(minHeight: 44).contentShape(Rectangle())
                .buttonStyle(.plain)
            }
            if HarborCastHost.canAdd { address }
        }
        .padding(.horizontal, inset)
    }

    @ViewBuilder private var address: some View {
        Text("Add by address").font(.footnote.weight(.semibold)).foregroundStyle(Color.ink).padding(.top, 8)
        HStack(spacing: 12) {
            TextField("192.168.1.5:8787", text: $cast.typed)
                .foregroundStyle(Color.ink)
                .keyboardType(.numbersAndPunctuation)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit { cast.addTyped() }
                .accessibilityLabel("Address of the other Pier")
            if cast.isAdding { ProgressView().controlSize(.small) } else {
                Button("Add") { cast.addTyped() }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(cast.typed.isEmpty ? Color.inkSubtle : Color.ink)
                    .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                    .buttonStyle(.plain)
                    .disabled(cast.typed.isEmpty)
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 48)
        .background(Studio.on ? Color.elevated : Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        note(cast.addProblem ?? "Pier shows it on the other device in Settings, Remotes.", color: cast.addProblem == nil ? .inkMuted : .ink)
    }

    private func note(_ text: String, color: Color = .inkMuted) -> some View {
        Text(text).font(.footnote).foregroundStyle(color).fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.updatesFrequently)
    }
}
