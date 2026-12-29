import Foundation

/// "Support Pier": one link for both apps (Settings > About and the Acknowledgements / third-party notices page).
/// Only the handle "dynnx" is shown. No nags, no pop-ups, nothing locked.
enum SupportPier {
    static let link = "https://github.com/sponsors/dynnx"
    static var url: URL { URL(string: link)! }
    /// What the Apple TV shows under its QR code.
    static let shortLink = "github.com/sponsors/dynnx"
    static let title = "Support Pier"
    static let note = "Pier is free and made by one person. If you enjoy it, you can support development."
}
