import CoreGraphics
import Foundation

/// The colours of a piece of artwork, made dark enough to sit behind a page. The same limits as the desktop's lib/living-color.ts.
enum ArtPalette {
    typealias RGB = SIMD3<Double>

    /// Text stays readable over them: the quietest grey keeps 4.5:1 on anything this dark.
    static let maxLuminance = 0.025

    static func luminance(_ c: RGB) -> Double { luminance(linear: linear(c)) }

    /// The same hue, dark. Already dark colours are lifted a little. A third of the way to grey: a page of pure red is too loud.
    static func tone(_ c: RGB, target: Double = maxLuminance) -> RGB? {
        let line = linear(c), light = luminance(linear: line)
        guard light > 0 else { return nil }
        let scale = min(target / light, 3) * 0.97
        let toned = (line * 0.68 + RGB(repeating: light * 0.32)) * scale
        return RGB(encoded(toned.x), encoded(toned.y), encoded(toned.z))
    }

    /// The strongest colours, most of it first. Black, white and grey only count when there is nothing else.
    static func colors(_ pixels: [RGB], count: Int = 4) -> [RGB] {
        var sums = [Int: (sum: RGB, weight: Double)]()
        for p in pixels {
            let top = p.max(), low = p.min(), chroma = top - low
            let isGrey = chroma < 0.08 || top < 0.08
            let weight = isGrey ? 0.02 : chroma
            let key = isGrey ? -1 : Int(hue(p) * 12) % 12
            let old = sums[key] ?? (.zero, 0)
            sums[key] = (old.sum + p * weight, old.weight + weight)
        }
        return sums.sorted { ($0.value.weight, $1.key) > ($1.value.weight, $0.key) }.prefix(count).map { $0.value.sum / $0.value.weight }
    }

    static func colors(of image: CGImage, count: Int = 4) -> [RGB] {
        let side = 32
        guard let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return [] }
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let bytes = context.data?.assumingMemoryBound(to: UInt8.self) else { return [] }
        return colors((0..<side * side).map { i in RGB(Double(bytes[i * 4]), Double(bytes[i * 4 + 1]), Double(bytes[i * 4 + 2])) / 255 }, count: count)
    }

    private static func hue(_ c: RGB) -> Double {
        let top = c.max(), chroma = top - c.min()
        guard chroma > 0 else { return 0 }
        let h = top == c.x ? (c.y - c.z) / chroma : top == c.y ? (c.z - c.x) / chroma + 2 : (c.x - c.y) / chroma + 4
        return (h < 0 ? h + 6 : h) / 6
    }

    private static func luminance(linear c: RGB) -> Double { c.x * 0.2126 + c.y * 0.7152 + c.z * 0.0722 }
    private static func linear(_ c: RGB) -> RGB { RGB(linear(c.x), linear(c.y), linear(c.z)) }
    private static func linear(_ s: Double) -> Double { s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
    private static func encoded(_ v: Double) -> Double { min(max(v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055, 0), 1) }
}
