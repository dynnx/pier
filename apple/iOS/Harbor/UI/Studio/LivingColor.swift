import SwiftUI
import Observation

/// Lends the artwork of the page in front to the background: always on a title's page, elsewhere with "Colors from the title".
@MainActor
@Observable
final class LivingArt {
    static let shared = LivingArt()
    private(set) var light: GroundPicture?

    private struct Page { let id: UUID; var url: URL; let isTitle: Bool }
    private struct Key: Hashable { let url: URL; let look: GroundLook; let isUpright: Bool }
    @ObservationIgnored private var pages: [Page] = []
    @ObservationIgnored private var known: [(key: Key, light: GroundPicture)] = []
    @ObservationIgnored private var shown: Key?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var count = 0

    /// A theme with a picture of its own keeps it, and pure black stays black.
    static var isPossible: Bool { ThemeStore.shared.art == nil && !ThemeStore.shared.isPureBlack }
    /// Pages that are not a title's take part only when the person wants that.
    static var isOn: Bool { isPossible && Studio.on && AppSettings.shared.livingColor && !ThemeStore.shared.isLight }

    /// The page that came forward last wins; nil when it goes.
    func set(_ url: URL?, for id: UUID, isTitle: Bool = false) {
        if let i = pages.firstIndex(where: { $0.id == id }) {
            if let url { pages[i].url = url } else { pages.remove(at: i) }
        } else if let url { pages.append(Page(id: id, url: url, isTitle: isTitle)) }
        refresh()
    }

    func refresh() {
        let page = Self.isPossible ? pages.last { $0.isTitle || Self.isOn } : nil
        guard let page else { task?.cancel(); (light, shown) = (nil, nil); return }
        let screen = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.windows.first?.bounds.size ?? CGSize(width: 390, height: 844)
        let look = ThemeStore.shared.look, key = Key(url: page.url, look: look, isUpright: screen.height >= screen.width)
        guard key != shown else { return }
        task?.cancel()
        shown = key
        if let hit = known.first(where: { $0.key == key }) { light = hit.light; return }
        let shape = Double(screen.width / max(screen.height, 1))
        task = Task {
            // Small, and from the pictures already kept on this phone.
            let picture = await ImagePipeline.shared.image(page.url, maxPixel: 96)?.cgImage
            guard !Task.isCancelled else { return }
            guard let picture else { (light, shown) = (nil, nil); return }
            let image = await Task.detached(priority: .userInitiated) { GroundPainter.light(of: picture, tones: look.tones, shape: shape) }.value
            guard !Task.isCancelled, let image else { return }
            count += 1
            let made = GroundPicture(id: count, image: image)
            known.append((key, made))
            if known.count > 8 { known.removeFirst() }
            light = made
        }
    }
}

private struct LivingArtSource: ViewModifier {
    let url: URL?
    let isTitle: Bool
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { LivingArt.shared.set(url, for: id, isTitle: isTitle) }
            .onDisappear { LivingArt.shared.set(nil, for: id) }
            .onChange(of: url) { LivingArt.shared.set(url, for: id, isTitle: isTitle) }
            .onChange(of: ThemeStore.shared.look) { LivingArt.shared.refresh() }
    }
}

extension View {
    /// The page's main artwork, whose colours the background takes on when the person wants that.
    func livingArt(_ url: URL?) -> some View { modifier(LivingArtSource(url: url, isTitle: false)) }
    /// The same for the page of one film, show, manga or person, which always stands in the light of its own picture.
    func titleLight(_ url: URL?) -> some View { modifier(LivingArtSource(url: url, isTitle: true)) }
}
