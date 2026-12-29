import SwiftUI

/// Appearance → Theme. A Form `Section` with a swatch card per preset; drop it into the Appearance page.
struct ThemePickerSection: View {
    private var store: ThemeStore { .shared }

    var body: some View {
        Section {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10, alignment: .top)], alignment: .leading, spacing: 10) {
                ForEach(ThemePreset.offered) { preset in
                    ThemeSwatchCard(title: preset.title, palette: preset.palette, isSelected: store.activeID == preset.rawValue) {
                        Haptics.select()
                        withAnimation(.harbor()) { store.select(preset) }
                    }
                }
            }
            .padding(.vertical, 6)

            if store.accentIsOverridden {
                Button {
                    Haptics.select()
                    withAnimation(.harbor()) { store.useThemeAccent() }
                } label: {
                    SettingLabel(title: "Use \(store.activeTitle)'s accent",
                                 detail: "You picked your own accent color. Tap to go back to the one this theme ships with.")
                }
            }
        } header: {
            SettingsHeader("Theme")
        } footer: {
            Text("Themes change the colors and nothing else; Pier classic also has its own letters. Each comes with its own accent; choosing an accent color below overrides it.")
        }
        .harborRows()
    }
}

struct ThemeSwatchCard: View {
    let title: String
    let palette: ThemePalette
    var isLight = false
    let isSelected: Bool
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var ring: Color {
        if Studio.wins(.settings) { return isSelected ? .ink : .clear }
        return isSelected ? .accent : .edge
    }

    var body: some View {
        let p = palette
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                // A miniature page: canvas, a card on it, two text lines and the accent.
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 4) {
                        Capsule().fill(p.accent).frame(width: 22, height: 6)
                        Capsule().fill(p.raised).frame(width: 12, height: 6)
                        Capsule().fill(p.raised).frame(width: 12, height: 6)
                    }
                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                        .fill(p.surface)
                        .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(Studio.wins(.settings) ? Color.clear : p.edgeSoft, lineWidth: 1))
                        .overlay(alignment: .leading) {
                            VStack(alignment: .leading, spacing: 4) {
                                Capsule().fill(p.ink).frame(width: 34, height: 4)
                                Capsule().fill(p.inkMuted).frame(width: 48, height: 3)
                                Capsule().fill(p.elevated).frame(width: 26, height: 3)
                            }
                            .padding(.leading, 7)
                        }
                        .frame(height: 30)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.canvas, in: RoundedRectangle(cornerRadius: Radius.Classic.md, style: .continuous))
                .environment(\.colorScheme, isLight ? .light : .dark)
                .overlay(RoundedRectangle(cornerRadius: Radius.Classic.md, style: .continuous)
                    .strokeBorder(ring, lineWidth: isSelected ? 2 : 1))

                HStack(spacing: 4) {
                    Group {
                        if typeSize.isAccessibilitySize {
                            WholeWords(title, studio: Studio.metaSize, .medium).lineLimit(3).multilineTextAlignment(.leading)
                        } else {
                            Text(title).font(Studio.wins(.settings) ? .studio(Studio.metaSize, .medium) : .footnote.weight(isSelected ? .semibold : .regular)).lineLimit(1)
                        }
                    }
                    .foregroundStyle(isSelected ? Color.ink : Color.inkMuted)
                    if isSelected, !Studio.wins(.settings) {
                        Image(systemName: "checkmark.circle.fill").font(.caption).foregroundStyle(Color.accent)
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressScale)
        .accessibilityLabel("\(title) theme")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
