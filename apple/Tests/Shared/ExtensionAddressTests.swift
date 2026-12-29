import XCTest
@testable import Harbor

/// An extension may reach the web, never this device or the home network, however the address is written.
final class ExtensionAddressTests: XCTestCase {
    private let home = [
        "localhost", "LOCALHOST", "localhost.", "nas.local", "nas.local.", "router.lan", "nas",
        "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.50", "192.168.1.50.", "100.64.0.1", "169.254.1.1", "0.0.0.0",
        "3232235777", "0xc0a80101", "0xc0.0xa8.1.1", "0300.0250.1.1", "192.168.257", "127.1",
        "::", "::1", "fe80::1", "fc00::1", "FD12::1", "::192.168.1.1", "::ffff:192.168.1.1", "::ffff:c0a8:101", "::ffff:0:192.168.1.1",
        "64:ff9b::192.168.1.1", "64:ff9b::c0a8:101", "64:ff9b:1::1", "2002:c0a8:101::", "[2002:c0a8:101::1]",
    ]
    private let web = [
        "example.com", "example.com.", "fdroid.org", "fc2.com", "local.example.com", "8.8.8.8", "192.169.1.1",
        "2606:4700:4700::1111", "2606:4700::ffff:c0a8:101", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1",
    ]

    func testHomeAddressesAreRefused() {
        for host in home {
            XCTAssertFalse(MangaScript.isPublic(host), host)
            XCTAssertFalse(ForeignWeb.isPublic(host: host), host)
        }
    }

    func testOrdinaryAddressesKeepWorking() {
        for host in web {
            XCTAssertTrue(MangaScript.isPublic(host), host)
            XCTAssertTrue(ForeignWeb.isPublic(host: host), host)
        }
    }

    /// The Mac's own name for itself answers with a home address, the way a public name can.
    func testANameIsFollowedToItsAddress() async {
        let home = await ForeignWeb.resolvesPublicly("localhost")
        XCTAssertFalse(home)
        let web = await MangaScript.leadsOut("8.8.8.8")
        XCTAssertTrue(web)
        let nas = await MangaScript.leadsOut("nas.local.")
        XCTAssertFalse(nas)
    }
}
