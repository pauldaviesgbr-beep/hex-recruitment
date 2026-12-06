import UIKit
import SwiftUI
import Combine

/// The app's main screen: a real iOS tab bar, native screens for Jobs, Saved
/// and Applications, and the website for everything else.
///
/// Steps 2 and 3 of the native layer (design_handoff_ios_native_layer).
///
/// - Candidates: Jobs, Saved and Applications are NATIVE (ThriveNativeViews),
///   fed by the website's app endpoints and cached on the phone. Messages and
///   Profile stay web. A web page opened FROM a native screen (Apply, Message)
///   gets a native back button that returns to it.
/// - Employers: all four tabs are web pages, as before.
/// - Signed out: the website, with no bar.
///
/// THE WEB VIEW STOPS AT THE TOP OF THE TAB BAR rather than running underneath
/// it, so nothing the website pins to the bottom of the screen can be hidden.
///
/// THE TAB SET COMES FROM A ROW, NEVER FROM user_metadata.role, which the user
/// can rewrite themselves. Employer = owns an employer_profiles row. Until that
/// is known the bar stays hidden: no bar is better than the wrong bar.
class ThriveRootViewController: UIViewController, UITabBarDelegate {

    private struct Tab {
        let title: String
        let symbol: String
        let path: String?          // nil = an action, not a page
        let matches: [String]      // path prefixes that highlight this tab
        let native: Int?           // index of the native screen, if any
    }

    private enum Role { case candidate, employer }

    private static let candidateTabs: [Tab] = [
        Tab(title: "Jobs", symbol: "briefcase", path: "/jobs", matches: ["/jobs", "/job/"], native: 0),
        Tab(title: "Saved", symbol: "bookmark", path: "/saved-jobs", matches: ["/saved-jobs"], native: 1),
        Tab(title: "Applications", symbol: "doc.text", path: "/applications", matches: ["/applications"], native: 2),
        Tab(title: "Messages", symbol: "bubble.left", path: "/messages", matches: ["/messages"], native: nil),
        Tab(title: "Profile", symbol: "person", path: "/dashboard", matches: ["/dashboard", "/profile", "/settings"], native: 5),
    ]

    // Five employer slots (design_handoff_phone_navigation, design 25, 15 Nov
    // 2026): Home · Applicants · Calendar · Messages · More — the same five the
    // website shows on a phone (lib/phoneNav.ts, EMPLOYER_BAR). Job ads moved
    // into More as "Your job ads", so /my-jobs and /post-job light More.
    //
    // MORE IS A PAGE, /employer/more. Up to build 30 it had no path and
    // pressed the website's hamburger instead; the website keeps that control
    // as a bridge so those builds land on the same page. Its matches are the
    // destinations the More page lists, so they keep More lit — they MUST
    // agree with EMPLOYER_BAR's More slot in lib/phoneNav.ts, and
    // scripts/prove-phone-nav.ts asserts that they do.
    private static let employerTabs: [Tab] = [
        Tab(title: "Home", symbol: "house", path: "/employer/dashboard", matches: ["/employer/dashboard"], native: nil),
        Tab(title: "Applicants", symbol: "person.2", path: "/applied", matches: ["/applied"], native: nil),
        Tab(title: "Calendar", symbol: "calendar", path: "/calendar", matches: ["/calendar"], native: nil),
        Tab(title: "Messages", symbol: "bubble.left", path: "/messages", matches: ["/messages"], native: nil),
        Tab(title: "More", symbol: "ellipsis", path: "/employer/more",
            matches: ["/employer/more", "/notifications", "/my-jobs", "/post-job", "/interviews",
                      "/candidates", "/talent-pool", "/temp-work", "/dashboard/analytics", "/reviews",
                      "/settings", "/feedback", "/admin", "/company", "/employer/analytics", "/jobs"],
            native: nil),
    ]

    /// The employer badges, from /api/app/me/unread (the app has no website
    /// header to carry them): unread messages on the Messages tab, unread
    /// notifications on More (design 24, section 1).
    private struct UnreadCounts: Decodable { let messages: Int; let notifications: Int }
    private var unreadMessages = 0
    private var unreadNotifications = 0
    private var unreadAskedAt: Date?

