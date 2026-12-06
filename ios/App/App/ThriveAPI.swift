import Foundation
import UIKit

/// The website's app-only endpoints (app/api/app/*). Everything shown on the
/// native screens comes from here already formatted by the website's own rules,
/// so pay, place, region and status labels cannot drift from the site.
///
/// NEVER log, show or store the access token.
enum ThriveAPI {
    static let base = "https://thrivecareer.co.uk/api/app"

    /// Design rule: skeletons for at most 10 seconds, then the error state.
    static let timeout: TimeInterval = 10

    enum Failure: Error { case signedOut, offline, server }

    static func get<T: Decodable>(_ path: String, token: String?, as type: T.Type,
                                  done: @escaping (Result<T, Failure>) -> Void) {
        send("GET", path, token: token) { result in
            switch result {
            case .failure(let f): done(.failure(f))
            case .success(let data):
                if let value = try? JSONDecoder().decode(T.self, from: data) {
                    done(.success(value))
                } else {
                    done(.failure(.server))
                }
            }
        }
    }

    static func send(_ method: String, _ path: String, token: String?,
                     json: [String: Any]? = nil,
                     done: @escaping (Result<Data, Failure>) -> Void) {
        guard let url = URL(string: base + path) else { done(.failure(.server)); return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = method
        if let token = token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let json = json {
            req.httpBody = try? JSONSerialization.data(withJSONObject: json)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        URLSession.shared.dataTask(with: req) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let result: Result<Data, Failure>
            let offlineCodes: [URLError.Code] = [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed]
            if let urlError = error as? URLError, offlineCodes.contains(urlError.code) {
                result = .failure(.offline)
            } else if status == 401 {
                result = .failure(.signedOut)
            } else if status == 200, let data = data {
                result = .success(data)
            } else {
                result = .failure(.server)
            }
            DispatchQueue.main.async { done(result) }
        }.resume()
    }
}

// MARK: - Models (the JSON lib/appApi.ts returns)

struct AppRegion: Codable, Hashable {
    let key: String
    let label: String
}

struct AppRegionCount: Codable, Hashable, Identifiable {
    let key: String
    let label: String
    let count: Int
    var id: String { key }
}

struct AppJob: Codable, Hashable, Identifiable {
    let id: String
    let title: String
    let company: String
    let place: String
    let pay: String?
    let type: String?
    let postedAt: String?
    let postedLabel: String
    let isNew: Bool
    let isClosed: Bool
    let region: AppRegion?
    let about: String
    let responsibilities: [String]
    let requirements: [String]
    let benefits: [String]
    let url: String
    // Brand pass. Optional so a copy cached by an earlier build still decodes.
    let payShort: String?
    let payLong: String?
    let facts: [String]?
    // Build 17 review. Optional for the same reason.
    let town: String?
    let category: String?
    let aboutBlocks: [AboutBlock]?
    // Job cards phase 3 (6 Dec 2026). Optional for the same reason: a copy
    // cached by build 30 has none of them and must still decode.
    let serviceCharge: Bool?
    /// NEW at 7 days (round 3b). Build 30 reads isNew (48 hours); this does not touch it.
    let isNewWeek: Bool?
    /// The website's card model, field for field (lib/appApi appCard).
    let card: AppCard?
}

/// What the website's job card draws, sent by /api/app/jobs so the two cards
/// are drawn from the same values rather than two formatters.
struct AppCard: Codable, Hashable {
    let payAmount: String?      // "£36k"
    let payUnit: String?        // "a year" / "an hour"
    let payFullAmount: String?  // "£36,000"
    let payNegotiable: Bool?
    let payLabel: String?       // "Pay, per year"
    let place: String?          // "Wiltshire"
    let contract: String?       // "Full-time, Permanent"
    let age: String?            // "4 days ago"
    let byLine: String?         // "via Goldenkeys"
    let isRecruiter: Bool?
    let initial: String?        // "G"
    let logo: String?           // https only, or nil
}

/// The card's values, with a fallback for a job cached by an earlier build
/// (no `card`), so an old offline copy still draws a sensible card.
extension AppJob {
    var cardPayAmount: String? { card != nil ? card?.payAmount : (payShort ?? pay) }
    var cardPayUnit: String? { card?.payUnit }
    var cardPayFull: String? {
        guard card != nil else { return payLong ?? pay }
        guard let full = card?.payFullAmount else { return nil }
        return (card?.payNegotiable ?? false) ? "\(full) (negotiable)" : full
    }
    var cardPayLabel: String { card?.payLabel ?? "Pay" }
    var cardPlace: String { card?.place ?? town ?? place }
    var cardContract: String? {
        if let c = card { return c.contract }
        let f = facts ?? []
        return f.isEmpty ? type : f.joined(separator: ", ")
    }
    var cardAge: String { card?.age ?? postedLabel }
    var cardByLine: String? { card?.byLine ?? (company.isEmpty ? nil : company) }
    var cardIsRecruiter: Bool { card?.isRecruiter ?? true }
    var cardInitial: String {
        if let i = card?.initial, !i.isEmpty { return i }
        return company.first(where: { $0.isLetter || $0.isNumber }).map { String($0).uppercased() } ?? "·"
    }
    var cardLogo: URL? {
        guard let s = card?.logo, s.lowercased().hasPrefix("https://") else { return nil }
        return URL(string: s)
    }
    var cardServiceCharge: Bool { (serviceCharge ?? false) && cardPayAmount != nil }
    var cardIsNew: Bool { isNewWeek ?? isNew }
}

struct AboutBlock: Codable, Hashable {
    let kind: String   // "heading" | "text"
    let text: String
}

struct AppProfile: Codable {
    let firstName: String?
    let jobTitle: String?
    // Native Profile (build 17 review, D6/D7). Optional: an older server
    // answer still decodes.
    let fullName: String?
    let town: String?
    let photoUrl: String?
    let isDiscoverable: Bool?
    let heldUntil: String?
    let complete: ProfileComplete?
    let cv: ProfileCV?
}

struct ProfileComplete: Codable, Equatable {
    let done: Int
    let total: Int
    let next: String?
}

struct ProfileCV: Codable, Equatable {
    let fileName: String
    let url: String?
    let added: String?
}

struct ShiftsResponse: Codable {
    let open: Int
}

struct JobsResponse: Codable {
    let total: Int
    let regions: [AppRegionCount]
    let jobs: [AppJob]
}

struct SavedItem: Codable, Hashable, Identifiable {
    let savedAt: String?
    let job: AppJob
    var id: String { job.id }
}

struct SavedResponse: Codable {
    let saved: [SavedItem]
}

struct AppStage: Codable, Hashable, Identifiable {
    let key: String
    let label: String
    let at: String?
    var id: String { key }
}

struct AppApplication: Codable, Hashable, Identifiable {
    let id: String
    let status: String
    let statusLabel: String
    let appliedAt: String?
    let stages: [AppStage]
    let title: String
    let company: String
    let employerId: String?
    let job: AppJob?
}

struct ApplicationsResponse: Codable {
    let applications: [AppApplication]
}

// MARK: - Dates, in the design's own wording

enum ThriveDates {
    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let isoPlain = ISO8601DateFormatter()

