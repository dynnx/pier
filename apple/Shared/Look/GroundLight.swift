import SwiftUI
import UIKit

/// A theme's colours as far as the light behind the pages needs them.
struct GroundLook: Hashable {
    /// The theme's name: some bend the recipe (`GroundColor.Tune`).
    var theme: String
    var canvas, muted, subtle: Color
    /// Its quiet text was already moved to suit the light, so the light keeps its strength.
    var isFitted = false

    var tones: GroundColor.Tones {
        let page = GroundColor.RGB(canvas), lab = GroundColor.lab(page), full = GroundColor.tones(lab, .of(theme))
        let limit = isFitted ? (full.isLight ? full.lo.l : full.hi.l)
            : GroundColor.limit(canvas: page, muted: GroundColor.RGB(muted, over: page), subtle: GroundColor.RGB(subtle, over: page))
        return GroundColor.tones(lab, .of(theme), limit: limit)
    }

    /// The quiet inks of one of our own themes, moved only as far as its light asks for.
    static func fitted(theme: String, canvas: Color, ink: Color, muted: Color, subtle: Color) -> (muted: Color, subtle: Color) {
        let page = GroundColor.RGB(canvas), tones = GroundColor.tones(GroundColor.lab(page), .of(theme))
        let grounds = [GroundColor.rgb(tones.hi), page, GroundColor.rgb(tones.lo)], text = GroundColor.RGB(ink, over: page)
        func fit(_ color: Color, _ floor: Double) -> Color {
            let quiet = GroundColor.RGB(color, over: page), moved = GroundColor.readable(quiet, ink: text, on: grounds, floor: floor)
            return moved == quiet ? color : Color(.sRGB, red: moved.r, green: moved.g, blue: moved.b)
        }
        return (fit(muted, GroundColor.floors.muted), fit(subtle, GroundColor.floors.subtle))
    }
}

extension GroundColor.RGB {
    init(_ color: Color, over page: GroundColor.RGB = .init(0, 0, 0)) {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a)
        func unit(_ v: CGFloat) -> Double { min(1, max(0, Double(v))) }
        self = GroundColor.RGB(unit(r), unit(g), unit(b)).over(page, unit(a))
    }
}

/// Draws the light as a small picture that the graphics chip stretches over the screen. Nothing in it moves.
enum GroundPainter {
    /// Dots along the longer side.
    private static let long = 320

    /// The size for a screen of this shape (width by height).
    static func size(_ shape: Double) -> (width: Int, height: Int) {
        shape >= 1 ? (long, max(1, Int((Double(long) / shape).rounded()))) : (max(1, Int((Double(long) * shape).rounded())), long)
    }

    @MainActor private static var kept: [(look: GroundLook, shape: Double, image: UIImage)] = []

    /// The theme's own light. Kept, since every page asks for it.
    @MainActor static func theme(_ look: GroundLook, shape: Double) -> UIImage? {
        // In steps, so that a sheet being dragged doesn't ask for a new one with every point.
        let shape = min(4, max(0.25, (shape * 10).rounded() / 10))
        if let hit = kept.first(where: { $0.look == look && $0.shape == shape }) { return hit.image }
        guard let image = image(GroundColor.paint(look.tones, width: size(shape).width / 2, height: size(shape).height / 2, shape: shape),
                                size(shape).width / 2, size(shape).height / 2) else { return nil }
        kept.append((look, shape, image))
        if kept.count > 6 { kept.removeFirst() }
        return image
    }

    /// The light of a title's picture, for a screen of this shape. Takes a moment: not on the main thread.
    static func light(of picture: CGImage, tones: GroundColor.Tones, shape: Double) -> UIImage? {
        guard let dots = dots(of: picture) else { return nil }
        let (width, height) = size(shape)
        return image(GroundColor.paint(tones, picture: dots, width: width, height: height, shape: shape), width, height)
    }

    private static func dots(of picture: CGImage) -> [UInt8]? {
        let (w, h) = GroundColor.small
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let drawn = bytes.withUnsafeMutableBytes { raw -> Bool in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
            context.interpolationQuality = .high
            context.draw(picture, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        return drawn ? bytes : nil
    }

    private static func image(_ bytes: [UInt8], _ width: Int, _ height: Int) -> UIImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let data = CGDataProvider(data: Data(bytes) as CFData),
              let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
                                  bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: data, decode: nil,
                                  shouldInterpolate: true, intent: .defaultIntent) else { return nil }
        return UIImage(cgImage: image)
    }
}

/// The light of a picture that is ready to be shown. `id` tells two of them apart.
struct GroundPicture: Equatable {
    let id: Int
    let image: UIImage
    static func == (a: GroundPicture, b: GroundPicture) -> Bool { a.id == b.id }
}

/// The light behind a page: the theme's own, and over it a title's when there is one. A new one comes up over the old one.
struct GroundView: View {
    let look: GroundLook
    var picture: GroundPicture?
    var isStill = false

    var body: some View {
        GeometryReader { box in
            ZStack {
                look.canvas
                base(box.size)
                if let picture {
                    Image(uiImage: picture.image).resizable().interpolation(.high)
                        .id(picture.id)
                        .zIndex(Double(picture.id))
                        // The old one stays until the new one covers it, so the page never dips in between.
                        .transition(.asymmetric(insertion: .opacity, removal: .opacity.animation(isStill ? nil : .easeInOut(duration: 0.5).delay(0.5))))
                }
            }
            .frame(width: box.size.width, height: box.size.height)
            .animation(isStill ? nil : .easeInOut(duration: 0.9), value: picture?.id)
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }

    @ViewBuilder private func base(_ size: CGSize) -> some View {
        if look.theme == "stremio" {
            LinearGradient(colors: [look.canvas, Color(.sRGB, red: 26 / 255, green: 23 / 255, blue: 62 / 255)], startPoint: .bottomLeading, endPoint: .topTrailing)
        } else if size.width > 0, size.height > 0, let light = GroundPainter.theme(look, shape: size.width / size.height) {
            Image(uiImage: light).resizable().interpolation(.high)
        }
    }
}
