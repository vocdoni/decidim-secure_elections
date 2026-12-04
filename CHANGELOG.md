# Changelog

All notable changes to this module are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the module follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Security tab** injected into the upstream `decidim-elections` admin (Main,
  Questions, Census, Security, Dashboard). Owns the Vocdoni opt-in and the
  second-factor challenge — email OTP, SMS OTP, both, or none.
- **`Decidim::Elections::Vocdoni::Process` sidecar** (`decidim_vocdoni_processes`
  table) keyed to `Decidim::Elections::Election`. Its presence is the opt-in
  signal; it carries the Vocdoni process id, chain id, member-group id and a
  per-question metadata bag.
- **`PublishElectionJob`** — subscribes to upstream's
  `publish_election`/`update_election_status` events, pushes the roster to the
  Vocdoni memberbase, builds a member group, validates the census, creates and
  publishes the process on chain. Manual-start elections push at Start-time;
  scheduled elections push at `start_at`. Reschedules itself when the admin
  moves `start_at`.
- **`SyncProcessJob`** — mirrors the on-chain state of a published process into
  the sidecar so the admin dashboard reads from local columns rather than the
  SaaS.
- **`EndProcessOnChainJob`** — subscribes to
  `update_election_status:after` with `action == :end` and moves every
  question of the Vocdoni process to status `ENDED` via
  `PUT /processes/{id}/questions/status`, so clicking "End election" in the
  admin also closes the process on chain (final tally, explorer flips out of
  "Voting open / Provisional"). Chains a `SyncElectionResultsJob` so the
  tally auto-populates once the chain has decrypted it.
- **`SyncElectionResultsJob`** — subscribes to
  `update_election_status:after` with `action == :publish_results` and pulls
  `GET /processes/{id}/results` from the SaaS, mirroring the on-chain tally
  into `Decidim::Elections::ResponseOption#votes_count` so the Decidim
  results view stops rendering 0/0/0 after publish. Two run modes:
  `:poll_until_final` (default) reschedules on a bounded cadence
  (30 attempts × 120 s) until every question reports `finalResults: true` —
  required for `secretUntilTheEnd` elections whose chain-side tally is only
  decrypted after ENDED, on the order of minutes, without any SaaS event
  to notify. `:one_shot` applies whatever the chain currently reports and
  returns, used by `SyncProcessJob`'s live-results tick.
- **Live results for `results_availability: "real_time"`** — `SyncProcessJob`
  now piggybacks a `:one_shot` `SyncElectionResultsJob` on every tick while
  the SaaS reports `READY`/`ONGOING`/`PAUSED`, and reschedules itself every
  10 s for real_time elections (300 s for the rest). Explorer.vote uses the
  same tick rate; investigation confirmed no push/webhook/SSE exists at
  either the SaaS or the Vochain node layer, so polling is the only option.
- **`ApiClient`** — Ruby client for the Vocdoni SaaS REST API, no Node.js
  runtime on the server. Elections, organizations and async jobs surfaces.
- **Static in-browser voting page** under `public/vocdoni/vote.html`, served by
  middleware. Census authentication, ephemeral key generation, ballot encoding
  and vote relay all run in the voter's browser against the Vocdoni API. The
  Decidim server never sees a ballot.
- **`decidim_elections_vocdoni:create_organization`**,
  **`decidim_elections_vocdoni:doctor`** and
  **`decidim_elections_vocdoni:purge_stale_drafts`** rake tasks.
- **"Your security configuration" card on the Dashboard tab** — one sentence
  stating the election's saved security level (simple vote, secret and
  verifiable vote, or secret and verifiable vote with a one-time code). Shown
  after the Results card of a published election and before the Main card of
  an unpublished one. Upstream's Dashboard has no view hook, so the module
  ships a copy of its `dashboard.html.erb` with the card added, on the view
  path of `Decidim::Elections::Admin::ElectionsController` only; a spec pins
  the SHA-256 of upstream's file and fails when upstream changes it.
- **Vote-driven live results** for `real_time` elections: after a cast the
  booth posts to `POST …/elections/:id/vocdoni_cast_notification`, which starts
  (or extends) one results-sync chain per election on a 5–60 s backoff. The
  fixed live poll runs every 60 s as a fallback. Adds columns to
  `decidim_vocdoni_processes`: run `decidim_elections_vocdoni:install:migrations`
  and `db:migrate` when upgrading.
- **Explorer links**: once an election is on chain, the public election page
  gets a "Vocdoni explorer" tab and the admin Dashboard a card, each with one
  link per question to `<explorer_url>/process/<electionId>`.
- **Publish failure alert**: the admin Dashboard shows why the last Vocdoni
  publish failed and a "Retry publication" button that re-enqueues the publish.
  When the integrator wallet cannot pay for it (SaaS 402) it shows the cost; an
  organization admin gets a link to top up on the Vocdoni platform (derived
  from `api_url`, or `VOCDONI_PLATFORM_URL`), any other admin is asked to
  contact their organization admin. The process sync no longer turns a failed publish back into
  `publishing`.

### Changed

- The booth votes with the whole CSP sign result (`csp`), so each question's
  proof type follows its census origin, including the per-election CSP
  origins (vocdoni/saas-backend#769).
- The sign call now declares `proofTypes: CSP_PROOF_TYPES` so saas-backend
  accepts V3 sign requests (vocdoni/saas-backend#769).
- **Security tab redesigned to the Decidim 2026 design** (Decidim Design
  System): one card with a collapsible "How do you want to run this vote?"
  header, two option cards with plain bullet points and a "Best for" footer
  band, the "Recommended for binding decisions" pill, an inline "Good to know"
  row, and the one-time-code block inside the same card, shown only while the
  secret vote is selected. The page title is now "Edit election", as on the
  other election tabs. The "Why it matters" section, the comparison table and
  the configuration summary line are gone from the tab; the summary moves to
  the Dashboard card. Colours and type sizes are Design System tokens
  (`--color-color-*` and `--measure-*` custom properties from
  decidim/decidim#17722) with the Figma values as fallbacks, so the tab looks
  the same before and after that pull request reaches Decidim.
- **Booth one-time-code step uses Decidim's census-check markup**: centred
  `title-decorator` heading, `form__wrapper` field with help text and a
  `form-error` that only shows on error, and the `form__wrapper-block` button
  row. Progress messages go to the booth status line instead of the error slot.
- **Booth receipt note** is one centred paragraph in the place of the stock
  receipt description.

### Security

- The integrator API key is server-side only and is never sent to the browser;
  the voter path uses only public and CSP-token routes.
- `Decidim::Elections::Vocdoni.validate_configuration!` raises on an incomplete
  configuration instead of falling back to a default (test) chain.
- The voting page talks only to an API on an allowed origin (the Vocdoni SaaS
  bases it ships with, its own origin, or loopback), so a hand-crafted link on
  the installation's own domain cannot turn the census form into a credential
  collector.
- Nothing from a voting session is written to storage, a cookie, the URL or a
  session — no auth token, no one-time code, no ballot.
- Closing a question of a `per_question` election fails closed:
  `UpdateQuestionOnChainJob` retries `publish_results` (the move to `ENDED`) on
  any SaaS error for about an hour, and the admin Dashboard shows an alert for
  each question whose chain status change failed until it succeeds. The job
  drops an action the question's Decidim state has moved past and reads the
  live chain status before skipping a move. The booth does not cast a question
  Decidim closed after the ballot was opened.