    // Pages where a tab bar makes no sense: signing in, signing up, onboarding.
    private static let noBarPrefixes = ["/login", "/register", "/signup", "/auth", "/welcome", "/reset-password"]

    private let bridge = ThriveBridgeViewController()
    private let tabBar = UITabBar()
    private let content = UIView()
    private let backBar = UIView()
    private let backButton = UIButton(type: .system)
    private let webTitle = UILabel()
    private var contentBottomToBar: NSLayoutConstraint!
    private var contentBottomToEdge: NSLayoutConstraint!
    private var webTopToContent: NSLayoutConstraint!
    private var webTopToBackBar: NSLayoutConstraint!

    let store = ThriveStore()
    private var nativeHosts: [UIViewController] = []
    private var cancellables = Set<AnyCancellable>()

    private var tabs: [Tab] = []
    private var role: Role?
    private var roleUserId: String?
    /// True when `role` came from the server this session. False when it is
    /// the one remembered on the phone, used only because the server could not
    /// be reached: it is asked again as soon as the connection is back.
    private var roleConfirmed = false
    private var session: ThriveSession?
    private var currentPath = "/"

    /// Which native screen is showing, or nil when the website is.
    private var nativeIndex: Int?
    /// The native tab a web page was opened from (shows the back bar).
    private var webOpenedFrom: Int?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white

        content.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(content)

        addChild(bridge)
        bridge.view.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(bridge.view)
        bridge.didMove(toParent: self)

        ThriveTheme.applyNavigationBarAppearance()
        buildBackBar()
        buildNativeHosts()

        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.delegate = self
        tabBar.tintColor = UIColor(red: 15/255, green: 23/255, blue: 42/255, alpha: 1)               // #0F172A
        tabBar.unselectedItemTintColor = UIColor(red: 100/255, green: 116/255, blue: 139/255, alpha: 1) // #64748b
        view.addSubview(tabBar)

