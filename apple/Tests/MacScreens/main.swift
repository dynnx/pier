import XCTest

setvbuf(stdout, nil, _IONBF, 0)
let suite = XCTestSuite(forTestCaseClass: NSClassFromString("PierMacTests.\(CommandLine.arguments[1])") as! XCTestCase.Type)
suite.run()
let run = suite.testRun!
print("\(run.executionCount) tests, \(run.totalFailureCount) failures")
exit(run.executionCount > 0 && run.hasSucceeded ? 0 : 1)
