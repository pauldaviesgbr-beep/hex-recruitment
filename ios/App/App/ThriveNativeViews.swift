import SwiftUI

// The native candidate screens: Jobs, job detail, Saved, Applications and
// application detail (design_handoff_ios_native_layer, §A, §B and the 14 Oct
// addendum). Every list is a NavigationSplitView, so it is a push stack on a
// phone and two panes at ≥768px on iPad, from one piece of code.
//
// FONTS: Bricolage Grotesque and Inter are not bundled in the app yet, so the
// system font stands in at the design's sizes and weights.

// MARK: - Tokens (all already in the brand; see the handoff's token table)

enum TC {
    static let navy = Color(red: 15/255, green: 23/255, blue: 42/255)       // #0F172A
    static let yellow = Color(red: 1, green: 229/255, blue: 0)               // #FFE500
    static let ink2 = Color(red: 51/255, green: 65/255, blue: 85/255)        // #334155
    static let muted = Color(red: 100/255, green: 116/255, blue: 139/255)    // #64748b
    static let soft = Color(red: 148/255, green: 163/255, blue: 184/255)     // #94a3b8
    static let border = Color(red: 223/255, green: 227/255, blue: 234/255)   // #DFE3EA
    static let hairline = Color(red: 238/255, green: 240/255, blue: 244/255) // #EEF0F4
    static let page = Color(red: 246/255, green: 247/255, blue: 249/255)     // #F6F7F9
    static let bannerText = Color(red: 220/255, green: 227/255, blue: 237/255) // #DCE3ED
    static let warning = Color(red: 180/255, green: 83/255, blue: 9/255)     // #B45309
    // Job cards round 3b, the website's exact values.
    static let deepBlue = Color(red: 30/255, green: 58/255, blue: 138/255)   // #1E3A8A titles
    static let payBox = Color(red: 232/255, green: 238/255, blue: 251/255)   // #E8EEFB pay box
}

/// Pill colours from the website's own stepper (app/applications/page.module.css).
func statusColours(_ status: String) -> (bg: Color, fg: Color) {
    func hex(_ v: UInt32) -> Color {
        Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
    // Design R3 (build 17 review).
    switch status {
    case "viewed", "shortlisted": return (hex(0xE0EBFF), hex(0x1D4ED8))
    case "interview", "offer", "hired": return (TC.navy, .white)
    case "rejected", "withdrawn": return (hex(0xF6F7F9), hex(0x64748B))
    default: return (hex(0xEEF0F4), hex(0x334155))
    }
}

// MARK: - Shared pieces

struct LargeTitle: View {
    let title: String
    let subline: String?
    /// Something on the title's own row, right-aligned (e.g. "Sign in"),
    /// so it does not cost a row of its own above the title.
    var trailing: AnyView? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(.inter(32, .bold)).tracking(-0.8).foregroundColor(TC.navy)
                Spacer(minLength: 8)
                if let trailing = trailing { trailing }
            }
            if let s = subline, !s.isEmpty {
                Text(s).font(.inter(16)).foregroundColor(TC.ink2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20).padding(.top, 4).padding(.bottom, 14)
    }
}

/// The navy "No signal" banner (A3, B4, B7).
struct NavyBanner: View {
    let heading: String
    let message: String
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "wifi.slash").font(.system(size: 20, weight: .semibold)).foregroundColor(.white)
            VStack(alignment: .leading, spacing: 4) {
                Text(heading).font(.inter(17, .semibold)).foregroundColor(.white)
                Text(message).font(.inter(16)).foregroundColor(TC.bannerText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 14).padding(.horizontal, 16)
        .background(TC.navy).cornerRadius(14)
        .padding(.horizontal, 16).padding(.bottom, 10)
    }
}

struct PrimaryButton: View {
    let title: String
    var yellow = false
    var height: CGFloat = 52
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).font(.inter(17, .semibold))
                .frame(maxWidth: .infinity, minHeight: height)
                .foregroundColor(yellow ? TC.navy : .white)
                .background(yellow ? TC.yellow : TC.navy).cornerRadius(14)
        }.buttonStyle(.plain)
    }
}

struct OutlineButton: View {
    let title: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).font(.inter(17, .semibold)).foregroundColor(TC.navy)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Color.white)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(TC.navy, lineWidth: 1.5))
        }.buttonStyle(.plain)
    }
}

/// Empty and error states (A4, B1, B5).
struct EmptyState<Buttons: View>: View {
    let symbol: String
    var symbolColour: Color = TC.navy
    let heading: String
    let message: String
    @ViewBuilder let buttons: () -> Buttons
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Image(systemName: symbol).font(.system(size: 28, weight: .semibold)).foregroundColor(symbolColour)
            Text(heading).font(.inter(22, .semibold)).foregroundColor(TC.navy)
            Text(message).font(.inter(16)).foregroundColor(TC.ink2).fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 10) { buttons() }.padding(.top, 6)
        }
        .padding(20)
        .frame(maxWidth: 640, alignment: .leading)
    }
}

/// Three skeleton cards: the loading state. No spinner anywhere.
struct SkeletonCards: View {
    @State private var dim = false
    var body: some View {
        VStack(spacing: 10) {
            ForEach(0..<3, id: \.self) { _ in
                VStack(alignment: .leading, spacing: 10) {
                    RoundedRectangle(cornerRadius: 6).fill(TC.hairline).frame(height: 18).frame(maxWidth: 240)
                    RoundedRectangle(cornerRadius: 6).fill(TC.hairline).frame(height: 14).frame(maxWidth: 180)
                    RoundedRectangle(cornerRadius: 6).fill(TC.hairline).frame(height: 14).frame(maxWidth: 120)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16).background(Color.white).cornerRadius(16)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(TC.border, lineWidth: 1))
            }
        }
        .padding(.horizontal, 16)
        .opacity(dim ? 0.55 : 1)
        .onAppear { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { dim = true } }
    }
}

extension View {
    /// A card row inside a List: no separator, page background, 16px sides.
    func cardRow() -> some View {
        self.listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
    }
    func plainRow() -> some View {
        self.listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
    }
}