        contentBottomToBar = content.bottomAnchor.constraint(equalTo: tabBar.topAnchor)
        contentBottomToEdge = content.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        webTopToContent = bridge.view.topAnchor.constraint(equalTo: content.topAnchor)
        webTopToBackBar = bridge.view.topAnchor.constraint(equalTo: backBar.bottomAnchor)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: view.topAnchor),
            content.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            contentBottomToEdge,
            webTopToContent,
            bridge.view.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            bridge.view.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            bridge.view.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            tabBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        setBarVisible(false)

        store.token = { [weak self] in
            guard let s = self?.session, !s.isExpired else { return nil }
            return s.accessToken
        }
        store.openWeb = { [weak self] path, title in self?.openWebFromNative(path, backTitle: title) }
        store.selectTab = { [weak self] index in self?.selectTab(index) }
        // S1 Sign out and S3 Delete: the website's /signout page signs out
        // properly (it revokes the session, not only forgets it); the cookie
        // change then clears the phone. Back to Jobs, as a signed-out person.
        // Push: a token is registered for whoever is signed in; a tapped
        // notification opens what it is about.
        ThrivePush.shared.onToken = { [weak self] _ in self?.store.registerDeviceToken() }
        ThrivePush.shared.onTap = { [weak self] link in self?.openFromNotification(link) }
        store.signOut = { [weak self] deleted in
            guard let self = self else { return }
            // This iPhone stops receiving this person's pushes (a deleted
            // account's tokens went with it).
            if !deleted { self.store.unregisterDeviceToken() }
            self.bridge.go(to: "/signout")
            self.showNative(0)
            guard deleted else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                let alert = UIAlertController(title: "Your account has been deleted.", message: nil, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                var top: UIViewController = self
                while let next = top.presentedViewController { top = next }
                top.present(alert, animated: true)
            }
        }
        store.$hideTabBar.receive(on: DispatchQueue.main).sink { [weak self] _ in
            DispatchQueue.main.async { self?.updateBar() }
        }.store(in: &cancellables)
        store.$darkStatusBar.receive(on: DispatchQueue.main).sink { [weak self] _ in
            DispatchQueue.main.async { self?.setNeedsStatusBarAppearanceUpdate() }
        }.store(in: &cancellables)

        // THE SIGN-IN SHEET (ThriveSignIn.swift). Native to look at; the website
        // does the signing in, on the page hidden behind the native screens.
        store.callAuth = { [weak self] name, args, rawDone in
            guard let self = self else { rawDone(nil); return }
            // ONE ANSWER, AND ALWAYS ONE. If the hidden page never answers, the
            // sheet would sit on "Signing in…" for ever. After 12 seconds a
            // password sign-in gives up on the sheet and opens the website's
            // own login page, which does not depend on the hidden page.
            var answered = false
            let done: ([String: Any]?) -> Void = { answer in
                guard !answered else { return }
                answered = true
                rawDone(answer)
            }
            // No usable answer: a password sign-in moves to the website's page.
            let giveUp: () -> Void = { [weak self] in
                guard !answered else { return }
                done(nil)
                if name == "password", let self = self, self.session == nil {
                    self.dismissSignIn()
                    self.openWebFromNative("/login")
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { giveUp() }
            self.bridge.callAuth(name, args) { result in
                switch result {
                case .success(let answer): done(answer)
                case .failure(.notReady):
                    // The hidden page has not loaded the site yet: load the
                    // login page (which carries the auth bridge) and try once more.
                    self.bridge.go(to: "/login")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
                        self.bridge.callAuth(name, args) { retry in
                            if case .success(let answer) = retry { done(answer) } else { giveUp() }
                        }
                    }
                case .failure: giveUp()
                }
            }
        }
        // A provider opens the system browser sheet, and iOS presents one sheet
        // at a time, so ours steps aside first (keeping the waiting action) and
        // comes back if that sign-in is cancelled or fails.
        store.startProvider = { [weak self] provider in
            guard let self = self else { return }
            let go = { self.bridge.go(to: "/login?native_start=\(provider)") }
            if let sheet = self.signInSheet {
                self.signInSheet = nil
                sheet.dismiss(animated: true, completion: go)
            } else {
                go()
            }
        }
        bridge.onPageMessage = { [weak self] message in
            guard let self = self, message["event"] as? String == "signin-ended", self.session == nil else { return }
            // On iPad the login page is already on screen and shows its own
            // error; reopening it would navigate away from that sentence.
            if UIDeviceIdiom.isPad { return }
            self.store.providerOutcome = (how: message["how"] as? String ?? "failed", message: message["message"] as? String)
            // The new sheet reads the outcome as it opens (a @Published value
            // is delivered to a new subscriber straight away).
            self.presentSignIn()
        }
        store.$signInRequested.receive(on: DispatchQueue.main).sink { [weak self] requested in
            guard requested else { return }
            self?.store.signInRequested = false
            self?.presentSignIn()
        }.store(in: &cancellables)

        // Offline -> online: a remembered role is checked with the server.
        // Online -> offline before the role was known: use the remembered one.
        store.$online.dropFirst().removeDuplicates().receive(on: DispatchQueue.main).sink { [weak self] _ in
            guard let self = self, self.session != nil, !self.roleConfirmed else { return }
            self.apply(self.session)
        }.store(in: &cancellables)

        bridge.onCookiesChanged = { [weak self] in self?.refreshSession() }
        bridge.onPathChanged = { [weak self] path in self?.pathChanged(path) }
        refreshSession()
    }

    // Brand pass: navy above the content on every screen, so the status bar
    // is always light. Web pages inside the app sit under a navy bar too, so
    // the web page no longer decides the status bar.
    // Job cards round 3b: the one exception is the phone's white job detail.
    override var preferredStatusBarStyle: UIStatusBarStyle { return store.darkStatusBar ? .darkContent : .lightContent }

    // MARK: - Native screens

    private func buildNativeHosts() {
        let screens: [AnyView] = [
            AnyView(JobsTab(store: store)),   // the home (H1–H3) and the full list (H4)
            AnyView(SavedScreen(store: store)),
            AnyView(ApplicationsScreen(store: store)),
            // 3 and 4: Messages and Profile while SIGNED OUT (design G9). Signed
            // in, those two tabs are still the website.
            AnyView(SignedOutTab(store: store, title: "Messages", symbol: "bubble.left",
                                 heading: "Sign in to message employers",
                                 message: "Your conversations with employers about the jobs you apply for show here.")),
            AnyView(SignedOutTab(store: store, title: "Profile", symbol: "person",
                                 heading: "Sign in to build your profile",
                                 message: "Your CV and details, ready to send with every application.")),
            // 5: Profile SIGNED IN (build 17 review, D6/D7), native.
            AnyView(ProfileScreen(store: store)),
        ]
        for screen in screens {
            let host = UIHostingController(rootView: screen)
            host.view.translatesAutoresizingMaskIntoConstraints = false
            host.view.backgroundColor = UIColor(red: 246/255, green: 247/255, blue: 249/255, alpha: 1)
            host.view.isHidden = true
            addChild(host)
            content.addSubview(host.view)
            NSLayoutConstraint.activate([
                host.view.topAnchor.constraint(equalTo: content.topAnchor),
                host.view.leadingAnchor.constraint(equalTo: content.leadingAnchor),
                host.view.trailingAnchor.constraint(equalTo: content.trailingAnchor),
                host.view.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            ])
            host.didMove(toParent: self)
            nativeHosts.append(host)
        }
    }

    private func showNative(_ index: Int) {
        nativeIndex = index
        webOpenedFrom = nil
        for (i, host) in nativeHosts.enumerated() { host.view.isHidden = i != index }
        bridge.view.isHidden = true
        setBackBarVisible(false)
        setNeedsStatusBarAppearanceUpdate()
        updateBar()
    }

    private func showWeb(openedFrom: Int?) {
        nativeIndex = nil
        webOpenedFrom = openedFrom
        nativeHosts.forEach { $0.view.isHidden = true }
        bridge.view.isHidden = false
        setBackBarVisible(true)
        setNeedsStatusBarAppearanceUpdate()
        updateBar()
    }

    /// Apply or Message, from a native screen: the web page inside the app,
    /// with a native back to where they came from.
    /// What the navy bar's back says over a web page opened from a native
    /// screen ("Settings", "Profile"); nil falls back to the tab's name.
    private var webBackTitle: String?

    private func openWebFromNative(_ path: String, backTitle: String? = nil) {
        let from = nativeIndex
        webBackTitle = backTitle
        bridge.go(to: path)
        showWeb(openedFrom: from)
    }

    private func selectTab(_ index: Int) {
        guard index >= 0, index < tabs.count else { return }
        // Signed out (G1, G9): every candidate tab is native. Jobs is the board;
        // the other four explain what is inside and offer sign-in. Their host
        // indices are the tab indices.
        if session == nil {
            showNative(index)
            return
        }
        let tab = tabs[index]
        if let n = tab.native, role == .candidate {
            showNative(n)
        } else if let path = tab.path {
            bridge.go(to: path)
            showWeb(openedFrom: nil)
        }
    }

    // MARK: - A tapped notification

    /// Applications opens natively; a message opens its thread in Messages;
    /// anything else opens its page under the navy bar.
    private func openFromNotification(_ link: String) {
        guard session != nil else { return }
        if link == "/applications" || link.hasPrefix("/applications?") {
            showNative(2)
            store.refreshApplications()
        } else if link.hasPrefix("/messages") {
            bridge.go(to: link)
            showWeb(openedFrom: nil)
        } else if link.hasPrefix("/") {
            openWebFromNative(link, backTitle: "Jobs")
        }
    }

    // MARK: - Universal links

    /// thrivecareer.co.uk/auth/confirm opened the app (the confirm email, or a
    /// password reset). The website's own route verifies the token and sets
    /// the session in THIS web view, so the person is signed in here, not in
    /// Safari. A signup confirmation loads behind the native screens, and the
    /// session arriving closes the sign-in sheet as any sign-in does; a reset
    /// shows the website's form, which needs typing into.
    @discardableResult
    func openUniversalLink(_ url: URL) -> Bool {
        guard let host = url.host, host == "thrivecareer.co.uk" || host == "www.thrivecareer.co.uk",
              url.path.hasPrefix("/auth/confirm") else { return false }
        let path = url.path + (url.query.map { "?\($0)" } ?? "")
        let type = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == "type" })?.value
        DispatchQueue.main.async {
            if type == "recovery" {
                self.dismissSignIn()
                self.openWebFromNative(path, backTitle: "Jobs")
            } else {
                self.bridge.go(to: path)
            }
        }
        return true
    }

    // MARK: - The sign-in sheet (G2)

    private weak var signInSheet: UIViewController?

    private func presentSignIn() {
        guard signInSheet == nil, session == nil else { return }
        // iPad: THE WEBSITE'S OWN LOGIN PAGE, NOT THE SHEET. Apple's review of
        // build 29 (4 Nov 2026, iPad Air M3, iPadOS 27.2) could not sign in,
        // and not one request reached Supabase — the attempt died inside the
        // app, in the sheet or in its call to the hidden page. The website's
        // login works at both iPad orientations (driven), and a session it
        // creates closes everything through apply(_:) like any other.
        if UIDeviceIdiom.isPad {
            openWebFromNative("/login")
            return
        }
        let host = UIHostingController(rootView: SignInSheet(store: store, close: { [weak self] in
            self?.dismissSignIn(cancelled: true)
        }))
        // A large sheet on a phone; a 540pt form sheet on iPad (P10).
        host.modalPresentationStyle = UIDeviceIdiom.isPad ? .formSheet : .pageSheet
        host.preferredContentSize = CGSize(width: 540, height: 720)
        if let sheet = host.sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = true
        }
        signInSheet = host
        // Present from whatever is on top (a Where sheet may already be up).
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(host, animated: true)
    }

    private func dismissSignIn(cancelled: Bool = false) {
        if cancelled { store.pendingAfterSignIn = nil }
        signInSheet?.dismiss(animated: true)
        signInSheet = nil
    }

    /// G1: "the action completes after sign-in" — the job is saved, or the
    /// apply sheet opens.
    private func finishPendingAction() {
        guard let action = store.pendingAfterSignIn else { return }
        store.pendingAfterSignIn = nil
        switch action {
        case .save(let job):
            if !store.isSaved(job.id) { store.toggleSave(job) }
        case .apply(let job):
            openWebFromNative("/job/\(job.id)?apply=1")
        }
    }

    // MARK: - Back bar

    private func buildBackBar() {
        backBar.translatesAutoresizingMaskIntoConstraints = false
        backBar.backgroundColor = ThriveTheme.navyUI
        content.addSubview(backBar)

        backButton.translatesAutoresizingMaskIntoConstraints = false
        backButton.setImage(UIImage(systemName: "chevron.left"), for: .normal)
        backButton.titleLabel?.font = UIFont(name: "Inter-Medium", size: 17) ?? .systemFont(ofSize: 17)
        backButton.tintColor = .white
        backButton.setTitleColor(.white, for: .normal)

        webTitle.translatesAutoresizingMaskIntoConstraints = false
        webTitle.font = UIFont(name: "Inter-SemiBold", size: 17) ?? .systemFont(ofSize: 17, weight: .semibold)
        webTitle.textColor = .white
        webTitle.textAlignment = .center
        backBar.addSubview(webTitle)
        backButton.contentHorizontalAlignment = .leading
        backButton.addTarget(self, action: #selector(backTapped), for: .touchUpInside)
        backBar.addSubview(backButton)


        NSLayoutConstraint.activate([
            backBar.topAnchor.constraint(equalTo: content.topAnchor),
            backBar.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            backBar.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            backBar.bottomAnchor.constraint(equalTo: content.safeAreaLayoutGuide.topAnchor, constant: 44),
            backButton.leadingAnchor.constraint(equalTo: backBar.leadingAnchor, constant: 8),
            backButton.bottomAnchor.constraint(equalTo: backBar.bottomAnchor),
            backButton.heightAnchor.constraint(equalToConstant: 44),
            backButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
            webTitle.centerXAnchor.constraint(equalTo: backBar.centerXAnchor),
            webTitle.centerYAnchor.constraint(equalTo: backButton.centerYAnchor),
            webTitle.widthAnchor.constraint(lessThanOrEqualTo: backBar.widthAnchor, multiplier: 0.6),
        ])
        backBar.isHidden = true
    }

    private func setBackBarVisible(_ visible: Bool) {
        if let from = webOpenedFrom, visible {
            let title = webBackTitle ?? ["Jobs", "Saved", "Applications", "Messages", "Profile", "Profile"][min(max(from, 0), 5)]
            backButton.setTitle(" \(title)", for: .normal)
        }
        // A web TAB (Messages, Profile, the employer pages) has no back: its
        // navy bar carries its title instead (design E2).
        backButton.isHidden = webOpenedFrom == nil
        backBar.isHidden = !visible
        webTopToContent.isActive = false
        webTopToBackBar.isActive = false
        (visible ? webTopToBackBar : webTopToContent).isActive = true
        view.setNeedsLayout()
    }

    @objc private func backTapped() {
        guard let from = webOpenedFrom else { return }
        showNative(from)
        // They may have just applied or sent a message.
        store.refreshApplications()
        store.refreshSaved()
        // They may have changed their details or uploaded a CV.
        if from == 5 { store.refreshProfile() }
    }

    // MARK: - Session and role

    private func refreshSession() {
        guard let store = bridge.cookieStore else { return }
        ThriveSession.read(from: store) { [weak self] session in
            DispatchQueue.main.async { self?.apply(session) }
        }
    }

    private func apply(_ newSession: ThriveSession?) {
        guard let newSession = newSession else {
            if session != nil || role != nil {
                // Signed out: clear everything the phone holds (design rule).
                store.clearForSignOut()
                // The board is public: load it again at once, or Jobs sits on
                // its skeleton (seen after deleting an account). Next turn of
                // the run loop, so the session below is already cleared.
                DispatchQueue.main.async { [weak self] in
                    self?.store.refreshJobs()
                    self?.store.refreshHome()
                }
            }
            session = nil
            role = nil
            roleUserId = nil
            roleConfirmed = false
            // Sign-out clears what the phone holds (design rule): the
            // remembered role goes with the rest.
            ThriveRootViewController.forgetRoles()
            unreadMessages = 0
            unreadNotifications = 0
            unreadAskedAt = nil
            store.signedIn = false
            tabs = ThriveRootViewController.candidateTabs
            // G1: signed out, the app is native Jobs, not a sign-in wall. A web
            // page opened from a native screen (the terms, say) is left alone.
            // Signed in, Profile is host 5; signed out it is host 4.
            if nativeIndex == 5 { showNative(4) }
            else if nativeIndex == nil && webOpenedFrom == nil { showNative(0) } else { updateBar() }
            return
        }
        let previousToken = session?.accessToken
        session = newSession
        store.signedIn = true
        if roleUserId == newSession.userId, role != nil, roleConfirmed {
            // A fresh token (the web page refreshed it): send any saves waiting on it.
            if newSession.accessToken != previousToken { store.syncPending() }
            updateBar()
            return
        }
        let userId = newSession.userId
        // An expired token gets a 401; the web page refreshes it and the cookie
        // change brings us back here. Until then the bar stays hidden — unless
        // there is no connection, when the web page cannot refresh it at all.
        if newSession.isExpired {
            if !store.online { useRememberedRole(for: userId) } else { updateBar() }
            return
        }
        newSession.get("employer_profiles?select=id&user_id=eq.\(userId)&limit=1") { [weak self] status, data in
            guard let self = self else { return }
            guard status == 200, let data = data,
                  let rows = try? JSONSerialization.jsonObject(with: data) as? [Any] else {
                // Status 0 is no answer at all: the server could not be
                // reached. Only then is the remembered role used. An answer
                // that is an error (401, 500) is not guessed past.
                if status == 0 { self.useRememberedRole(for: userId) } else { self.updateBar() }
                return
            }
            let found: Role = rows.isEmpty ? .candidate : .employer
            ThriveRootViewController.rememberRole(found, for: userId)
            self.setRole(found, for: userId, confirmed: true)
        }
    }

    /// Offline: the tab set from the last time the server answered for this
    /// person on this phone. It came from the same row, so it is the right bar
    /// unless the account changed side since — and it is checked again the
    /// moment the connection is back. Never remembered: the bar stays hidden.
    private func useRememberedRole(for userId: String) {
        guard let remembered = ThriveRootViewController.rememberedRole(for: userId) else {
            updateBar()
            return
        }
        setRole(remembered, for: userId, confirmed: false)
    }

    private func setRole(_ newRole: Role, for userId: String, confirmed: Bool) {
        let previous = self.role
        self.role = newRole
        self.roleUserId = userId
        self.roleConfirmed = confirmed
        if self.role == .candidate && previous != .candidate {
            self.store.refreshAll()
            self.store.registerDeviceToken()
            self.tabs = ThriveRootViewController.candidateTabs
            self.dismissSignIn()
            // G2: an existing candidate goes back to the screen they came
            // from. Messages was a placeholder while signed out and is the
            // website signed in; Profile is native either way (host 4 out,
            // host 5 in, through the tab). First launch: Jobs (A1).
            let back = self.nativeIndex
            if let b = back, b >= 3 { self.selectTab(b) } else { self.showNative(back ?? 0) }
            self.finishPendingAction()
        } else if self.role == .employer && previous != .employer {
            // G8: an employer gets the four employer tabs, all website.
            self.dismissSignIn()
            self.store.pendingAfterSignIn = nil
            self.tabs = ThriveRootViewController.employerTabs
            if self.nativeIndex != nil {
                self.bridge.go(to: "/employer/dashboard")
                self.showWeb(openedFrom: nil)
            } else {
                self.updateBar()
            }
        } else {
            self.updateBar()
        }
    }

    // MARK: - The remembered role (one per signed-in user, on this phone)

    private static let rolesKey = "thrive.roleByUser"

    private static func rememberRole(_ role: Role, for userId: String) {
        var all = (UserDefaults.standard.dictionary(forKey: rolesKey) as? [String: String]) ?? [:]
        all[userId] = role == .employer ? "employer" : "candidate"
        UserDefaults.standard.set(all, forKey: rolesKey)
    }

    private static func rememberedRole(for userId: String) -> Role? {
        let all = (UserDefaults.standard.dictionary(forKey: rolesKey) as? [String: String]) ?? [:]
        switch all[userId] {
        case "employer": return .employer
        case "candidate": return .candidate
        default: return nil
        }
    }

    private static func forgetRoles() {
        UserDefaults.standard.removeObject(forKey: rolesKey)
    }

    private func pathChanged(_ path: String) {
        currentPath = path
        // The website itself navigated to a page a native screen now owns (a
        // menu link, a redirect after applying): show the native screen.
        if role == .candidate, nativeIndex == nil {
            let owned: [(String, Int)] = [("/saved-jobs", 1), ("/applications", 2)]
            // The website's own dashboard is the Profile tab's old page: the
            // app shows its native Profile instead (build 17 review: "Drop the
            // TODAY card, the Recommended cards…").
            if path == "/dashboard" || path.hasPrefix("/dashboard?") {
                showNative(5)
                return
            }
            if path == "/jobs" || path.hasPrefix("/jobs?") {
                showNative(0)
                return
            }
            if let hit = owned.first(where: { path.hasPrefix($0.0) }) {
                showNative(hit.1)
                return
            }
        }
        updateBar()
    }

    // MARK: - The bar

    private func updateBar() {
        let onNoBarPage = nativeIndex == nil &&
            ThriveRootViewController.noBarPrefixes.contains { currentPath.hasPrefix($0) }
        // Signed out, the bar shows the candidate tabs (G1). Signed in, it waits
        // for the role, which comes from a row, never from user_metadata.
        guard session == nil || role != nil, !onNoBarPage else {
            setBarVisible(false)
            bridge.setNativeNav(false, force: true)
            // Sign-in pages and the like: no app navigation, so no navy bar.
            if nativeIndex == nil && webOpenedFrom == nil { setBackBarVisible(false) }
            return
        }
        if nativeIndex == nil && backBar.isHidden { setBackBarVisible(true) }
        let wanted = role == .employer ? ThriveRootViewController.employerTabs : ThriveRootViewController.candidateTabs
        // The app is providing navigation: the website hides its own. It also
        // says WHICH tabs it draws, so the More page can drop the rows that
        // stand in for tabs an older build lacks (lib/phoneNav.ts,
        // onlyInAppWithout). Build 30 sends no list, so those rows show there.
        bridge.setNativeNav(true, tabs: wanted.map { $0.title.lowercased() }, force: true)
        if wanted.map({ $0.title }) != (tabBar.items ?? []).map({ $0.title ?? "" }) {
            tabs = wanted
            tabBar.items = tabs.enumerated().map { index, tab in
                UITabBarItem(title: tab.title, image: UIImage(systemName: tab.symbol), tag: index)
            }
        }
        let match: Int?
        if let n = nativeIndex {
            // Hosts 3 and 4 (signed-out Messages and Profile) sit at their tab index.
            match = (n == 3 || n == 4) ? n : tabs.firstIndex { $0.native == n }
        } else if let from = webOpenedFrom {
            match = tabs.firstIndex { $0.native == from }
        } else {
            match = tabs.firstIndex { tab in tab.matches.contains { currentPath.hasPrefix($0) } }
        }
        tabBar.selectedItem = match.flatMap { tabBar.items?[$0] }
        // The items can have just been rebuilt above, which drops a badge.
        applyBadges()
        refreshBadges()
        // The navy bar over a web tab names it.
        webTitle.text = (nativeIndex == nil && webOpenedFrom == nil) ? match.map { tabs[$0].title } : nil
        // The bar hides on job detail so Apply is never covered (design A2).
        setBarVisible(!(nativeIndex != nil && store.hideTabBar))
    }

    /// Writes the stored counts onto the employer's Messages and More tabs.
    /// The candidate tabs are left exactly as they were (design: unchanged).
    private func applyBadges() {
        guard role == .employer, let items = tabBar.items else { return }
        func label(_ n: Int) -> String? { n > 0 ? (n > 99 ? "99+" : String(n)) : nil }
        for (i, tab) in tabs.enumerated() where i < items.count {
            if tab.path == "/messages" { items[i].badgeValue = label(unreadMessages) }
            if tab.path == "/employer/more" { items[i].badgeValue = label(unreadNotifications) }
        }
    }

    /// Asks the website for the two counts behind the badges. Runs from
    /// updateBar, which fires on every page change, so it is held to once every
    /// 15 seconds. Employers only.
    private func refreshBadges() {
        guard role == .employer, let s = session, !s.isExpired else { return }
        if let at = unreadAskedAt, Date().timeIntervalSince(at) < 15 { return }
        unreadAskedAt = Date()
        ThriveAPI.get("/me/unread", token: s.accessToken, as: UnreadCounts.self) { [weak self] result in
            guard let self = self, case .success(let counts) = result else { return }
            self.unreadMessages = counts.messages
            self.unreadNotifications = counts.notifications
            self.applyBadges()
        }
    }

    private func setBarVisible(_ visible: Bool) {
        tabBar.isHidden = !visible
        contentBottomToBar.isActive = false
        contentBottomToEdge.isActive = false
        (visible ? contentBottomToBar : contentBottomToEdge).isActive = true
        view.setNeedsLayout()
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard item.tag >= 0, item.tag < tabs.count else { return }
        let tab = tabs[item.tag]
        if tab.path == nil {
            // No tab is pathless since the More page (14 Nov 2026); kept so a
            // future action tab has somewhere to go. It used to open the menu.
            bridge.openSideMenu()
            updateBar()
            return
        }
        selectTab(item.tag)
    }
}
