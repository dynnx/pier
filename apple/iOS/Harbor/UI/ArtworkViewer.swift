import SwiftUI

/// A poster or cover that opens over the whole screen: pinch or double-tap to look closer, tap or pull down to go back.
struct ArtworkButton<Content: View>: View {
    let url: URL?
    let title: String
    /// Covers of manga and books come through their own loader, which knows the sources' sign-ins.
    var isCover = false
    @ViewBuilder let content: () -> Content

    @State private var isOpen = false
    @Namespace private var space

    var body: some View {
        if let url {
            Button { Haptics.tap(); isOpen = true } label: { content().contentShape(Rectangle()) }
                .buttonStyle(.pressScale)
                .accessibilityLabel(isCover ? "Cover of \(title)" : "Poster of \(title)")
                .accessibilityHint("Shows it full screen")
                .matchedTransitionSource(id: url, in: space)
                .fullScreenCover(isPresented: $isOpen) {
                    ArtworkViewer(url: url, title: title, isCover: isCover).navigationTransition(.zoom(sourceID: url, in: space))
                }
        } else {
            content().accessibilityHidden(true)
        }
    }
}

struct ArtworkViewer: View {
    let url: URL
    let title: String
    let isCover: Bool

    @State private var image: UIImage?
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.displayScale) private var scale

    var body: some View {
        ZStack {
            Color.black
            if let image {
                MangaZoomableImage(images: [image]) { _ in dismiss() }
                    .accessibilityElement()
                    .accessibilityLabel(isCover ? "Cover of \(title)" : "Poster of \(title)")
                    .accessibilityAddTraits(.isImage)
            } else if failed {
                Text("The picture didn't load.").foregroundStyle(.white.opacity(0.7))
            } else {
                ProgressView().tint(.white)
            }
        }
        .ignoresSafeArea()
        .overlay(alignment: .topLeading) {
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.callout.weight(.semibold)).foregroundStyle(.white).shadow(color: .black.opacity(0.6), radius: 4)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Close")
            .padding(.leading, 8)
        }
        .statusBarHidden()
        .alwaysDark()
        .task(id: url) { await load() }
    }

    /// What the page already has first, then the sharpest one there is.
    private func load() async {
        image = await picture(url, points: isCover ? 220 : 260)
        for sharp in [Self.larger(url), url].compactMap(\.self) {
            if let found = await picture(sharp, points: 900) { image = found; return }
            if Task.isCancelled { return }
        }
        failed = image == nil
    }

    private func picture(_ url: URL, points: CGFloat) async -> UIImage? {
        let px = Int(points * min(scale, 3))
        return isCover ? await MangaImageLoader.shared.image(url, widthPx: px) : await ImagePipeline.shared.image(url, maxPixel: px)
    }

    /// The same picture in the biggest size its site keeps, for the sites that name the size in the address.
    static func larger(_ url: URL) -> URL? {
        let text = url.absoluteString
        var big = text
        switch url.host() ?? "" {
        case "image.tmdb.org": big = text.replacing(/\/t\/p\/[wh]\d+\//, with: "/t/p/original/")
        case "images.metahub.space", "live.metahub.space": big = text.replacing(/\/poster\/(small|medium)\//, with: "/poster/large/")
        case "s4.anilist.co": big = text.replacing(/\/cover\/(small|medium)\//, with: "/cover/large/")
        case "covers.openlibrary.org": big = text.replacing(/-[SM]\.jpg/, with: "-L.jpg")
        default: break
        }
        return big == text ? nil : URL(string: big)
    }
}
