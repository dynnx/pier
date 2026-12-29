import SwiftUI
import UIKit

extension SettingKey where Value == Bool {
    /// The page picks up soft color from the artwork in front. Off unless the viewer turns it on, as on the Mac.
    static let livingColor = SettingKey("appearance.livingColor", default: false)
}

/// The colors of the artwork in front, dark enough to stand behind a page.
/// Light work on purpose, for the oldest Apple TV: one tiny picture per artwork, scaled up by the graphics chip, and nothing that
/// keeps moving.
@MainActor @Observable
final class LivingColor {
    static let shared = LivingColor()

    /// The light of the picture in front, for the whole screen.
    private(set) var blend: GroundPicture?
    @ObservationIgnored private var pages: [(id: UUID, url: URL, isTitle: Bool)] = []
    @ObservationIgnored private var card: URL?
    @ObservationIgnored private var shown: URL?
    @ObservationIgnored private var shownLook: GroundLook?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var count = 0

    /// A title's page always stands in the light of its own picture, unless the theme has one itself or is pure black.
    static func isPossible(_ theme: HarborTheme) -> Bool { !AppSettings.shared[.pureBlack] && theme.artID == nil }

    /// Everywhere else only when the viewer wants that. Only the Studio look takes part, and only a dark theme without a picture of its own.
    static func isOn(_ theme: HarborTheme) -> Bool {
        let settings = AppSettings.shared
        return settings[.livingColor] && Studio.on && !settings[.pureBlack] && !theme.isLight && theme.artID == nil
    }

    /// A card with artwork got or lost the focus.
    func card(_ url: URL?, focused: Bool) {
        guard AppSettings.shared[.livingColor] else { return }
        if focused {
            card = url
            // Long enough that crossing a row of posters doesn't set the page flickering.
            settle(after: .milliseconds(260))
        } else if card == url {
            card = nil
            settle(after: .milliseconds(1400))
        }
    }

    /// The main artwork of the page in front: the one that came forward last.
    func lend(_ url: URL?, by id: UUID, isTitle: Bool = false) {
        let had = pages.contains { $0.id == id && $0.isTitle }
        pages.removeAll { $0.id == id }
        if let url { pages.append((id, url, isTitle)) }
        guard isTitle || had || (AppSettings.shared[.livingColor] && card == nil) else { return }
        settle(after: .milliseconds(isTitle ? 60 : 260))
    }

    /// Colors of their own instead of a picture's: `pier-colors:552583-008348`, the left one first.
    static func url(colors: [String]) -> URL? { URL(string: "pier-colors:\(colors.joined(separator: "-"))") }

    static func picture(_ url: URL) async -> UIImage? {
        if url.isFileURL { return UIImage(contentsOfFile: url.path) }
        guard url.scheme == "pier-colors" else { return await ImageLoader.shared.load(url, maxPixel: 64) }
        let colors = url.absoluteString.dropFirst("pier-colors:".count).split(separator: "-").compactMap { SportsRGB(hex: String($0)) }
        guard !colors.isEmpty else { return nil }
        let size = CGSize(width: 32, height: 16), format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            for (i, color) in colors.enumerated() {
                UIColor(color.color).setFill()
                context.fill(CGRect(x: size.width / CGFloat(colors.count) * CGFloat(i), y: 0, width: size.width / CGFloat(colors.count), height: size.height))
            }
        }
    }

    /// The switch was just turned on: start with what is in front.
    func start() { settle(after: .zero) }

    private func settle(after wait: Duration) {
        task?.cancel()
        task = Task {
            try? await Task.sleep(for: wait)
            let theme = HarborTheme.current, isOn = Self.isOn(theme)
            guard !Task.isCancelled else { return }
            guard let art = (isOn ? card : nil) ?? (Self.isPossible(theme) ? pages.last { isOn || $0.isTitle }?.url : nil) else {
                // Off a title's page the theme's own light comes back.
                if !isOn { (blend, shown, shownLook) = (nil, nil, nil) }
                return
            }
            let look = theme.look
            guard art != shown || look != shownLook else { return }
            // Small, and from the pictures already kept on this device.
            let picture = await Self.picture(art)?.cgImage
            guard !Task.isCancelled else { return }
            // No picture: rather the theme's own light than that of the page before.
            guard let picture else { (blend, shown, shownLook) = (nil, nil, nil); return }
            let image = await Task.detached(priority: .userInitiated) { GroundPainter.light(of: picture, tones: look.tones, shape: 16 / 9) }.value
            guard !Task.isCancelled, let image else { return }
            (shown, shownLook) = (art, look)
            count += 1
            blend = GroundPicture(id: count, image: image)
        }
    }
}

/// The theme's light behind a page, and over it the light of the picture in front.
struct LivingBackdrop: View {
    @State private var living = LivingColor.shared
    @Environment(\.theme) private var theme

    var body: some View {
        GroundView(look: theme.look, picture: living.blend, isStill: Studio.reduceMotion)
            .onAppear { if living.blend == nil { living.start() } }
            .onChange(of: theme.look) { living.start() }
    }
}

/// Lends a page's main artwork to the background while that page is in front.
struct LendsLivingColor: ViewModifier {
    let url: URL?
    /// The page of one film, show, manga or person: it takes the light whatever the setting says.
    var isTitle = false
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { LivingColor.shared.lend(url, by: id, isTitle: isTitle) }
            .onChange(of: url) { _, now in LivingColor.shared.lend(now, by: id, isTitle: isTitle) }
            .onDisappear { LivingColor.shared.lend(nil, by: id) }
    }
}