struct Card<Content: View>: View {
    var selected = false
    var closed = false
    @ViewBuilder let content: () -> Content
    var body: some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Color.white)
            .cornerRadius(16)
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(selected ? TC.navy : TC.border, lineWidth: selected ? 1.5 : 1)
            )
            // H6: a closed job carries a 3px warning edge on the left.
            .overlay(alignment: .leading) {
                if closed { Rectangle().fill(TC.warning).frame(width: 3).padding(.vertical, 1) }
            }
            .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}

struct BookmarkButton: View {
    @ObservedObject var store: ThriveStore
    let job: AppJob
    var tint: Color = TC.navy
    var body: some View {
        let on = store.isSaved(job.id)
        Button { store.toggleSave(job) } label: {
            Image(systemName: on ? "bookmark.fill" : "bookmark")
                .font(.inter(22, .regular)).foregroundColor(tint)
                .frame(width: 44, height: 44)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(on ? "Remove from saved" : "Save this job")
    }
}

/// Save beside Apply, in words (Paul on the iPad: "the save button isn't an
/// obvious find"). A bare bookmark in the corner of the bar said nothing; this
/// says Save, and Saved once it is. Outline, because yellow is Apply's alone.
struct SaveJobButton: View {
    @ObservedObject var store: ThriveStore
    let job: AppJob
    var onNavy = false
    var body: some View {
        let on = store.isSaved(job.id)
        Button { store.toggleSave(job) } label: {
            HStack(spacing: 8) {
                Image(systemName: on ? "bookmark.fill" : "bookmark").font(.system(size: 17, weight: .semibold))
                Text(on ? "Saved" : "Save").font(.inter(17, .semibold))
            }
            .foregroundColor(onNavy ? .white : TC.navy)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(onNavy ? Color.clear : Color.white)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(onNavy ? Color.white.opacity(0.7) : TC.navy, lineWidth: 1.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(on ? "Saved. Tap to remove from Saved" : "Save this job")
    }
}

/// THE iPAD'S TWO PANES, DRAWN FLAT. NavigationSplitView's sidebar floats as a
/// rounded card on iOS 26, with a white strip above its navy band (seen on
/// Paul's iPad, 18 Oct 2026). Here the list is a plain 400pt column, a hairline,
/// then the detail. An empty list takes the whole width (design: "an empty
/// list joins the two panes into one column"). Phones keep the system split.
struct PadSplit<Sidebar: View, Detail: View>: View {
    var joined = false
    @ViewBuilder let sidebar: () -> Sidebar
    @ViewBuilder let detail: () -> Detail
    var body: some View {
        if joined {
            sidebar()
        } else {
            // The list takes 40% of the width, 320–400pt. A fixed 400 left a
            // portrait 10.2-inch iPad's job page only ~410pt: "crammed" (Paul).
            GeometryReader { g in
                HStack(spacing: 0) {
                    sidebar().frame(width: min(400, max(320, g.size.width * 0.4)))
                    Rectangle().fill(TC.border).frame(width: 1).ignoresSafeArea(edges: .top)
                    NavigationStack { detail() }.frame(maxWidth: .infinity)
                }
            }
        }
    }
}

/// A compact job card as a List row (round 3b): 4pt above and below, so 8pt
/// between cards, 16pt either side, no separator, the page showing through.
extension View {
    func cardRow() -> some View {
        self.listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

/// The open row on iPad: a #F6F7F9 fill and a 3pt navy left edge.
extension View {
    func padSelected(_ on: Bool) -> some View {
        self.overlay(alignment: .leading) { if on { Rectangle().fill(TC.navy).frame(width: 3) } }
            .listRowBackground(on ? TC.page : Color.white)
    }
}

// MARK: - The job card, round 3b (6 Dec 2026)
//
// The website's card, drawn natively from the same values (/api/app/jobs
// `card`). The compact card is DenseJobRow (ThriveHome.swift); the large
// card's top half is JobLargeHead, the head of the job detail.
// (The old SwiftUI JobCard that sat here was unused; the 3b README removes it.)

/// One chip slot at the start of the meta line: Shortlisted, then Applied,
/// then New. The website's StateChip, natively.
struct CardChip: View {
    @ObservedObject var store: ThriveStore
    let job: AppJob
    var body: some View {
        let app = store.applications.first { $0.job?.id == job.id }
        if let app = app, app.status == "shortlisted" {
            chipText("SHORTLISTED").foregroundColor(.white)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(TC.navy).cornerRadius(5)
        } else if let app = app {
            let d = ThriveDates.chipDay(ThriveDates.parse(app.appliedAt))
            chipText(d.isEmpty ? "APPLIED" : "APPLIED \(d)").foregroundColor(TC.navy)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(TC.navy, lineWidth: 1.5))
        } else if job.cardIsNew {
            chipText("NEW").foregroundColor(TC.navy)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(TC.yellow).cornerRadius(5)
        }
    }
    private func chipText(_ s: String) -> Text {
        Text(s).font(.inter(12, .semibold)).tracking(0.72)
    }
}

/// THE RECRUITER BADGE (Paul's decision, 6 Dec 2026). The logo in a white
/// square with a 1px #DFE3EA border, fitted with 4px padding; the one-letter
/// navy tile underneath it, which is all that shows while the logo loads, if
/// it fails, or with no signal and no cached copy. Never an empty square.
/// AsyncImage uses the shared URL cache, so a logo the server marks cacheable
/// is still there in airplane mode; one marked no-cache falls back to the tile.
struct RecruiterBadgeView: View {
    let logo: URL?
    let initial: String
    let name: String
    var size: CGFloat = 40
    var body: some View {
        let radius: CGFloat = size >= 44 ? 11 : 10
        ZStack {
            RoundedRectangle(cornerRadius: radius).fill(TC.navy)
            Text(initial).font(.inter(size >= 44 ? 19 : 17, .bold)).foregroundColor(TC.yellow)
            if let url = logo {
                AsyncImage(url: url) { phase in
                    if case .success(let image) = phase {
                        image.resizable().scaledToFit()
                            .padding(4)
                            .frame(width: size, height: size)
                            .background(Color.white)
                            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(TC.border, lineWidth: 1))
                    } else {
                        // Loading or failed: the letter tile beneath shows.
                        Color.clear
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: radius))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
    }
}

/// The large card's top half, without its border or buttons (design 08 and
/// 09): badge + recruiter · posted, the chip; the title; the pay panel; the
/// facts. White, on the job detail. `pad` is the iPad item pane.
struct JobLargeHead: View {
    @ObservedObject var store: ThriveStore
    let job: AppJob
    var pad = false
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 10) {
                RecruiterBadgeView(logo: job.cardLogo, initial: job.cardInitial, name: job.company, size: pad ? 44 : 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(job.company).font(.inter(pad ? 16 : 15, .semibold)).foregroundColor(TC.navy)
                        .fixedSize(horizontal: false, vertical: true)
                    Text([job.cardIsRecruiter ? "Recruiter" : "Employer", job.cardAge.isEmpty ? nil : "posted \(job.cardAge)"]
                            .compactMap { $0 }.joined(separator: " · "))
                        .font(.inter(14)).foregroundColor(TC.muted)
                }
                Spacer(minLength: 8)
                CardChip(store: store, job: job)
            }

            // The website's large title: 700, #1E3A8A, 27 on a phone, 32 from
            // 768. The design asks for Bricolage 700 32 in the iPad pane;
            // Bricolage is not bundled in the app, so Inter stands in.
            Text(job.title).font(.inter(pad ? 32 : 27, .bold)).tracking(pad ? -0.64 : -0.54)
                .foregroundColor(job.isClosed ? TC.ink2 : TC.deepBlue)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)

            if let full = job.cardPayFull {
                VStack(alignment: .leading, spacing: 4) {
                    Text(job.cardPayLabel).font(.inter(15)).foregroundColor(TC.ink2)
                    Text(full).font(.inter(30, .bold)).monospacedDigit().foregroundColor(TC.navy)
                        .fixedSize(horizontal: false, vertical: true)
                    if job.cardServiceCharge {
                        Text("Includes service charge, as the advert says").font(.inter(15)).foregroundColor(TC.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 18).padding(.vertical, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(TC.payBox)
                .cornerRadius(14)
            }

            // Place and contract side by side when they fit, stacked when not,
            // so a long place wraps instead of running off the screen.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    fact("mappin.and.ellipse", job.cardPlace).fixedSize()
                    if let c = job.cardContract { fact("clock", c).fixedSize() }
                }
                VStack(alignment: .leading, spacing: 8) {
                    fact("mappin.and.ellipse", job.cardPlace)
                    if let c = job.cardContract { fact("clock", c) }
                }
            }

            if job.isClosed {
                Text("This job has closed").font(.inter(16, .semibold)).foregroundColor(TC.warning)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func fact(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundColor(TC.muted)
            Text(text).font(.inter(16)).foregroundColor(TC.ink2).fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - A · Jobs

struct JobsScreen: View {
    @ObservedObject var store: ThriveStore
    /// H4 is opened from the home with its search text, and goes back to it.
    var initialQuery: String = ""
    /// Opened from the home's Shifts row: temp work only (the Shifts chip toggles it).
    var initialShiftsOnly = false
    /// Opened from "See similar jobs": one category, with a chip to clear it.
    var initialCategory: String? = nil
    var back: (() -> Void)? = nil
    @Environment(\.horizontalSizeClass) private var hSize
    @State private var query = ""
    @State private var seeded = false
    @State private var shiftsOnly = false
    @State private var category: String?
    @State private var selection: String?
    @State private var showWhere = false

    private var list: [AppJob] {
        let all = store.filteredJobs(query: store.online ? query : "", placeKey: store.placeKey)
        // Temp work, as the website's /temp-work counts it: adverts marked Temporary.
        let temp = shiftsOnly ? all.filter { ($0.facts ?? []).contains("Temporary") } : all
        return category.map { c in temp.filter { $0.category == c } } ?? temp
    }

    private var subline: String {
        if let place = store.placeLabel { return "\(list.count) \(list.count == 1 ? "job" : "jobs") in \(place)" }
        guard !store.jobs.isEmpty else { return "" }
        return "\(store.jobs.count) hospitality jobs live in the UK"
    }

    @ViewBuilder private var detailPane: some View {
        if let id = selection, let job = store.jobs.first(where: { $0.id == id }) {
            JobDetailScreen(store: store, job: job, backTitle: "Jobs", inPane: hSize == .regular)
        } else {
            Color.white
        }
    }

    @ViewBuilder private var layout: some View {
        if hSize == .regular {
            PadSplit(sidebar: { sidebar }, detail: { detailPane })
        } else {
            NavigationSplitView {
                sidebar
                    .navigationTitle("All jobs")
                    .toolbar(.hidden, for: .navigationBar)
            } detail: {
                NavigationStack { detailPane }
            }
        }
    }

    var body: some View {
        layout
        .onAppear {
            if !seeded { query = initialQuery; shiftsOnly = initialShiftsOnly; category = initialCategory; seeded = true }
            if store.jobs.isEmpty || store.jobsLoad != .loaded { store.refreshJobs() }
            openFirstOnPad()
        }
        .onChange(of: store.jobs.count) { _ in openFirstOnPad() }
        .sheet(isPresented: $showWhere) {
            WhereSheet(store: store, isPresented: $showWhere)
                .presentationDetents([.medium, .large])
        }
    }

    private func openFirstOnPad() {
        if hSize == .regular, selection == nil { selection = list.first?.id }
    }

    /// H4's count line: "119 jobs · newest first", or "14 jobs in London".
    private var countLine: String {
        let n = category != nil
            ? "\(list.count) similar \(list.count == 1 ? "job" : "jobs")"
            : shiftsOnly
            ? "\(list.count) temp \(list.count == 1 ? "job" : "jobs")"
            : "\(list.count) \(list.count == 1 ? "job" : "jobs")"
        if let place = store.placeLabel { return "\(n) in \(place)" }
        return "\(n) · newest first"
    }

    private var sidebar: some View {
        VStack(spacing: 0) {
        allJobsHeader
        List(selection: $selection) {
            if !store.jobs.isEmpty && !list.isEmpty {
                Text(countLine).font(.inter(16, .medium)).foregroundColor(TC.ink2)
                    .padding(.horizontal, 18).padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .plainRow()
            }

            if store.jobs.isEmpty {
                if store.jobsLoad == .failed {
                    EmptyState(symbol: "exclamationmark.triangle", symbolColour: TC.warning,
                               heading: "Thrive didn't answer",
                               message: "It's either our side or the connection. Your saved jobs and applications are on this \(ThriveDates.deviceWord) and still open.") {
                        PrimaryButton(title: "Try again") { store.refreshJobs() }
                        OutlineButton(title: "Open Saved") { store.selectTab(1) }
                    }.plainRow()
                } else {
                    SkeletonCards().plainRow()
                }
            } else if list.isEmpty && shiftsOnly && query.isEmpty && store.placeKey == nil {
                // F1: none open. No example shifts and no "notify me".
                EmptyState(symbol: "calendar", heading: "No shifts open right now",
                           message: "Short-notice and temp shifts from local employers appear here, with the day and hours up front.") {
                    OutlineButton(title: "See \(store.jobs.count) jobs") { shiftsOnly = false }
                }.plainRow()
            } else if list.isEmpty {
                noResults.plainRow()
            } else {
                // Round 3b: compact cards, 8pt apart, on the page grey. On iPad
                // the list cards carry no bookmark (Save is in the item pane)
                // and the open job's card has the 1.5px #1E3A8A border.
                ForEach(list) { job in
                    DenseJobRow(store: store, job: job, showBookmark: hSize != .regular,
                                highlighted: hSize == .regular && selection == job.id)
                        .tag(job.id)
                        .cardRow()
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(TC.page)
        .refreshable { store.refreshJobs() }
        }
    }

    /// H4's navy header: back to the home, the title, search, then Where and
    /// Shifts as chips. Offline, the banner is a line here (H6's rule).
    private var allJobsHeader: some View {
        VStack(spacing: 12) {
            ZStack {
                Text("All jobs").font(.inter(17, .semibold)).foregroundColor(.white)
                HStack {
                    if let back = back {
                        Button(action: back) {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold))
                                Text("Jobs").font(.inter(17, .medium))
                            }
                            .foregroundColor(.white).frame(minHeight: 44)
                        }
                        .accessibilityLabel("Back to Jobs")
                    }
                    Spacer()
                }
            }
            .frame(height: 44)

            if store.online && !store.jobs.isEmpty { searchField }

            if !store.jobs.isEmpty {
                HStack(spacing: 10) {
                    whereButton
                    // H4: Shifts toggles a filter. On, it is a soft white chip with a tick.
                    Button { shiftsOnly.toggle() } label: {
                        HStack(spacing: 6) {
                            if shiftsOnly { Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)) }
                            Text("Shifts").font(.inter(16, .semibold))
                        }
                        .foregroundColor(.white)
                        .padding(.horizontal, 16).frame(minHeight: 44)
                        .background(shiftsOnly ? Color.white.opacity(0.12) : Color.clear)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(shiftsOnly ? 0 : 0.4), lineWidth: 1))
                        .cornerRadius(12)
                        .contentShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(shiftsOnly ? .isSelected : [])
                    if category != nil {
                        Button { category = nil } label: {
                            HStack(spacing: 6) {
                                Text("Similar").font(.inter(16, .semibold))
                                Image(systemName: "xmark").font(.system(size: 13, weight: .bold))
                            }
                            .foregroundColor(.white).padding(.horizontal, 14).frame(minHeight: 44)
                            .background(Color.white.opacity(0.12)).cornerRadius(12)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Show all jobs, not only similar ones")
                    }
                    Spacer(minLength: 0)
                }
            }

            if !store.online || (store.jobsLoad == .failed && !store.jobs.isEmpty) {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "wifi.slash")
                    Text("\(store.online ? "Thrive didn't answer" : "No signal") · these are the \(store.jobs.count) jobs this \(ThriveDates.deviceWord) loaded at \(store.jobsUpdatedAt.map(ThriveDates.updated) ?? "an earlier time"). Some may have closed since.")
                        .fixedSize(horizontal: false, vertical: true)
                }
                .font(.inter(16, .medium)).foregroundColor(TC.bannerText)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.horizontal, 16).padding(.bottom, 14)
        .background(TC.navy.ignoresSafeArea(edges: .top))
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundColor(TC.muted)
            TextField("Job title or keyword", text: $query)
                .font(.inter(17))
                .foregroundColor(TC.navy)
                .textInputAutocapitalization(.never)
                .disableAutocorrection(true)
                .submitLabel(.search)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundColor(TC.muted).frame(width: 44, height: 44)
                }.buttonStyle(.borderless).accessibilityLabel("Clear search")
            }
        }
        .padding(.leading, 14)
        .frame(minHeight: 48)
        .background(Color.white).cornerRadius(12)
    }

    /// Where, as a chip on navy (H4). A picked place is a soft white chip with
    /// its own ✕; this screen has no yellow (the home's Search has it).
    @ViewBuilder private var whereButton: some View {
        if let place = store.placeLabel {
            HStack(spacing: 0) {
                Button { showWhere = true } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "mappin")
                        Text(place).font(.inter(16, .semibold)).lineLimit(1)
                    }
                    .foregroundColor(.white).padding(.leading, 14).padding(.trailing, 6).frame(minHeight: 44)
                }.buttonStyle(.borderless)
                Button { store.placeKey = nil } label: {
                    Image(systemName: "xmark").font(.system(size: 14, weight: .semibold))
                        .foregroundColor(.white).frame(width: 40, height: 44)
                }.buttonStyle(.borderless).accessibilityLabel("Show jobs anywhere in the UK")
            }
            .background(Color.white.opacity(0.12)).cornerRadius(12)
        } else {
            Button { showWhere = true } label: {
                HStack(spacing: 6) {
                    Text("All of the UK").font(.inter(16, .semibold))
                    Image(systemName: "chevron.down").font(.system(size: 13, weight: .semibold))
                }
                .foregroundColor(.white).padding(.horizontal, 14).frame(minHeight: 44)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.4), lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.borderless)
        }
    }

    /// A7: only possible with text + place.
    @ViewBuilder private var noResults: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        let place = store.placeLabel ?? ""
        let elsewhere = store.filteredJobs(query: q, placeKey: nil).count
        let inPlace = store.filteredJobs(query: "", placeKey: store.placeKey).count
        let where_ = store.online ? "" : " on this \(ThriveDates.deviceWord)"
        EmptyState(symbol: "magnifyingglass",
                   heading: elsewhere == 0 ? "No \"\(q)\" jobs right now" : "No \"\(q)\" jobs in \(place)",
                   message: elsewhere == 0
                       ? "There are \(inPlace) other jobs in \(place)\(where_)."
                       : "There are \(elsewhere) elsewhere in the UK\(where_), and \(inPlace) other jobs in \(place).") {
            if elsewhere > 0 { PrimaryButton(title: "See the \(elsewhere) in the UK") { store.placeKey = nil } }
            OutlineButton(title: "See all \(inPlace) in \(place)") { query = "" }
        }
    }
}