    static func parse(_ s: String?) -> Date? {
        guard let s = s else { return nil }
        return iso.date(from: s) ?? isoPlain.date(from: s)
    }

    private static func format(_ date: Date, _ pattern: String) -> String {
        let f = DateFormatter()
        // en_US_POSIX, not en_GB: current iOS writes en-GB September as
        // "Sept", and the design asks for "Sep". Same day and month names
        // otherwise; the order comes from the pattern, not the locale.
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Europe/London")
        f.dateFormat = pattern
        return f.string(from: date)
    }

    /// "08:12" today, "Mon 12 Oct, 18:40" before today. Never "just now".
    static func updated(_ date: Date) -> String {
        Calendar.current.isDateInToday(date) ? format(date, "HH:mm") : format(date, "EEE d MMM, HH:mm")
    }

    /// "2 DEC" — the APPLIED chip's date, as the website's card writes it.
    static func chipDay(_ date: Date?) -> String {
        guard let date = date else { return "" }
        return format(date, "d MMM").uppercased()
    }

    /// "today" or "9 Oct".
    static func day(_ date: Date?) -> String {
        guard let date = date else { return "" }
        return Calendar.current.isDateInToday(date) ? "today" : format(date, "d MMM")
    }

    /// "Fri 9 Oct".
    static func longDay(_ date: Date?) -> String {
        guard let date = date else { return "" }
        return format(date, "EEE d MMM")
    }

    static var deviceWord: String {
        #if targetEnvironment(macCatalyst)
        return "Mac"
        #else
        return UIDeviceIdiom.isPad ? "iPad" : "iPhone"
        #endif
    }
}

enum UIDeviceIdiom {
    static var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
}
