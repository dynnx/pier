@testable import Harbor
import SwiftUI
import XCTest

/// The start screen: the waves run through the whole turn, and stand still for somebody who wants no movement.
@MainActor
final class OpeningTests: XCTestCase {
    func testEveryWaveComesFromTheRightAndGoesOutAtTheLeft() {
        for wave in PierWaves.all {
            XCTAssertEqual(wave.seen(at: 0).lowerBound, 1, accuracy: 0.001)
            let steps = stride(from: 0.0, to: PierWaves.turn, by: 0.02).map(wave.seen)
            XCTAssertEqual(steps.map(\.lowerBound), steps.map(\.lowerBound).sorted(by: >)); XCTAssertEqual(steps.map(\.upperBound), steps.map(\.upperBound).sorted(by: >))
            XCTAssertGreaterThan(steps.map { $0.upperBound - $0.lowerBound }.max() ?? 0, 0.1)
            XCTAssertEqual(wave.seen(at: PierWaves.turn * 0.999).upperBound, 0, accuracy: 0.001)
            XCTAssertEqual(wave.seen(at: 0.6).lowerBound, wave.seen(at: 0.6 + PierWaves.turn * 3).lowerBound, accuracy: 0.001)
        }
    }
    func testItIsShortAndNotInATest() {
        XCTAssertFalse(PierOpening.isWanted)
        XCTAssertLessThanOrEqual(PierOpening.limit, 2.5); XCTAssertLessThan(PierOpening.least, PierOpening.limit)
    }
}