/// A5: the Where sheet. Places come from the live jobs, by count, none at zero.
struct WhereSheet: View {
    @ObservedObject var store: ThriveStore
    @Binding var isPresented: Bool
    @State private var filter = ""

    var body: some View {
        let all = store.whereCounts
        let shown = filter.isEmpty ? all : all.filter { $0.label.lowercased().contains(filter.lowercased()) }
        VStack(spacing: 0) {
            HStack {
                Text("Where").font(.inter(20, .semibold)).foregroundColor(TC.navy)
                Spacer()
                Button("Done") { isPresented = false }.font(.inter(17, .semibold)).frame(minHeight: 44)
            }
            .padding(.horizontal, 20).padding(.top, 14)
            if !store.online {
                Text("From the \(store.jobs.count) jobs on this \(ThriveDates.deviceWord)")
                    .font(.inter(16)).foregroundColor(TC.muted)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
            }
            TextField("Town or city", text: $filter)
                .font(.inter(17)).padding(.horizontal, 14).frame(minHeight: 48)
                .background(Color.white).cornerRadius(12)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(TC.border, lineWidth: 1))
                .padding(.horizontal, 16).padding(.vertical, 10)
            List {
                if filter.isEmpty {
                    row(label: "All of the UK", count: store.jobs.count, key: nil)
                }
                ForEach(shown) { r in row(label: r.label, count: r.count, key: r.key) }
            }
            .listStyle(.plain)
        }
    }

    private func row(label: String, count: Int, key: String?) -> some View {
        let picked = store.placeKey == key
        return Button {
            store.placeKey = key
            isPresented = false
        } label: {
            HStack {
                Text(label).font(.inter(17, picked ? .semibold : .regular)).foregroundColor(TC.navy)
                Text("\(count)").font(.inter(16)).foregroundColor(TC.muted)
                Spacer()
                if picked { Image(systemName: "checkmark").foregroundColor(TC.navy) }
            }
            .frame(minHeight: 52).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - A2 · Job detail

struct JobDetailScreen: View {
    @ObservedObject var store: ThriveStore
    let job: AppJob
    let backTitle: String
    var savedAt: Date? = nil
    /// Shown in the iPad's two panes, with its list beside it: no back. Opened
    /// any other way (from the home, on iPad as on a phone) it needs one.
    var inPane = false
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.dismiss) private var dismiss
    @State private var headerGone = false

    var body: some View {
        VStack(spacing: 0) {
            // Round 3b (design 08/09): a white bar. Share and Save in it on a
            // phone (Save as the bookmark glyph); on iPad, Share and a labelled
            // Save, with Apply inline in the head.
            DetailTopBar(title: headerGone ? job.title : nil,
                         backTitle: backTitle,
                         back: inPane ? nil : { dismiss() },
                         light: true) {
                if let url = URL(string: job.url) {
                    ShareLink(item: url, subject: Text(job.title), message: Text("\(job.title) at \(job.company)")) {
                        Image(systemName: "square.and.arrow.up").font(.system(size: 20, weight: .medium))
                            .foregroundColor(TC.navy).frame(width: 44, height: 44)
                    }.accessibilityLabel("Share this job")
                }
                if !job.isClosed {
                    if hSize == .regular {
                        SaveJobButton(store: store, job: job).frame(width: 120).padding(.leading, 8)
                    } else {
                        BookmarkButton(store: store, job: job, tint: TC.deepBlue)
                    }
                }
            }
            .overlay(alignment: .bottom) { if headerGone { Rectangle().fill(TC.hairline).frame(height: 1) } }
            ScrollView {
                VStack(spacing: 0) {
                // The large card's top half, without its border or buttons:
                // the recruiter badge, the title, the pay panel, the facts.
                VStack(alignment: .leading, spacing: 16) {
                    JobLargeHead(store: store, job: job, pad: hSize == .regular)
                    // iPad: Apply inline under the facts, 240 x 52. Up to 240,
                    // never more, so a narrow pane cannot push it off screen.
                    if hSize == .regular { applyArea.frame(maxWidth: job.isClosed || !store.online ? 400 : 240) }
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, hSize == .regular ? 32 : 20)
                .padding(.top, 8).padding(.bottom, 22)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(GeometryReader { g in
                    // Once the head has gone, its title moves into the bar.
                    let bottom = g.frame(in: .named("jobdetail")).maxY
                    Color.clear.onChange(of: bottom) { v in
                        let gone = v < 8
                        if gone != headerGone { withAnimation(.easeOut(duration: 0.15)) { headerGone = gone } }
                    }
                })

                Rectangle().fill(TC.hairline).frame(height: 1)
                    .frame(maxWidth: 640)
                    .padding(.horizontal, hSize == .regular ? 32 : 20)
                    .frame(maxWidth: .infinity, alignment: .leading)

                VStack(alignment: .leading, spacing: 0) {
                    aboutSection
                    bullets("What you'll be doing", job.responsibilities)
                    bullets("What they're looking for", job.requirements)
                    bullets("What you get", job.benefits)
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, hSize == .regular ? 32 : 20)
                .padding(.top, 22).padding(.bottom, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white)
                }
            }
            .coordinateSpace(name: "jobdetail")
            if hSize != .regular {
                applyArea
                    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 12)
                    .frame(maxWidth: .infinity)
                    .background(Color.white.overlay(Rectangle().fill(TC.hairline).frame(height: 1), alignment: .top))
            }
        }
        .background(Color.white)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            if hSize != .regular { store.hideTabBar = true; store.darkStatusBar = true }
        }
        .onDisappear { store.hideTabBar = false; store.darkStatusBar = false }
    }

    /// Type, contract and age (H5).
    private var chips: [String] {
        var c = job.facts ?? (job.type.map { [$0] } ?? [])
        if !job.postedLabel.isEmpty { c.append(job.postedLabel) }
        return c
    }

    /// Apply, or the sentence that replaces it. Never a greyed-out button.
    @ViewBuilder private var applyArea: some View {
        if job.isClosed {
            // Build 17 review: a panel, and somewhere to go next.
            VStack(alignment: .leading, spacing: 12) {
                Text("This job has closed, so it can't take applications.")
                    .font(.inter(16, .semibold)).foregroundColor(TC.navy).fixedSize(horizontal: false, vertical: true)
                if job.category != nil {
                    OutlineButton(title: "See similar jobs") { store.showSimilar(to: job) }
                }
                // The bar no longer carries a bookmark, so a saved closed job
                // can still be taken out of Saved from its own page.
                if store.isSaved(job.id) { SaveJobButton(store: store, job: job) }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(TC.page).cornerRadius(14)
        } else if !store.online {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "wifi.slash").foregroundColor(TC.navy)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Applying needs signal").font(.inter(17, .semibold)).foregroundColor(TC.navy)
                    Text(store.isSaved(job.id)
                         ? "This job stays in Saved\(savedAt.map { ". Saved on this \(ThriveDates.deviceWord) at \(ThriveDates.updated($0))" } ?? "")."
                         : "Save it and it stays on this \(ThriveDates.deviceWord) until you have signal.")
                        .font(.inter(16)).foregroundColor(TC.ink2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(16).background(TC.page).cornerRadius(14)
        } else {
            // Round 3b: Apply alone — Save is in the bar now (the bookmark on a
            // phone, a labelled Save on iPad). A phone's footer runs it full
            // width; on iPad it sits inline in the head at 240 x 52.
            PrimaryButton(title: "Apply", yellow: true) {
                if store.signedIn { store.openWeb("/job/\(job.id)?apply=1", backTitle) }
                else { store.requireSignIn(then: .apply(job)) }
            }
        }
    }

    /// "About the job", with the advert's own subheadings as headings
    /// (build 17 review), including on closed jobs.
    @ViewBuilder private var aboutSection: some View {
        if let blocks = job.aboutBlocks, !blocks.isEmpty {
            Text("About the job").font(.inter(19, .heavy)).foregroundColor(TC.navy).padding(.bottom, 8)
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                if b.kind == "heading" {
                    Text(b.text).font(.inter(19, .heavy)).foregroundColor(TC.navy)
                        .fixedSize(horizontal: false, vertical: true).padding(.top, 10).padding(.bottom, 6)
                } else {
                    Text(b.text).font(.inter(16)).lineSpacing(6).foregroundColor(TC.ink2)
                        .fixedSize(horizontal: false, vertical: true).padding(.bottom, 10)
                }
            }
            Color.clear.frame(height: 10)
        } else {
            section("About the job", text: job.about)
        }
    }

    @ViewBuilder private func section(_ heading: String, text: String) -> some View {
        if !text.isEmpty {
            Text(heading).font(.inter(19, .heavy)).foregroundColor(TC.navy).padding(.bottom, 8)
            Text(text).font(.inter(16)).lineSpacing(6).foregroundColor(TC.ink2)
                .fixedSize(horizontal: false, vertical: true).padding(.bottom, 20)
        }
    }

    @ViewBuilder private func bullets(_ heading: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            Text(heading).font(.inter(19, .heavy)).foregroundColor(TC.navy).padding(.bottom, 8)
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .top, spacing: 10) {
                        Text("•").font(.inter(16)).foregroundColor(TC.muted)
                        Text(item).font(.inter(16)).lineSpacing(4).foregroundColor(TC.ink2).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }.padding(.bottom, 20)
        }
    }
}

