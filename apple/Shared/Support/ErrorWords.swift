import Foundation

extension Error {
    /// The sentence each app has always shown for an error, for code shared by both apps:
    /// the iPhone's `plainWords` (Core/Support.swift), the Apple TV's `plainMessage` (Core/Net/HTTP.swift).
    var sharedWords: String {
        #if os(tvOS)
        plainMessage
        #else
        plainWords
        #endif
    }
}
