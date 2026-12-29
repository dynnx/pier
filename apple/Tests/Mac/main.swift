import XCTest

setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(name: "Pier")
for name in CommandLine.arguments.dropFirst() {
    suite.addTest(XCTestSuite(forTestCaseClass: NSClassFromString("PierMacTests.\(name)") as! XCTestCase.Type))
}
suite.run()
let run = suite.testRun!
print("\(run.executionCount) tests, \(run.totalFailureCount) failures")
// The settings of this run only (ProfileSpace.suite).
let settings = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Preferences")
for file in (try? FileManager.default.contentsOfDirectory(atPath: settings.path)) ?? [] where file.hasPrefix("pier.mac-tests.\(ProcessInfo.processInfo.processIdentifier).") {
    try? FileManager.default.removeItem(at: settings.appending(path: file))
}
exit(run.executionCount > 0 && run.hasSucceeded ? 0 : 1)