// MARK: - B1–B3 · Saved

struct SavedScreen: View {
    @ObservedObject var store: ThriveStore
    @Environment(\.horizontalSizeClass) private var hSize
    @State private var selection: String?

    var body: some View {
        if store.signedIn { signedInBody } else {
            SignedOutTab(store: store, title: "Saved", symbol: "bookmark",
                         heading: "Sign in to see your saved jobs",
                         message: "Saved jobs stay on this \(ThriveDates.deviceWord), so you can read them with no signal.")
        }
    }

    @ViewBuilder private var detailPane: some View {
        if let id = selection, let item = store.saved.first(where: { $0.job.id == id }) {
            JobDetailScreen(store: store, job: item.job, backTitle: "Saved", savedAt: ThriveDates.parse(item.savedAt),
                            inPane: hSize == .regular)
        } else {
            Color.white
        }
    }

    @ViewBuilder private var layout: some View {
        if hSize == .regular {
            PadSplit(joined: store.saved.isEmpty, sidebar: { sidebar }, detail: { detailPane })
        } else {
            NavigationSplitView {
                sidebar
                    .navigationTitle("Saved")
                    .toolbar(.hidden, for: .navigationBar)
            } detail: {
                NavigationStack { detailPane }
            }
        }
    }

    private var signedInBody: some View {
        layout
        .onChange(of: store.saved.count) { _ in
            // The open job was removed: open the next, or nothing.
            if hSize == .regular, let id = selection, !store.saved.contains(where: { $0.id == id }) {
                selection = store.saved.first?.id
            }
        }
        .onAppear {
            store.refreshSaved()
            if hSize == .regular, selection == nil { selection = store.saved.first?.id }
        }
    }

