import Foundation
@main struct TestRetry {
    static func main() throws {
        var r = Retry(boot:"a")
        r.failed(0)
        precondition(!r.permits(9) && r.permits(10))
        r.failed(10)
        precondition(r.stopped && !r.permits(100000))
        r.manual()
        precondition(r.permits(11))
        r.success()
        var now = 0.0
        for delay in [10,30,60,900,900,900,1800,1800,1800] {
            r.failed(now)
            now += Double(delay)
            precondition(!r.permits(now-1) && r.permits(now))
        }
        r.failed(now)
        r = try JSONDecoder().decode(Retry.self,from:JSONEncoder().encode(r))
        r.resume(boot:"a",now:100000)
        r.manual()
        precondition(r.stopped && !r.permits(200000))
        r.resume(boot:"b",now:0)
        precondition(r.permits(0))
        r.failed(0); r.success(); r.failed(10)
        precondition(r.due == 20)
        print("OK initial retry, manual, nine intervals, service restart, reboot, reset")
    }
}
