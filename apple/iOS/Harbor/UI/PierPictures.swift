import CoreImage
import ImageIO
import SwiftUI
import UIKit

/// The pictures that come with Pier (Resources/Pictures), read from their files: asset catalogs don't take webp.
/// They are there without internet, and only as large in memory as they are shown.
enum PierPictures {
    /// "sports/golf" or "welcome/day".
    static func url(_ name: String) -> URL? { Bundle.main.url(forResource: name, withExtension: "webp", subdirectory: "Pictures") }

    private static let cache: NSCache<NSString, UIImage> = { let c = NSCache<NSString, UIImage>(); c.totalCostLimit = 60 << 20; return c }()

    /// `pixels`: the longer side. `isPrint`: gray and bright, to be printed in two teams' colors.
    static func image(_ name: String, pixels: Int = 1400, isPrint: Bool = false) -> UIImage? {
        let key = "\(name) \(pixels) \(isPrint)" as NSString
        if let kept = cache.object(forKey: key) { return kept }
        guard let url = url(name), let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              var picture = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceShouldCacheImmediately: true,
                                                                            kCGImageSourceThumbnailMaxPixelSize: pixels] as CFDictionary) else { return nil }
        if isPrint { picture = printed(picture) ?? picture }
        let image = UIImage(cgImage: picture)
        cache.setObject(image, forKey: key, cost: picture.width * picture.height * 4)
        return image
    }

    /// grayscale(1) contrast(1.15) brightness(1.5), as the computers do it: on the values as they are, not on linear light.
    private static func printed(_ picture: CGImage) -> CGImage? {
        let k: CGFloat = 1.15 * 1.5, shift: CGFloat = (0.5 - 0.5 * 1.15) * 1.5
        let gray = CIVector(x: 0.2126 * k, y: 0.7152 * k, z: 0.0722 * k)
        let image = CIImage(cgImage: picture, options: [.colorSpace: NSNull()]).applyingFilter("CIColorMatrix", parameters: [
            "inputRVector": gray, "inputGVector": gray, "inputBVector": gray, "inputBiasVector": CIVector(x: shift, y: shift, z: shift),
        ]).applyingFilter("CIColorClamp")
        return CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()]).createCGImage(image, from: image.extent)
    }
}

/// One of them, filling its place.
struct PierPicture: View {
    let name: String
    var pixels = 1400
    var isPrint = false

    var body: some View {
        // The picture takes no part in the layout, whatever its shape.
        Color.clear.overlay {
            if let image = PierPictures.image(name, pixels: pixels, isPrint: isPrint) { Image(uiImage: image).resizable().scaledToFill() }
        }
        .clipped()
        .accessibilityHidden(true)
    }
}

extension Color {
    /// "e20520"
    init(pier hex: String) {
        let v = UInt32(hex, radix: 16) ?? 0
        self.init(.sRGB, red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255, opacity: 1)
    }
}