    private var subline: String {
        "On this \(ThriveDates.deviceWord)" + (store.savedUpdatedAt.map { " · updated \(ThriveDates.updated($0))" } ?? "")
    }

    private var bandLine: String? {
        if store.saved.isEmpty { return nil }
        if !store.online {
            return "No signal · these are the \(store.saved.count) jobs saved on this \(ThriveDates.deviceWord). Some may have closed since."
        }
        let n = "\(store.saved.count) \(store.saved.count == 1 ? "job" : "jobs") on this \(ThriveDates.deviceWord)"
        return n + (store.savedUpdatedAt.map { " · updated \(ThriveDates.updated($0))" } ?? "")
    }

    private var sidebar: some View {
        VStack(spacing: 0) {
        NavyTitleBand(title: "Saved", line: bandLine, offline: !store.online) { EmptyView() }
        if store.saved.isEmpty {
            ScrollView {
                if store.savedLoad == .loading && store.savedUpdatedAt == nil {
                    SkeletonCards().padding(.top, 16)
                } else {
                    EmptyState(symbol: "bookmark", heading: "Nothing saved yet",
                               message: "Tap the bookmark on any job. Saved jobs stay on this \(ThriveDates.deviceWord), so you can read them in a basement kitchen with no signal.") {
                        OutlineButton(title: store.jobs.isEmpty ? "Browse jobs" : "Browse \(store.jobs.count) jobs") { store.selectTab(0) }
                    }
                    .frame(maxWidth: .infinity, alignment: hSize == .regular ? .center : .leading)
                }
            }
            .background(TC.page)
            .refreshable { store.refreshSaved() }
        } else {
            // Round 3b: the same compact cards as the Jobs tab, 8pt apart;
            // swipe left removes, and so does the filled bookmark, with Undo.
            // Saved works offline: every card draws from the cached job.
            List(selection: $selection) {
                Section {
                    ForEach(store.saved) { item in
                        DenseJobRow(store: store, job: item.job, showBookmark: hSize != .regular,
                                    highlighted: hSize == .regular && selection == item.id)
                            .tag(item.id)
                            .cardRow()
                            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                Button(role: .destructive) { store.toggleSave(item.job) } label: { Label("Remove", systemImage: "bookmark.slash") }
                            }
                    }
                }
            }
            .listStyle(.plain)
            .environment(\.defaultMinListHeaderHeight, 12)
            .scrollContentBackground(.hidden)
            .background(TC.page)
            .refreshable { store.refreshSaved() }
            .overlay(alignment: .bottom) { UndoBar(store: store) }
        }
        }
    }
}

