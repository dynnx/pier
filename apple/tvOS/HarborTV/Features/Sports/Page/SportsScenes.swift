import CoreImage
import SwiftUI

/// The sport pictures that come with the app. Each is read once, no larger than it is shown.
enum SportsPictureShelf {
    nonisolated(unsafe) private static let kept: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 48 * 1024 * 1024
        return cache
    }()

    static func url(_ name: String) -> URL? { Bundle.main.url(forResource: "sport-\(name)", withExtension: "webp") }

    private static func key(_ name: String, _ width: Int, _ print: Bool) -> NSString { "\(name)|\(width)|\(print)" as NSString }
    static func ready(_ name: String, width: Int, print: Bool) -> UIImage? { kept.object(forKey: key(name, width, print)) }

    /// `print`: grey, with the light parts lifted, to be printed in a team's color.
    static func load(_ name: String, width: Int, print: Bool) async -> UIImage? {
        if let ready = ready(name, width: width, print: print) { return ready }
        guard let url = url(name) else { return nil }
        return await Task.detached(priority: .userInitiated) {
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: width,
                                            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceCreateThumbnailWithTransform: true]
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), var image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
            if print, let grey = grey(image) { image = grey }
            let picture = UIImage(cgImage: image)
            kept.setObject(picture, forKey: key(name, width, print), cost: image.width * image.height * 4)
            return picture
        }.value
    }

    private static func grey(_ image: CGImage) -> CGImage? {
        let context = CIContext(options: [.workingColorSpace: NSNull()])
        let out = CIImage(cgImage: image)
            .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 0, kCIInputContrastKey: 1.15, kCIInputBrightnessKey: 0])
            .applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: 1.5, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: 1.5, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: 1.5, w: 0)])
        return context.createCGImage(out, from: out.extent)
    }
}

/// One picture filling its frame.
struct SportsPhotoView: View {
    let name: String
    var width = 960
    var print = false
    @State private var picture: UIImage?

    var body: some View {
        Color.clear
            .overlay {
                if let picture = picture ?? SportsPictureShelf.ready(name, width: width, print: print) {
                    Image(uiImage: picture).resizable().interpolation(.high).aspectRatio(contentMode: .fill)
                }
            }
            .clipped()
            .task(id: name) { picture = await SportsPictureShelf.load(name, width: width, print: print) }
            .accessibilityHidden(true)
    }
}

/// The place of an event: its rink in its own colors, the snow, or the sport's ground.
struct SportsScene: View {
    let item: SportsPageItem
    var width = 960

    var body: some View {
        switch item {
        case .game(let game): SportsPhotoView(name: SportsPhoto.of(group: game.group, league: game.league), width: width)
        case .event(let event):
            if let rink = SportsPhoto.rink(event) {
                ZStack {
                    SportsPhotoView(name: rink.hall, width: width)
                    SportsPhotoView(name: rink.boards, width: width).colorMultiply(SportsRGB(hex: rink.hex)?.color ?? .white).blendMode(.screen)
                }
                .compositingGroup()
                .scaleEffect(x: rink.isFlipped ? -1 : 1)
            } else {
                SportsPhotoView(name: SportsPhoto.snow(event), width: width)
            }
        }
    }
}

/// The right-hand part of a picture shared by two teams.
struct SportsSlant: Shape {
    func path(in r: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: r.width * 0.56, y: 0)); p.addLine(to: CGPoint(x: r.width, y: 0))
            p.addLine(to: CGPoint(x: r.width, y: r.height)); p.addLine(to: CGPoint(x: r.width * 0.44, y: r.height)); p.closeSubpath()
        }
    }
}

/// The sport's ground printed in both teams' colors: the visitors on the left, the home side on the right.
struct SportsDuelScene: View {
    let game: SportsGame
    let away: String
    let home: String
    var width = 960

    var body: some View {
        ZStack {
            Color(white: 0.55)
            SportsPhotoView(name: SportsPhoto.of(group: game.group, league: game.league), width: width, print: true)
            ZStack {
                SportsRGB(hex: away)?.color ?? .black
                SportsSlant().fill(SportsRGB(hex: home)?.color ?? .black)
            }
            // One picture of both, or the home side's color is mixed with the other's under it.
            .compositingGroup()
            .blendMode(.multiply)
        }
        .compositingGroup()
    }
}

/// A team mark with a drawing of the sport where the feed has none.
struct SportsMark: View {
    let side: SportsSide
    var size: CGFloat

    var body: some View { SportsLogo(url: side.logoURL, name: side.name, size: size, portrait: side.isAthlete).accessibilityHidden(true) }
}

/// A red dot and the clock.
struct SportsLiveText: View {
    let game: SportsGame
    var size: CGFloat = 22
    var color = Color(red: 1, green: 0.42, blue: 0.36)
    var dot = Color(red: 1, green: 0.29, blue: 0.23)

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(dot).frame(width: size * 0.5, height: size * 0.5)
            Text(game.detail.isEmpty ? "Live" : game.detail).font(.studio(size, .semibold)).monospacedDigit().foregroundStyle(color).lineLimit(1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Live, \(game.detail)")
    }
}

extension SportsGame {
    /// The score, or a dot while scores are hidden.
    @MainActor func scoreText(_ side: SportsSide) -> String { SportsSettings.shared.shows(self) ? side.score : "•" }
    var hasScore: Bool { state != .pre && !postponed && !canceled && !(home.score.isEmpty && away.score.isEmpty) }
}

extension LivingColor {
    /// What the big picture lends the page: both teams' colors, or its sport's own picture.
    static func url(for item: SportsPageItem, pair: (String, String)?) -> URL? {
        if let pair { return url(colors: [pair.0, pair.1]) }
        switch item {
        case .game(let game): return SportsPictureShelf.url(SportsPhoto.of(group: game.group, league: game.league))
        case .event(let event): return SportsPictureShelf.url(SportsPhoto.rink(event)?.hall ?? SportsPhoto.snow(event))
        }
    }
}
