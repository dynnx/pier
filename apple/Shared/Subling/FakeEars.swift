import Foundation

#if DEBUG
/// For the simulator, which has no speech recognition: says what is in the JSON file or address in HARBOR_FAKE_EARS,
/// `[{"t": stream time, "end": …, "final": true, "words": [["Hola", start, end], …]}, …]`, when that part of the
/// sound has really been read.
final class FakeEars: MadeEars {
    private struct Heard { var from: Double; var end: Double; var words: [MadeWord]; var final: Bool }
    var onEvent: ((MadeEarsEvent) -> Void)?
    private var script: [Heard] = []
    private let address: URL

    static func make(_ language: String) -> MadeEars? {
        ProcessInfo.processInfo.environment["HARBOR_FAKE_EARS"].flatMap(URL.init(string:)).map(FakeEars.init)
    }
    private init(_ address: URL) { self.address = address }

    func start() {
        Task {
            guard let (data, _) = try? await URLSession.shared.data(from: address),
                  let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { onEvent?(.failed("No script.")); return }
            script = list.map { item in
                let words = (item["words"] as? [[Any]] ?? []).compactMap { w -> MadeWord? in
                    guard w.count == 3, let text = w[0] as? String, let start = (w[1] as? NSNumber)?.doubleValue, let end = (w[2] as? NSNumber)?.doubleValue else { return nil }
                    return MadeWord(text: text, start: start, end: end)
                }
                return Heard(from: (item["t"] as? NSNumber)?.doubleValue ?? 0, end: (item["end"] as? NSNumber)?.doubleValue ?? 0, words: words, final: item["final"] as? Bool ?? true)
            }
            onEvent?(.loading(0.5))
            try? await Task.sleep(for: .seconds(1))
            onEvent?(.ready)
        }
    }

    private var pushed = 0.0
    /// Where the stretch being read began, and what should come next.
    private var from = 0.0
    private var next: Double?

    func push(_ sound: Data, at stream: Double?) {
        defer { pushed += Double(sound.count / 2) / MadeSound.rate }
        guard let stream else { return }
        let end = stream + Double(sound.count / 2) / MadeSound.rate, shift = pushed - stream
        if next.map({ abs(stream - $0) > 0.5 }) ?? true { from = stream }
        next = end
        for item in script where item.end > stream && item.end <= end {
            onEvent?(.words(item.words.filter { $0.start >= from }.map { MadeWord(text: $0.text, start: $0.start + shift, end: $0.end + shift) }, final: item.final, from: item.from + shift, to: item.end + shift))
        }
    }
    func stop() { onEvent = nil }
}
#endif