// MARK: - B4–B7 · Applications

struct ApplicationsScreen: View {
    @ObservedObject var store: ThriveStore
    @Environment(\.horizontalSizeClass) private var hSize
    @State private var selection: String?

    var body: some View {
        if store.signedIn { signedInBody } else {
            SignedOutTab(store: store, title: "Applications", symbol: "doc.text",
                         heading: "Sign in to see your applications",
                         message: "Every job you apply for shows here, with what the employer has done with it.")
        }
    }

    @ViewBuilder private var detailPane: some View {
        if let id = selection, let app = store.applications.first(where: { $0.id == id }) {
            ApplicationDetailScreen(store: store, application: app)
        } else {
            Color.white
        }
    }

    @ViewBuilder private var layout: some View {
        if hSize == .regular {
            PadSplit(joined: store.applications.isEmpty, sidebar: { sidebar }, detail: { detailPane })
        } else {
            NavigationSplitView {
                sidebar
                    .navigationTitle("Applications")
                    .toolbar(.hidden, for: .navigationBar)
            } detail: {
                NavigationStack { detailPane }
            }
        }
    }

    private var signedInBody: some View {
        layout
        .onAppear {
            markVisit()
            store.refreshApplications()
            if hSize == .regular, selection == nil { selection = store.applications.first?.id }
        }
    }

