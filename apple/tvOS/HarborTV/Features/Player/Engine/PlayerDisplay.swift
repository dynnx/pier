import AVKit
import CoreMedia
import UIKit

/// Asks tvOS to switch the TV to the video's frame rate and dynamic range ("Match Content" in tvOS Settings).
@MainActor
enum PlayerDisplay {
    /// True when the Apple TV and the connected display can show HDR in the current video mode.
    static var supportsHDR: Bool { AVPlayer.eligibleForHDRPlayback }

    private static var window: UIWindow? { PlayerWindow.main }

    /// The window's display manager. The simulator's windows do not implement it, so check before asking.
    private static var manager: AVDisplayManager? {
        guard let window, window.responds(to: NSSelectorFromString("avDisplayManager")) else { return nil }
        return window.avDisplayManager
    }

    /// True when the TV can be asked to change mode, so a video should wait for the answer before it shows.
    static var canMatch: Bool {
        #if DEBUG
        if fakeSwitchSeconds != nil { return true }
        #endif
        return manager?.isDisplayCriteriaMatchingEnabled == true
    }

    /// True while the TV changes picture mode; the screen is black for that time.
    static var isSwitching: Bool {
        #if DEBUG
        if let fakeSwitchUntil, Date() < fakeSwitchUntil { return true }
        #endif
        return manager?.isDisplayModeSwitchInProgress == true
    }

    /// The mode last asked for, so asking for the same mode again (the next episode) is not treated as a switch.
    private static var applied: String?
    static var isApplied: Bool { applied != nil }

    /// Asks for the video's mode. Returns true when that is a different mode than before, so a switch may follow.
    @discardableResult
    static func match(video: PlayerVideoParams, fps: Double, hdrOutput: Bool) -> Bool {
        let hdr = hdrOutput && video.isHDR
        let rate = standardRate(fps)
        let key = "\(rate)-\(hdr ? video.gamma : "sdr")"
        #if DEBUG
        if let fakeSwitchSeconds {
            guard key != applied else { return false }
            applied = key
            // Like a real TV: the switch starts a moment after the request and blanks the screen for a while.
            fakeSwitchUntil = Date().addingTimeInterval(fakeSwitchSeconds)
            return true
        }
        #endif
        guard let manager, manager.isDisplayCriteriaMatchingEnabled else { return false }
        var extensions: [CFString: Any] = [:]
        if hdr {
            extensions[kCMFormatDescriptionExtension_ColorPrimaries] = kCMFormatDescriptionColorPrimaries_ITU_R_2020
            extensions[kCMFormatDescriptionExtension_TransferFunction] = video.gamma == "hlg"
                ? kCMFormatDescriptionTransferFunction_ITU_R_2100_HLG : kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ
            extensions[kCMFormatDescriptionExtension_YCbCrMatrix] = kCMFormatDescriptionYCbCrMatrix_ITU_R_2020
        } else {
            extensions[kCMFormatDescriptionExtension_ColorPrimaries] = kCMFormatDescriptionColorPrimaries_ITU_R_709_2
            extensions[kCMFormatDescriptionExtension_TransferFunction] = kCMFormatDescriptionTransferFunction_ITU_R_709_2
            extensions[kCMFormatDescriptionExtension_YCbCrMatrix] = kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2
        }
        var description: CMFormatDescription?
        CMVideoFormatDescriptionCreate(allocator: kCFAllocatorDefault, codecType: kCMVideoCodecType_HEVC,
                                       width: Int32(max(16, video.width)), height: Int32(max(16, video.height)),
                                       extensions: extensions as CFDictionary, formatDescriptionOut: &description)
        guard let description else { return false }
        manager.preferredDisplayCriteria = AVDisplayCriteria(refreshRate: rate, formatDescription: description)
        defer { applied = key }
        return key != applied
    }

    static func reset() {
        applied = nil
        #if DEBUG
        fakeSwitchUntil = nil
        #endif
        manager?.preferredDisplayCriteria = nil
    }

    #if DEBUG
    /// Development aid: `HARBOR_FAKE_DISPLAY_SWITCH=<seconds>` acts out a TV mode switch in the simulator.
    private static let fakeSwitchSeconds = ProcessInfo.processInfo.environment["HARBOR_FAKE_DISPLAY_SWITCH"].flatMap(Double.init)
    private static var fakeSwitchUntil: Date?
    #endif

    /// Snaps a measured frame rate to the nearest broadcast rate; 0 leaves the refresh rate alone.
    private static func standardRate(_ fps: Double) -> Float {
        guard fps > 10 else { return 0 }
        let rates: [Double] = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]
        let nearest = rates.min { abs($0 - fps) < abs($1 - fps) } ?? fps
        return abs(nearest - fps) < 0.6 ? Float(nearest) : 0
    }
}
