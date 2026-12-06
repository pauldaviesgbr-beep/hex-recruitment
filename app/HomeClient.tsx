'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Header from '@/components/Header'
import ThriveMark from '@/components/ThriveMark'
import { supabase } from '@/lib/supabase'
import { supabaseJobToJob } from '@/lib/types'
import type { Job } from '@/lib/mockJobs'
import JobCard, { CardApply, CardSave, jobCardListClass } from '@/components/JobCard'
import { useSavedJobs } from '@/lib/useSavedJobs'
import { Ico } from '@/components/icons'
import { EMPLOYER_COHORT_CAP } from '@/lib/constants/cohort'
import { BRAND_NAME, BRAND_TAGLINE } from '@/lib/constants/brand'
import { foundingPhraseShort } from '@/lib/trialUtils'
import styles from './page.module.css'
import CookieSettingsButton from '@/components/CookieSettingsButton'

// Product demo clips (muted screen-captures) hosted in Supabase storage.
const DEMO_BASE = 'https://aaljufxcniacfggqiuls.supabase.co/storage/v1/object/public/job-banners/site'

// THE HOME PAGE'S CLIENT HALF. app/page.tsx is a server page now: it counts
// the founding spots on the server (cached, refreshed every 5 minutes) and
// hands the number in, so the founding strip arrives WITH the page instead of
// ~6 seconds after it (design 26, round 2 follow-up). null means the server
// could not count — then this falls back to the client fetch, and the strip's
// reserved height holds the space until it lands.
export default function HomeClient({ initialSpotsRemaining }: { initialSpotsRemaining: number | null }) {
  const router = useRouter()
  // Save on the home cards and rows: the board's own save (lib/useSavedJobs).
  const { isSaved, toggleSave } = useSavedJobs()
  const [authRedirecting, setAuthRedirecting] = useState(false)
  const [spotsRemaining, setSpotsRemaining] = useState<number | null>(initialSpotsRemaining)
  const [liveJobs, setLiveJobs] = useState<number | null>(null)
  const [rolesWithSalary, setRolesWithSalary] = useState<number | null>(null)
  const [newestRoles, setNewestRoles] = useState<Job[]>([])
  const [searchWhat, setSearchWhat] = useState('')
  const [searchWhere, setSearchWhere] = useState('')

  // Redirect logged-in users to their dashboard (non-blocking — page renders immediately)
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setAuthRedirecting(true)
        const role = session.user.user_metadata?.role
        router.replace(role === 'employer' ? '/employer/dashboard' : '/dashboard')
      }
    }).catch(() => {
      // Supabase unreachable — just show landing page
    })
  }, [router])

  // THE FALLBACK ONLY. The count normally arrives with the page (app/page.tsx,
  // server-rendered and cached). This client fetch runs only when the server
  // could not count, so a cold /api/check-spots no longer decides when the
  // strip appears. Fail-soft: on error the strip stays empty in its reserved
  // space rather than claim a number we do not have.
  useEffect(() => {
    if (initialSpotsRemaining !== null) return
    fetch('/api/check-spots')
      .then(r => r.json())
      .then(d => {
        if (typeof d?.spotsRemaining === 'number') setSpotsRemaining(d.spotsRemaining)
      })
      .catch(() => {})
  }, [initialSpotsRemaining])

  // Live inventory proof — count of active roles on the board. Active jobs are
  // publicly readable, so the anon client can count them. Fail-soft (hidden on error).
  useEffect(() => {
    supabase.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'active')
      .then(({ count }) => { if (typeof count === 'number') setLiveJobs(count) })
  }, [])

  // HOW MANY LIVE ROLES ACTUALLY CARRY A FIGURE. `salary_max is not null` is
  // the wrong test and would have passed: two imported Goldenkeys rows store a
  // literal 0 in both salary columns. Above zero is the question, and there are
  // no rows with a min but no max, so this one filter is exact.
  //
  // Fail-soft in the honest direction: if this never answers, rolesWithSalary
  // stays null and the salary clause simply is not said. A claim we cannot
  // support has to fall out of the sentence, not default into it.
  useEffect(() => {
    supabase.from('jobs').select('*', { count: 'exact', head: true })
      .eq('status', 'active').gt('salary_max', 0)
      .then(({ count }) => { if (typeof count === 'number') setRolesWithSalary(count) })
  }, [])

  // The newest live roles, for the cards under the search.
  //
  // select('*') deliberately — a widened select is a change to a query and a
  // query is not type-checked. Naming a column that does not exist makes
  // PostgREST reject the WHOLE request, and the page would fall into its
  // no-roles branch and look like an empty board rather than an error. The
  // mapper takes the whole row anyway.
  useEffect(() => {
    let alive = true
    ;(async () => {
      const { data } = await supabase
        .from('jobs')
        .select('*')
        .eq('status', 'active')
        .order('posted_at', { ascending: false })
        // SIX (design 26, A): three rows on a phone, a 2x2 of four from 769,
        // a 3x2 of six from 1024. One query either way; CSS shows the right number.
        .limit(6)
      if (!alive) return
      setNewestRoles((data || []).map(supabaseJobToJob))
    })()
    return () => { alive = false }
  }, [])

  // THE LABEL FOLLOWS THE DATA. "NEWEST TODAY" is a claim about today, and
  // nothing has been posted today — the newest live role is two days old, and
  // only 4 of 251 were posted in the last week. A hard-coded label would have
  // been false on the day it shipped.
  const newestPosted = newestRoles[0] ? new Date(newestRoles[0].postedDate || newestRoles[0].postedAt) : null
  const daysSinceNewest = newestPosted && !isNaN(newestPosted.getTime())
    ? Math.floor((Date.now() - newestPosted.getTime()) / 86400000)
    : null
  const newestLabel = daysSinceNewest === null ? 'NEWEST ON THRIVE'
    : daysSinceNewest <= 0 ? 'NEWEST TODAY'
    : daysSinceNewest <= 7 ? 'NEWEST THIS WEEK'
    : 'NEWEST ON THRIVE'

  // If a logged-in session was found, show minimal UI while redirecting
  if (authRedirecting) {
    return (
      <main>
        <Header />
        <div style={{ minHeight: '80vh' }} />
      </main>
    )
  }

  return (
    <main>
      <Header />

      {/* ── THE HERO IS THE JOB SEARCH ─────────────────────────────────────
          It used to be "From job ad to signed offer, in one place." with four
          employer proof cards and a "Hire on Thrive" primary. A stranger who
          taps a job post and lands here is looking for WORK, and the page they
          arrived on argued for the product to somebody else. Candidate signups
          were down ~50% and this is the top of that funnel.

          The employer story is not deleted — it is everything below this
          section, which is where it belongs.

          EVERY NUMBER AND CLAIM HERE COMES FROM THE ROWS. The design specified
          "251 roles live now, with the salary on every one" and 251 was right
          on the day it was written — but a figure typed into a page is a
          figure that goes stale silently, and the salary half is a CLAIM, not
          a count. Both are computed below. */}
      <section className={styles.hero}>
        <div className={styles.heroInner}>
          <h1 className={styles.heroTitle}>
            Hospitality jobs worth{' '}
            <br className={styles.heroTitleBreak} />
            building a career on.
          </h1>

          <form
            className={styles.heroSearch}
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              const params = new URLSearchParams()
              if (searchWhat.trim()) params.set('search', searchWhat.trim())
              if (searchWhere.trim()) params.set('city', searchWhere.trim())
              // Empty is not a dead end: with no terms this is "Browse all
              // jobs", which is exactly what the button says it is.
              router.push(params.toString() ? `/jobs?${params}` : '/jobs')
            }}
          >
            <div className={styles.heroField}>
              <Ico name="search" size={20} />
              <input
                type="search"
                className={styles.heroInput}
                value={searchWhat}
                onChange={(e) => setSearchWhat(e.target.value)}
                placeholder="Chef, bartender, manager…"
                aria-label="Job title or keyword"
              />
            </div>
            <span className={styles.heroFieldRule} aria-hidden="true" />
            <div className={styles.heroField}>
              <Ico name="map-pin" size={20} />
              <input
                type="text"
                className={styles.heroInput}
                value={searchWhere}
                onChange={(e) => setSearchWhere(e.target.value)}
                placeholder="Town or postcode"
                aria-label="Town or postcode"
              />
            </div>
            <button type="submit" className={styles.heroSearchBtn}>
              Browse all jobs
            </button>
          </form>

          {/* THE SALARY HALF IS A CLAIM AND IT IS FALSE TODAY FOR TWO ROWS.
              Two imported Goldenkeys listings carry salary_min = 0 AND
              salary_max = 0, so "the salary on every one" would be a sentence
              the board does not support. It is rendered only when the count of
              live roles with a real figure equals the count of live roles.
              Note that `salary_max is not null` is NOT the test — both those
              rows pass it. The value has to be above zero. */}
          {/* SAME SHAPE AS THE FOUNDING STRIP: the <p> always renders and
              reserves its line, and only the sentence waits for the count.
              The claim itself is still gated exactly as before — nothing is
              said until liveJobs is known and above zero. */}
          <p className={styles.heroUnderline}>
            {liveJobs !== null && liveJobs > 0 && (
              <>
                <strong>{liveJobs.toLocaleString()}</strong> roles live now
                {rolesWithSalary !== null && rolesWithSalary === liveJobs && ', with the salary on every one'}
                . No account needed to look.
              </>
            )}
          </p>

        </div>
      </section>

      {/* THE NEWEST ROLES SIT BELOW THE NAVY, NOT INSIDE IT. The design frame
          closes the hero block after the roles-live line and puts the cards in
          their own section on the page background — white cards on navy read as
          part of the search, and they are not: they are the board starting. */}
      <section className={styles.heroRolesSection}>
        <div className={styles.heroRolesInner}>
        {/* "NEWEST TODAY" IS A CLAIM ABOUT TODAY. Nothing was posted today —
            the newest live role is from 21 Aug — so a hard-coded label would
            be false on the day it shipped, and false again on most days: only
            4 of the 251 live roles were posted in the last week. The label
            follows the data. */}
        {newestRoles.length > 0 && (
          <>
            {/* THE WAY INTO THE BOARD, AND IT SITS ON THE EYEBROW'S LINE
                RATHER THAN UNDER THE CARDS. Every navigation control on the
                first screen was an account control — Log in and Sign up and
                nothing else — so a reviewer enumerating this page finds two
                account doors, a form and four cards, and concludes the product
                wants an account before it shows anything. The count sentence
                contradicts that and cannot fix it: a sentence is not a control.

                UNDER THE CARDS WOULD NOT HAVE BEEN ON THE FIRST SCREEN. At 390
                the cards end around y≈740-780 of 844, so the fix for "no route
                on the first screen" would have landed below the fold — at the
                one width where it matters most. On this line it is above the
                cards at every width, and it costs no height: the line already
                exists.

                THE COUNT IS THE SAME liveJobs THE HERO SENTENCE USES AND IS
                NEVER TYPED. Gated identically, so before it lands this reads
                "See all jobs →" and never "See all 0 jobs →". JOBS, not roles:
                it points at a page titled Browse Jobs, and a reviewer matching
                a link to its destination should not have to translate. */}
            <div className={styles.heroRolesEyebrowRow}>
              <p className={styles.heroRolesEyebrow}>{newestLabel}</p>
              <Link href="/jobs" className={styles.heroRolesSeeAll}>
                {liveJobs !== null && liveJobs > 0
                  ? `See all ${liveJobs.toLocaleString()} jobs →`
                  : 'See all jobs →'}
              </Link>
            </div>
            {/* THE TEXT-LED HOME CARDS (design 26, A). No image, no logo,
                the shared pay text ("£42k a year", never "£42k/year").
                PHONE: three 1b rows in one boxed list, line 3 "via {recruiter}
                · age". FROM 769: the 1a card at a fixed 248px — 2x2, then 3x2
                from 1024 — with the title clamped to two lines (design's call:
                the fixed height is what makes the reserve below exact). The
                full title is still on the phone rows and on every advert.
                NOT TRUNCATED AT THE EN DASH anywhere: 40 live listings would
                collapse to "Chef De Partie". */}
            {/* ROUND 3B. PHONE: three compact cards, the board's own card.
                FROM 769: the LARGE card's home variant — stacked, a 23px title
                clamped to two lines (the only clamp anywhere; the full title is
                one tap away) and "View job" in place of Apply. */}
            <div className={`${jobCardListClass} ${styles.homeList}`}>
              {newestRoles.slice(0, 3).map(job => (
                <JobCard
                  key={job.id}
                  job={job}
                  saved={isSaved(job.id)}
                  onToggleSave={j => toggleSave(j.id)}
                />
              ))}
            </div>
            <div className={styles.homeGrid}>
              {newestRoles.slice(0, 6).map((job, i) => (
                <div key={job.id} className={i >= 4 ? styles.homeCardWide : undefined}>
                  <JobCard
                    job={job}
                    size="large"
                    variant="home"
                    actions={<>
                      <CardApply href={`/job/${job.id}`}>View job</CardApply>
                      <CardSave saved={isSaved(job.id)} onToggle={() => toggleSave(job.id)} />
                    </>}
                  />
                </div>
              ))}
            </div>
          </>
        )}
        </div>
      </section>

      {/* The founding-cohort offer. It was inside the hero, arguing to
          employers on a screen that now belongs to candidates. It is the one
          money claim we are allowed to make, so it moves rather than goes.

          IT RENDERS NOTHING UNTIL THE COUNT IS KNOWN, AND THAT IS THE WHOLE
          FIX. There used to be a `: ` branch here — "First 100 employers get
          12 months free · no card needed · free for candidates to apply" —
          shown while `spotsRemaining` was still null.

          `spotsRemaining` is fetched client-side, so that placeholder was on
          screen for the whole of every cold load: A MONEY CLAIM ABOUT AN OFFER
          WE HAD NOT COUNTED, on the candidate-facing home page, and the first
          thing an App Store reviewer saw. It also said something different
          from the settled text, so the strip visibly rewrote itself.

          THE LINE DIRECTLY ABOVE THIS ONE ALREADY HANDLED THE SAME PROBLEM THE
          RIGHT WAY. `liveJobs !== null && liveJobs > 0` renders nothing until
          it knows, for exactly the reason argued in its own comment: a count
          that never answers must drop the claim rather than default it in.
          Two treatments of one question, forty lines apart, and the one that
          invented a value was the one a candidate saw. */}
      {/* THE ELEMENT IS ALWAYS RENDERED; ONLY THE WORDS WAIT. The <p> holds
          its own height from the first paint (see .foundingStrip's min-height),
          so the band is there immediately and nothing below it moves when the
          count lands. Making the whole <p> conditional would have removed the
          false claim and introduced a 46-67px jump in its place. */}
      <p className={styles.foundingStrip}>
        {spotsRemaining !== null
          ? `${spotsRemaining} of ${EMPLOYER_COHORT_CAP} founding spots left · ${foundingPhraseShort()} · no card needed`
          : ''}
      </p>


      {/* FEATUREDJOBS IS GONE FROM THIS PAGE — the hero does its job now, and
          does it above the fold.
          It sat immediately below the hero showing "Live roles hiring now" from
          the same inventory the hero's cards come from, so Reception Manager,
          Head Chef and Chef De Partie each appeared TWICE inside one scroll.
          A board of 251 read as a board of four.
          The component itself is left in place and is now mounted nowhere — on
          the list with CandidateCardSlider and notifIcon, not deleted in a pass
          that was not about deleting it. */}

      {/* See it in action — real product demos (pipeline + offer signing) */}
      <section className={styles.seeItSection}>
        <div className={styles.sectionInner}>
          <h2 className={styles.sectionTitle}>See Thrive in action</h2>
          <p className={styles.sectionSubtitle}>From job ad to signed offer without leaving the page — no spreadsheets, no CV black holes.</p>
          <div className={styles.demoRows}>
            <div className={styles.demoRow}>
              <div className={styles.demoVideoWrap}>
                <video className={styles.demoVideo} src={`${DEMO_BASE}/pipeline.mp4`} poster={`${DEMO_BASE}/pipeline-poster.jpg`} autoPlay muted loop playsInline preload="metadata" />
              </div>
              <div className={styles.demoText}>
                <h3 className={styles.demoTitle}>Manage every applicant</h3>
                <p className={styles.demoBody}>Drag candidates through your pipeline and book interviews in a click. Every application tracked from CV to offer — no spreadsheets, no black holes.</p>
              </div>
            </div>
            <div className={styles.demoRow}>
              <div className={styles.demoVideoWrap}>
                <video className={styles.demoVideo} src={`${DEMO_BASE}/offer.mp4`} poster={`${DEMO_BASE}/offer-poster.jpg`} autoPlay muted loop playsInline preload="metadata" />
              </div>
              <div className={styles.demoText}>
                <h3 className={styles.demoTitle}>Make an offer in seconds</h3>
                <p className={styles.demoBody}>Generate a branded offer letter and sign it in-platform — signed both sides, no printing, scanning or chasing.</p>
              </div>
            </div>
            <div className={styles.demoRow}>
              <div className={styles.demoVideoWrap}>
                <video className={styles.demoVideo} src={`${DEMO_BASE}/ai-questions.mp4`} poster={`${DEMO_BASE}/ai-questions-poster.jpg`} autoPlay muted loop playsInline preload="metadata" />
              </div>
              <div className={styles.demoText}>
                <h3 className={styles.demoTitle}>AI interview questions</h3>
                <p className={styles.demoBody}>Thrive reads the CV and the role and suggests sharp, tailored questions — so you walk into every interview prepared.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* What You Get — free launch offer */}
      <section className={`${styles.benefits}`}>
        <div className={styles.sectionInner}>
          <h2 className={styles.sectionTitle}>Everything you need to hire — completely free</h2>
          <p className={styles.sectionSubtitle}>The first {EMPLOYER_COHORT_CAP} employers get {foundingPhraseShort()}. No card. No catch.</p>
          <div className={`${styles.benefitsGrid}`}>
            <div className={styles.benefitCard}>
              <div className={styles.benefitIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                  <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                </svg>
              </div>
              <h3 className={styles.benefitTitle}>Post unlimited jobs</h3>
              <p className={styles.stepText}>Post unlimited jobs. Reach hospitality candidates actively searching in your area.</p>
            </div>
            <div className={styles.benefitCard}>
              <div className={styles.benefitIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <h3 className={styles.benefitTitle}>Search candidates directly</h3>
              <p className={styles.stepText}>Browse profiles by skills, location, and availability. Message candidates before they even apply.</p>
            </div>
            <div className={styles.benefitCard}>
              <div className={styles.benefitIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
              </div>
              <h3 className={styles.benefitTitle}>Easy onboarding</h3>
              <p className={styles.stepText}>Send us your live roles and we&apos;ll build your account and load them for you — in minutes. Optional premium job imagery, free.</p>
            </div>
            <div className={styles.benefitCard}>
              <div className={styles.benefitIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
              </div>
              <h3 className={styles.benefitTitle}>Analytics that show what works</h3>
              <p className={styles.stepText}>See which jobs get views, where candidates come from, and how your hiring funnel performs.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className={`${styles.finalCta}`}>
        <div className={styles.sectionInner}>
          <h2 className={styles.finalCtaTitle}>Ready to get started?</h2>
          <p className={styles.finalCtaText}>
            Join free today. No credit card required.
          </p>
          <div className={styles.heroCtas}>
            <Link href="/register/employer-free" className={styles.ctaPrimary}>
              Hire on Thrive →
            </Link>
            <Link href="/register/employee" className={styles.ctaSecondary}>
              Find a job
            </Link>
          </div>
        </div>
      </section>

      {/* Schema Markup */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              name: BRAND_NAME,
              url: 'https://thrivecareer.co.uk',
              potentialAction: {
                '@type': 'SearchAction',
                target: {
                  '@type': 'EntryPoint',
                  urlTemplate: 'https://thrivecareer.co.uk/jobs?search={search_term_string}',
                },
                'query-input': 'required name=search_term_string',
              },
            },
            {
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: BRAND_NAME,
              url: 'https://thrivecareer.co.uk',
              logo: 'https://thrivecareer.co.uk/icon.svg',
              sameAs: ['https://www.linkedin.com/company/thrivecareers'],
            },
          ]),
        }}
      />

      {/* Footer */}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <ThriveMark size={24} />
            <div className={styles.footerBrandText}>
              <span className={styles.footerLogo}>Thrive</span>
              <span className={styles.footerTagline}>{BRAND_TAGLINE}</span>
            </div>
          </div>
          <div className={styles.footerLinks}>
            <Link href="/terms" className={styles.footerLink}>Terms of Service</Link>
            <Link href="/privacy-policy" className={styles.footerLink}>Privacy Policy</Link>
            <CookieSettingsButton className={styles.footerLink} />
            <Link href="/jobs" className={styles.footerLink}>Browse Jobs</Link>
            <Link href="/support" className={styles.footerLink}>Support</Link>
          </div>
          <p className={styles.footerCopy}>&copy; 2026 Thrive. All rights reserved.</p>
        </div>
      </footer>
    </main>
  )
}