    private var bandLine: String? {
        if store.applications.isEmpty { return nil }
        if !store.online {
            return "No signal · statuses as of \(store.applicationsUpdatedAt.map(ThriveDates.updated) ?? "an earlier time"). An employer may have replied since."
        }
        return store.applicationsUpdatedAt.map { "Updated \(ThriveDates.updated($0))" }
    }

    private var sidebar: some View {
        VStack(spacing: 0) {
        NavyTitleBand(title: "Applications", line: bandLine, offline: !store.online) { EmptyView() }
        // C1: the notification ask, once there is an application to hear about.
        if !store.applications.isEmpty { NotifyAskCard(store: store) }
        if store.applications.isEmpty {
            ScrollView {
                if store.applicationsLoad == .loading && store.applicationsUpdatedAt == nil {
                    SkeletonCards().padding(.top, 16)
                } else {
                    EmptyState(symbol: "doc.text", heading: "No applications yet",
                               message: "When you apply, the job shows here with what the employer has done with it. You can check it without signal.") {
                        OutlineButton(title: store.jobs.isEmpty ? "Browse jobs" : "Browse \(store.jobs.count) jobs") { store.selectTab(0) }
                    }
                    .frame(maxWidth: .infinity, alignment: hSize == .regular ? .center : .leading)
                }
            }
            .background(TC.page)
            .refreshable { store.refreshApplications() }
        } else {
            // R3: one rounded container. Title; "{employer} · {date}" (plus
            // "· closed"); the status pill on the right; a navy dot on a row
            // whose status changed since the last visit.
            List(selection: $selection) {
                Section {
                    ForEach(store.applications) { app in
                        ApplicationRow(app: app, changed: changedIds.contains(app.id),
                                       highlighted: hSize == .regular && selection == app.id)
                            .tag(app.id)
                            .listRowInsets(EdgeInsets())
                            .padSelected(hSize == .regular && selection == app.id)
                            .listRowSeparatorTint(TC.hairline)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .environment(\.defaultMinListHeaderHeight, 16)
            .scrollContentBackground(.hidden)
            .background(TC.page)
            .refreshable { store.refreshApplications() }
        }
        }
    }

    /// Statuses as they were at the last visit, kept on the phone. A row is
    /// "changed" when its status differs from what was seen then.
    @State private var changedIds: Set<String> = []
    private static let seenKey = "thrive.applicationStatusesSeen"

    private func markVisit() {
        let seen = (UserDefaults.standard.dictionary(forKey: ApplicationsScreen.seenKey) as? [String: String]) ?? [:]
        changedIds = Set(store.applications.filter { seen[$0.id] != nil && seen[$0.id] != $0.status }.map { $0.id })
        var now: [String: String] = [:]
        for a in store.applications { now[a.id] = a.status }
        UserDefaults.standard.set(now, forKey: ApplicationsScreen.seenKey)
    }
}

struct StatusPill: View {
    let status: String
    let label: String
    var body: some View {
        let c = statusColours(status)
        // "Rejected" is the website's word; the app says what it means.
        Text(status == "rejected" ? "Not taken forward" : label)
            .font(.inter(14, .semibold)).foregroundColor(c.fg)
            .padding(.vertical, 7).padding(.horizontal, 9).background(c.bg).cornerRadius(7)
            .fixedSize()
    }
}

struct ApplicationDetailScreen: View {
    @ObservedObject var store: ThriveStore
    let application: AppApplication
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            DetailTopBar(backTitle: "Applications", back: hSize == .regular ? nil : { dismiss() }) { EmptyView() }
            ScrollView {
                VStack(spacing: 0) {
                // B6 in H5's navy header block (build 17 review).
                VStack(alignment: .leading, spacing: 8) {
                    Text(application.title).font(.inter(26, .heavy)).tracking(-0.5)
                        .foregroundColor(.white).fixedSize(horizontal: false, vertical: true)
                    Text([application.company, application.job?.town ?? application.job?.place].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.inter(16, .medium)).foregroundColor(TC.bannerText)
                    Text(datesLine).font(.inter(16)).foregroundColor(TC.bannerText)
                    if application.job?.isClosed == true {
                        Text("This job has closed").font(.inter(16, .semibold)).foregroundColor(Color(red: 1, green: 0.78, blue: 0.5))
                    }
                    if !store.online {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "wifi.slash")
                            Text("As of \(store.applicationsUpdatedAt.map(ThriveDates.updated) ?? "an earlier time"). They may have replied since.")
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .font(.inter(16, .medium)).foregroundColor(TC.bannerText)
                    }
                    if hSize == .regular { buttons.frame(maxWidth: 240).padding(.top, 8) }
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, hSize == .regular ? 32 : 20).padding(.top, 8).padding(.bottom, 22)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(TC.navy)

                VStack(alignment: .leading, spacing: 0) {
                    stages
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, hSize == .regular ? 32 : 20).padding(.top, 20).padding(.bottom, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white)
                }
            }
            .background(alignment: .top) { TC.navy.frame(height: 400) }
            if hSize != .regular {
                buttons.padding(.horizontal, 16).padding(.vertical, 12)
                    .background(Color.white.overlay(Rectangle().fill(TC.hairline).frame(height: 1), alignment: .top))
            }
        }
        .background(Color.white)
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(for: AppJob.self) { job in
            JobDetailScreen(store: store, job: job, backTitle: "Applications")
        }
    }

