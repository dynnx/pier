import Foundation
import UIKit
import WebKit

/// Subtitles made from the sound, for films in the player (a channel goes to `SublingChannelEars`): Subling's own `ios/ios-ears.js` asks here what the extension
/// asks its listening page in Chrome, and the words go back to the same made.js. The sound is read by `MadeSound` over a
/// connection of its own, ahead of the picture, and turned into words on this iPhone.
///
///   → { do: "start", id, lang, t }   { do: "at", id, t, paused }   { do: "stop", id }
///   ← { id, type: "state", phase, … }   { id, type: "text", words, heard, job }   { id, type: "error", code, message }
@MainActor
final class SublingEars: NSObject, WKScriptMessageHandlerWithReply {
    weak var vm: (any SublingStage)?
    weak var webView: WKWebView?

    /// The same for a live channel.
    let channel = SublingChannelEars()

    private var id = ""
    /// The languages whose speech files were refused since the app was opened; a channel doesn't ask for them again by itself.
    static var refused: Set<String> = []
    private var isByHand = false
    /// Whether to ask for the speech files. A channel starts by itself: that never puts the question to a child.
    static func asks(_ language: String, isLive: Bool, isByHand: Bool, isChild: Bool) -> Bool {
        !isLive || isByHand || (!isChild && !refused.contains(language))
    }
    private var listener: MadeListener?
    private var base = 0.0
    private var job = 1
    private var seeking: (to: Double, at: Date)?
    private var fileEnded = false
    private var hungrySince: Date?
    private var hungryTimes = 0
    /// How far ahead of the picture the sound is read, in seconds.
    private static let ahead = 75.0

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        replyHandler(nil, nil)
        guard let m = message.body as? [String: Any], let what = m["do"] as? String, let id = m["id"] as? String else { return }
        switch what {
        case "start": start(id, String((m["lang"] as? String ?? "").prefix(12)), from: (m["t"] as? NSNumber)?.doubleValue ?? 0)
        case "at": if id == self.id { follow((m["t"] as? NSNumber)?.doubleValue ?? 0) }
        case "stop": if id == self.id { stop() }
        case "hand": isByHand = true
        default: break
        }
    }

    func stop() {
        id = ""
        channel.stop()
        listener?.stop()
        listener = nil
        seeking = nil
        fileEnded = false
        hungrySince = nil
        hungryTimes = 0
    }

    private func start(_ id: String, _ language: String, from time: Double) {
        stop()
        self.id = id
        let isLive = vm?.isLive == true, isByHand = isByHand
        self.isByHand = false
        if isLive, let problem = channel.problem() { return fail(problem) }
        Task {
            #if DEBUG
            if let fake = FakeEars.make(language) { return isLive ? listen(to: language) : hear(with: fake, language, from: time) }
            #endif
            guard MadeSound.isSupported else { return fail("This build can't read sound.") }
            if let problem = await AppleEars.problem(language) { if self.id == id { fail(problem) }; return }
            if await !AppleEars.installed(language) {
                guard self.id == id else { return }
                var isWanted = false
                if Self.asks(language, isLive: isLive, isByHand: isByHand, isChild: KidsGate.isActive) {
                    isWanted = await mayDownload(language)
                    if isWanted { Self.refused.remove(language) } else { Self.refused.insert(language) }
                }
                guard isWanted else {
                    if self.id == id { fail("The speech files were not downloaded.") }
                    return
                }
            }
            if isLive { if self.id == id { listen(to: language) }; return }
            guard self.id == id, let ears = AppleEars.make(language, live: false) else { return }
            hear(with: ears, language, from: time)
        }
    }

    /// A film, from `time` on.
    private func hear(with ears: MadeEars, _ language: String, from time: Double) {
        guard let vm else { return }
        var source = MadeSound.Source(url: vm.currentURL, headers: vm.currentHeaders)
        source.start = time
        source.language = vm.audioTracks.first(where: \.isSelected)?.lang
        let listener = MadeListener(language: language, ears: ears)
        listener.onEvent = { [weak self, id] event in MainActor.assumeIsolated { if self?.id == id { self?.handle(event) } } }
        self.listener = listener
        listener.allow(Self.ahead / 2)
        listener.start(source)
    }

    private func listen(to language: String) {
        channel.start(language) { [weak self] message in
            guard let self else { return }
            if let problem = message["problem"] as? String { fail(problem) } else { post(message) }
        }
    }

    /// Nothing is downloaded without a yes.
    private func mayDownload(_ language: String) async -> Bool {
        var top = webView?.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        guard let top else { return false }
        let name = Locale(identifier: "en").localizedString(forIdentifier: language) ?? language
        return await withCheckedContinuation { go in
            let alert = UIAlertController(title: "Download speech files for \(name)?",
                message: "Subling writes subtitles by listening to the \(vm?.isLive == true ? "channel" : "movie") on this iPhone. Apple's speech files for this language are downloaded once. The sound stays on this iPhone.",
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Not now", style: .cancel) { _ in go.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "Download", style: .default) { _ in go.resume(returning: true) })
            top.present(alert, animated: true)
        }
    }

    private func handle(_ event: MadeListener.Event) {
        switch event {
        case .loading(let progress):
            var m: [String: Any] = ["type": "state", "phase": "loading"]
            if let progress { m["progress"] = progress }
            post(m)
        case .opened(let opened):
            base = opened.startTime
            post(["type": "state", "phase": "listening"])
        case .words(let words, let final, let heard):
            guard final, !words.isEmpty, let clock = listener?.clock else { return }
            let video = { (s: Double) in ((clock.video(s) - self.base) * 1000).rounded() / 1000 }
            post(["type": "text", "words": words.map { [$0.text, video($0.start), video($0.end)] as [Any] }, "heard": video(heard), "job": job])
        case .broken: job += 1
        case .ended: fileEnded = true
        case .failed(let message): fail("Subling stopped listening. \(message)")
        }
    }

    /// Reads on as the picture goes on; waits while the picture itself is short of data.
    private func follow(_ position: Double) {
        guard let listener, let vm else { return }
        if vm.isBuffering, !vm.isPaused, !vm.isSeeking {
            if hungrySince == nil { hungrySince = Date(); hungryTimes += 1; listener.allow(0) }
            if hungryTimes > 4 { fail("The picture kept stopping, so Subling stopped listening. The connection is too slow to read the sound ahead.") }
            return
        }
        hungrySince = nil
        let clock = listener.clock, time = position + base
        if let target = seeking {
            if clock.sound(target.to + 0.4) == nil, Date().timeIntervalSince(target.at) < 20 { return }
            seeking = nil
        }
        let until = clock.readUntil(from: time)
        if let edge = clock.edge, abs(until - edge) < 1 {
            if !fileEnded { listener.allow(clock.end + max(0, Self.ahead - (until - time))) }
        } else if until - time < 20, vm.duration <= 0 || until < base + vm.duration - 3, clock.end > 0 {
            seeking = (until, Date())
            fileEnded = false
            listener.seek(until)
            listener.allow(clock.end + Self.ahead / 2)
        }
    }

    private func fail(_ message: String) {
        post(["type": "error", "code": "sound", "message": message])
        stop()
    }

    private func post(_ m: [String: Any]) {
        webView?.callAsyncJavaScript("if (globalThis.__slEars) globalThis.__slEars(m); return 1;", arguments: ["m": m.merging(["id": id]) { a, _ in a }],
                                     in: nil, in: SublingRuntime.shared.world, completionHandler: nil)
    }
}