    private var datesLine: String {
        var parts = ["Applied \(ThriveDates.longDay(ThriveDates.parse(application.appliedAt)))"]
        if let u = store.applicationsUpdatedAt { parts.append("updated \(ThriveDates.updated(u))") }
        return parts.joined(separator: " · ")
    }

    /// "Where it's at": only the stages actually reached, newest in its colour.
    private var stages: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Where it's at").font(.inter(18, .semibold)).foregroundColor(TC.navy)
            ForEach(Array(application.stages.enumerated()), id: \.offset) { index, stage in
                let newest = index == application.stages.count - 1
                HStack(spacing: 12) {
                    ZStack {
                        Circle().fill(newest ? statusColours(application.status).fg : TC.navy).frame(width: 28, height: 28)
                        Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundColor(.white)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(stage.label).font(.inter(16, .semibold)).foregroundColor(TC.navy)
                        if let d = ThriveDates.parse(stage.at) {
                            Text(ThriveDates.longDay(d)).font(.inter(16)).foregroundColor(TC.muted)
                        }
                    }
                }
            }
            if store.online {
                Text("Nothing since. If they take it further, you'll see it here and in Messages.")
                    .font(.inter(16)).foregroundColor(TC.ink2).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
        .background(TC.page).cornerRadius(16)
    }

    private var buttons: some View {
        VStack(spacing: 10) {
            if store.online {
                PrimaryButton(title: "Message \(application.company)") {
                    if let employer = application.employerId {
                        store.openWeb("/messages?candidate=\(employer)", "Applications")
                    } else {
                        store.openWeb("/messages", "Applications")
                    }
                }
            } else {
                (Text("Messaging needs signal. ").fontWeight(.semibold)
                 + Text(application.job != nil ? "The job is saved on this \(ThriveDates.deviceWord), so you can still read it." : ""))
                    .font(.inter(16)).foregroundColor(TC.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let job = application.job {
                NavigationLink(value: job) {
                    Text("View the job").font(.inter(17, .semibold)).foregroundColor(TC.navy)
                        .frame(maxWidth: .infinity, minHeight: 52).background(Color.white)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(TC.navy, lineWidth: 1.5))
                }.buttonStyle(.plain)
            }
        }
    }
}


/// "Removed from Saved · Undo" for four seconds after a removal (R2).
struct UndoBar: View {
    @ObservedObject var store: ThriveStore
    var body: some View {
        if let removed = store.lastUnsaved, Date().timeIntervalSince(removed.at) < 4 {
            HStack(spacing: 12) {
                Text("Removed from Saved").font(.inter(16, .medium)).foregroundColor(.white)
                Spacer()
                Button("Undo") {
                    store.lastUnsaved = nil
                    if !store.isSaved(removed.job.id) { store.toggleSave(removed.job) }
                }
                .font(.inter(16, .bold)).foregroundColor(.white).frame(minWidth: 44, minHeight: 44)
            }
            .padding(.horizontal, 16).padding(.vertical, 4)
            .background(TC.navy).cornerRadius(14)
            .padding(.horizontal, 16).padding(.bottom, 12)
            .task(id: removed.at) {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                if store.lastUnsaved?.at == removed.at { store.lastUnsaved = nil }
            }
        }
    }
}


/// One application row (R3).
struct ApplicationRow: View {
    let app: AppApplication
    let changed: Bool
    var highlighted = false
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            if changed {
                Circle().fill(TC.navy).frame(width: 8, height: 8).accessibilityLabel("Changed")
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(app.title).font(.inter(17, .semibold)).foregroundColor(TC.navy).lineLimit(2)
                (Text([app.company, ThriveDates.day(ThriveDates.parse(app.appliedAt))].filter { !$0.isEmpty }.joined(separator: " · "))
                    .foregroundColor(TC.ink2)
                 + Text(app.job?.isClosed == true ? " · closed" : "").foregroundColor(TC.warning))
                    .font(.inter(16))
            }
            Spacer(minLength: 8)
            StatusPill(status: app.status, label: app.statusLabel)
        }
        .padding(.vertical, 12).padding(.horizontal, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(highlighted ? TC.page : Color.white)
        .contentShape(Rectangle())
    }
}
