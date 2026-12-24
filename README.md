# One Good Line

Read one good essay a day and keep a line from it. You say how long you have, get an essay that fits, and tap the sentence worth keeping. Each essay has its own cover, drawn as a page of ruled lines with one that stands out. The days you read join up, and the sentences come back later to see if you still have them.

Visitors can read an eligible essay, keep their first line without an account and make an image to share. Signing up saves that line and starts their reading history. The library learns from what they finish and what they drop.

![Today: one essay as a book cover, with its opening lines](docs/screenshots/today.png)

![A month of reading: each day is a strip of that day's cover, joined into one line](docs/screenshots/your-line.png)

![The library as a shelf of covers](docs/screenshots/library.png)

<table><tr><td width="38%"><img src="docs/screenshots/preview.png" alt="An essay preview with a button to open the original" width="260"></td><td><img src="docs/screenshots/shared-line.png" alt="A kept line drawn on its essay's cover" width="340"></td></tr></table>

The app is implemented and tested locally. There is no live demo linked yet. The free hosting setup below is prepared for Render and Supabase.

## Run it on your computer

Needs Node 22 or newer. Local reading uses embedded Postgres and local embeddings. No API key or Docker is required.

```bash
npm ci && npm run setup
npm start
```

`setup` creates the library and fills it, which takes about ten minutes. Everything is kept in `data/pg`, an embedded Postgres. Only one program can use that folder at a time, so stop the server before running a script.

Copy `.env.example` to `.env` to turn on optional features. Forgotten your password with no email set up? `npm run reset-link -- you@example.com` prints a link.

## How it works

**Ingestion** (`src/lib/ingest/`). Each source is an RSS/Atom feed or a sitemap (Gwern and Ribbonfarm have no usable feed). For every entry One Good Line uses the feed's full text when it is complete, otherwise fetches the page and extracts the article with Mozilla Readability on linkedom. The HTML is then cleaned: subscribe boxes, share bars, tracking pixels and inline SVGs are removed, relative URLs resolved, lazy images fixed, footnote anchors namespaced, and the result passed through a strict `sanitize-html` allowlist twice. A quality gate rejects anything under 350 words (higher for news-heavy sources), link roundups, audio-only posts and paywall stubs. Rejections are remembered so syncs don't refetch them.

**Embeddings** (`src/lib/embeddings`, `ingest/embed-essay.ts`). `Xenova/all-MiniLM-L6-v2` (q8) via `@huggingface/transformers`. An essay's vector is `normalize(0.35 · title+excerpt + 0.65 · mean(passages))`, with up to 24 ~170-word passages sampled across the whole essay, so long pieces aren't judged by their intro. Passage vectors are stored too and power the "where this lands" links in Collisions. Set `EMBEDDINGS_PROVIDER=openai` to use any OpenAI-compatible endpoint (it requests 384 dimensions, so the schema doesn't change), then run `npm run reembed`.

**Recommendations** (`src/lib/recommender.ts`, pure functions; `src/lib/taste.ts`, per-user data).

- Signals: Sparked +2.5, Worth reading +1, finished (≥70% continuous scroll) +0.6, calibration pick +0.75, saved +0.3, Forgettable −0.5, bailed −1. Each decays with a 45-day half-life.
- Positive centroid = decayed weighted mean of liked essays; negative centroid = the same over bailed and forgettable ones.
- Exploit score: `cos(e, pos) − 0.65 · cos(e, neg) + source bonus` (boost +0.08, plus a learned ±0.06 from how you've treated that source).
- Explore slots follow an exact 30% schedule (slots 4, 7 and 10 of a 10-item slate; the hero is always exploit). They take high-substance essays from domains outside your last five reads whose similarity to your taste sits in the 0.10–0.40 "productive novelty" zone, widening only if that zone is empty.
- Every slot is picked by MMR (λ = 0.7) against the slate so far, with hard rules against the same author or a near-duplicate topic back to back.
- Each pick carries one honest line about why, naming the essay it is closest to and what you did with that essay.
- With no history you get a balanced slate: the most representative essay of each domain.

**Connections** (`src/lib/collisions.ts`). Your highlights and notes are embedded. While you read, each past thought from a *different* essay is compared to the current essay and each of its passages; anything at cosine ≥ 0.42 shows up in the Connections drawer, with a jump to the passage it lands on. Notes are checked live as you type them.

**Guests get the real engine.** A visitor starts with the five-minute choices and can keep one line before making an account. Licensed essays are readable here. Other essays open on the author's site, and a paste box lets the visitor keep a short line after reading. Visitors can pick another time window and rate essays (Sparked, Worth reading, Forgettable) or swap it out. Those signals stay in their browser's localStorage and ride along with each `POST /api/recommendations`, so the slate re-ranks live from the same centroids a signed-in reader gets, and nothing is stored on the server. After the first reaction a quiet banner offers an account; on sign-up the history is merged into the new profile, and anyone with no taste signal yet gets an optional 20-second calibration.

**Discovery dial** (Taste page). Focused 85/15, Balanced 70/30 or Wildcard 50/50. Each is an exact slot schedule (Balanced: slots 4, 7, 10; Wildcard: every other slot; Focused: 5, 12, 19), so even Focused puts one wildcard in the visible queue and the hero is always a close match.

**Standalone notes** (Notes page). A thought of your own, not tied to an essay. It's embedded on save and compared with your past highlights and notes and with every essay in the library; the closest essays (cosine ≥ 0.30) and earlier thoughts come back right away.

**Accounts and sharing.** Email and password via better-auth, with an optional `INVITE_CODE` to keep sign-up to friends. The corpus is shared; interactions (including bookmarks, the `saved` flag), highlights, notes, settings and source preferences are scoped to each user, and every write checks ownership (401 for guests, 403 for someone else's data). Shelves are off by default. Turn yours on under Account (you can preview it first) and `/u/<handle>` shows your name, bio, top domains and only the Sparked essays and notes you marked public. Copy Link gives `/essays/<id>`, or `/essays/<id>?note=<id>` when the note is public; those links unfurl in iMessage, Slack and Discord with a generated card (title, author, read time and the quoted note). A private note id on a share link shows nothing.

**Security.** Stored HTML is sanitized at ingest and served under a content security policy. Every outbound fetch goes through an SSRF guard that blocks non-HTTP(S) schemes and loopback, private, link-local, CGNAT, ULA and metadata addresses (including encodings like `http://2130706433/`), re-checks each redirect hop, and checks the address actually connected to, so DNS rebinding doesn't get through. Pages and reader-added feeds are cut off at 5 MB. Sign-in and sign-up are rate-limited per IP; adding URLs, syncing and source changes are rate-limited per account.

**Model warm-up.** The embedding pipeline is a single instance on `globalThis` (shared across hot reloads and concurrent requests) and is loaded when the server boots, so the first note doesn't wait for it. `/api/health` reports whether it's ready.

**Today and the library.** Today has one pick and four others, and it can be finished: keep one line and the day is done. The endless version is in Library, where each scroll asks `/api/recommendations` for the next dozen, excluding everything already shown.

**Covers** (`src/lib/cover.ts`). Every cover is drawn from its essay's own embedding: a page of fine ruled lines on its field's colour, one of them bright, bent along the library's main axes of variation. Similar essays bend alike and longer ones are ruled more closely. Every line enters and leaves level, so a week of covers reads as one page, and a missed day is plain ruled paper.

**Your line** (`src/lib/day.ts`, `src/lib/streak.ts`). The first highlight of the day, or the first note written on an essay, closes it. Days end at 3 in the morning on the reader's own clock. Seven kept days earn a rest day, two can be held, and a missed day spends one without breaking the run. Runs are worked out from the list of kept days each time, so there is no counter to drift. Closing a day also shows the older line that today's runs into.

**History** (`/history`). Every essay you opened, by day, with how it ended. Guests see the same page from their own browser's log.

**Recall** (`src/lib/lookback.ts`, `src/lib/cloze.ts`). A kept line comes back a day later with its key words missing, then after 3, 7, 21, 60 and 180 days for as long as you still have it. Lose it and it starts again tomorrow. You can also stop a line coming back; it stays in Notes.

**Nudges** (`src/lib/nudges.ts`). Web push, two a day at most: today's essay in the morning, and in the evening one of your older lines, sent only while the day is open. On Sunday the morning one looks back at the week. After three are ignored they drop to one a week until you open the app again. Times and switches are under You. Subscriptions are only accepted for Apple's, Google's, Mozilla's and Microsoft's push services, so the server can't be pointed at anything else.

**Book briefs** (`src/lib/briefs.ts`, off by default). With `ANTHROPIC_API_KEY` set, readers can turn them on under Account. They pick a real book (looked up in Open Library), say what they want from it, and Claude writes a brief: the argument, the ideas that matter for that goal, the critics, and whether to read the original. Briefs are always labelled as AI, show how well the model says it knows the book, and are capped per reader and per site each day. Only the book's details and the stated goal are sent.

## Put it online for free

Render runs the site, Supabase holds the library and your notes, and GitHub fetches new essays once a day. You get an address like `https://onegoodline.onrender.com`, with no domain to buy. Your computer can be off.

Do the steps in this order. Step 1 works on your own computer's library, so it has to be finished before the live database address goes into `.env`. From that moment every command you run uses the live database.

**1. Set up on your computer.** Follow [Run it on your computer](#run-it-on-your-computer), open http://localhost:3000 and make your account. This is the account you will sign in with online. Then stop the app and run:

```bash
npm run classics
npm run owner-id -- your-handle
```

The first adds any of the classic essays that are missing. The second prints a line starting `OWNER_USER_ID=`. Keep the value after the `=` for step 4. Your own account sees every essay in full on the live site.

**2. Database.** Make a free project at supabase.com in East US (Ohio), to match `region` in `render.yaml`, and save its database password. Open **Connect**, choose **Session pooler** and copy the address. Put it in `.env` (copy `.env.example` if you have none), with your password in place of the placeholder:

```
DATABASE_URL=postgresql://postgres.xxxx:YOUR-PASSWORD@aws-0-us-east-2.pooler.supabase.com:5432/postgres
```

Use the address Supabase shows you, since the host differs between projects. If the password has symbols in it, either write them percent-encoded (`@` is `%40`, `#` is `%23`) or reset it in Supabase to one with only letters and numbers.

Then copy your library, account and notes there:

```bash
npm run db:push-local
```

Browser sessions are not copied, so you will sign in again on the live site. Do this once. After the live library has grown, the command refuses to run again, because matching rows by number could attach your notes to the wrong essays.

**3. Code.** Push this project to a GitHub repository of your own. It can be public. Keep `.gitignore` in place so your database and `.env` stay out of Git. In the repository, open **Settings**, **Secrets and variables**, **Actions**, and add a secret named `DATABASE_URL` with the same address. Public repositories also get Actions minutes free under GitHub's current terms.

**4. Site.** Run `npm run push-keys` and keep the two values it prints. At render.com sign in with GitHub, choose **New**, then **Blueprint**, and pick the repository. Render asks for four values: the database address, the two notification keys and `OWNER_USER_ID` from step 1. The first build takes a while. When it finishes, open the address Render gives you and sign in. Anyone can sign up unless you add an `INVITE_CODE` under the service's **Environment** tab.

**5. Daily job and wake-ups.** Back in GitHub, on the same page as the secret, open **Variables** and add `SITE_URL` with the address Render gave you. Then open **Actions**, choose **Daily** and press **Run workflow**. Both jobs should pass. By default GitHub emails you when a run fails.

**GitHub turns schedules off in a public repository after 60 days without activity.** New essays and notification wake-ups stop when that happens. To turn them back on, open the repository, then **Actions**, **Daily**, and press **Enable workflow**.

If you forget your password on the live site, add `SITE_URL=https://your-site.onrender.com` to `.env` and run `npm run reset-link -- you@example.com`. It prints a link that works for an hour.

### Sign in with Google and GitHub

Both are free and optional. Do this after step 4, because each one needs the site's address. Use your own address in place of `https://your-site.onrender.com`.

**Google.** Open https://console.cloud.google.com, make a project, and search for **Google Auth Platform**.

1. Fill in the app name and your email, and choose **External** as the audience.
2. Under **Branding**, add your site's address as the home page and `https://your-site.onrender.com/about` as the privacy policy. Skip the logo, since adding one starts a review.
3. Under **Clients**, create a client of type **Web application**. Add this as an authorized redirect URI: `https://your-site.onrender.com/api/auth/callback/google`
4. Under **Audience**, press **Publish app**. Until you do, only test users you list by hand can sign in.

**GitHub.** Open https://github.com/settings/developers and choose **New OAuth App**. The home page is your site's address, and the callback URL is `https://your-site.onrender.com/api/auth/callback/github`. Then press **Generate a new client secret**.

In Render, open the service's **Environment** tab and add the keys you made: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. The buttons show up when the site restarts.

If you already have an account with a password, sign in with it and press **Connect** on your account page. Using the Google button first won't open that account, because sign-up doesn't check that an email address belongs to the person typing it.

To try this on your own computer, add a second redirect URI in Google starting `http://localhost:3000`. GitHub allows one address per app, so make a second app there.

### What free costs you

- The site sleeps after 15 minutes without visitors and takes about a minute to wake.
- GitHub wakes it just after the default notification times, 8:10 am and 8:30 pm in New York. If you live elsewhere or change the times under You, change them in `.github/workflows/daily.yml`. GitHub can run late.
- Supabase allows 500 MB, and the library starts at about 200. The daily job keeps essays and passages under 350 MB. Past that it removes the oldest essays that are only previews on your public site and that nobody has opened, saved or kept a line from. Openly licensed essays are never removed.
- Supabase also allows 5 GB of downloads from the database a month. Each time the site wakes it downloads the library, about 9 MB, so hundreds of wake-ups fit. Its **Usage** page shows where you are.
- Supabase pauses a free project after a week with almost no use. The daily job counts as use, which is another reason to keep it switched on.
- There are no automatic backups on the free plan. See [Back up the live data](#back-up-the-live-data).

### Back up the live data

With the live address in `.env`, on your computer:

```bash
npm run backup
```

This copies the library, accounts, reading history and notes into `data/backup-<date>`, a folder Git ignores. It holds readers' notes and password hashes, so keep it private. Each backup downloads the whole database, about 300 MB of the month's 5 GB, so once a month is plenty. Browser sessions are not copied.

To restore, make a new Supabase project, put its address in `.env` and run:

```bash
npm run db:push-local -- --path data/backup-<date>
```

After that, change `DATABASE_URL` to the new address on GitHub and under the service's **Environment** tab on Render. Doing it in this order means nobody can sign up there before the copy is in.

## Put it online, always awake

You need a Supabase project (free tier works) and a Fly.io account (about $6 a month for one always-on 1 GB machine). Fly builds the app on its own servers.

Finish [Run it on your computer](#run-it-on-your-computer) first and make your account there, before the database address goes into `.env`.

**1. Database.** At supabase.com create a project and save its database password. Open **Connect**, choose **Session pooler**, and copy the URI. Put it in `.env` with your password filled in:

```
DATABASE_URL=postgresql://postgres.xxxx:YOUR-PASSWORD@aws-0-us-east-2.pooler.supabase.com:5432/postgres
```

Choose a region near your Fly region (`primary_region` in `fly.toml`, `iad` is Virginia).

**2. Move your library and account there.** Stop the local server first. Do this once: it refuses to run again after the live library has grown.

```bash
npm run db:push-local
```

**3. Deploy.** Choose any free app name.

```bash
brew install flyctl
fly auth login
fly launch --copy-config --no-deploy --ha=false --name your-app-name
fly secrets set BETTER_AUTH_SECRET="$(openssl rand -base64 32)" CRON_SECRET="$(openssl rand -hex 24)"
fly secrets set BETTER_AUTH_URL="https://your-app-name.fly.dev" DATABASE_URL="paste it here"
fly deploy --ha=false
```

**4. Your domain.** Buy it at any registrar, then:

```bash
fly certs add read.example.com
```

Add the DNS records Fly prints at your registrar, wait for `fly certs show read.example.com` to say it's issued, then point the app at it:

```bash
fly secrets set BETTER_AUTH_URL="https://read.example.com"
```

**5. Notifications.** Make a pair of keys, once, and set both. Changing them later turns notifications off on every phone.

```bash
npm run push-keys
fly secrets set VAPID_PUBLIC_KEY="..." VAPID_PRIVATE_KEY="..."
```

**6. Optional.** `ANTHROPIC_API_KEY` for book briefs, `RESEND_API_KEY` and `EMAIL_FROM` for password reset emails (Resend asks you to verify the domain), `INVITE_CODE` to keep sign-up to people you know. Set each with `fly secrets set`.

Keep one machine: feed syncing and rate limits run inside the server process. Every table has row level security on with no public policies, so Supabase's public API is denied access by default; the app connects as the owner. Supabase's free tier pauses projects after a week without traffic and has no automatic backups, so move to a paid plan, or export regularly, once the notes matter to you.

**Other people's writing.** Public pages send full text only for the explicit source rules in `src/lib/license.ts` and the bundled classic essays. Other essays show a short excerpt and a link to read on the author's site. The configured owner retains full-text access. Restricted text is omitted from the page data, JSON endpoint and collision passages before reaching the visitor. A reader can paste up to 600 characters from an external essay to keep privately.

Attribution and a license link appear below eligible essays. Page layout is changed for reading here. See [the source notes](content/README.md) for the editions and US public-domain scope. A site's general notice can have exceptions, particularly for images and quotations. Review individual works before redistribution, and remove material on a valid request. These checks are not legal advice.

## On your iPhone

No App Store and no developer account. One Good Line installs from Safari and gets its own icon, its own window, offline reading and notifications (iOS 16.4 or newer).

1. Open your site in Safari, tap Share, then Add to Home Screen.
2. Open One Good Line from the new icon and sign in.
3. Go to You, tap Turn on for this device, allow notifications, then send yourself one.

**The widget.** iPhones don't let web apps make widgets, so this one runs inside [Scriptable](https://apps.apple.com/app/scriptable/id1405459188), a free app. Go to You, make your script, copy it, and paste it into a new script in Scriptable. Then add a Scriptable widget to your Lock Screen or Home Screen and choose that script. iOS decides how often widgets refresh, usually a few times an hour. The script holds a key that can read your run and today's essay and nothing else; making a new script switches the old one off.

**Without hosting.** Notifications and installing both need an https address, and your phone has to reach the server. A free Tailscale account covers both while your computer is awake: install it on the computer and the phone, turn on HTTPS certificates in its admin page, then run `tailscale serve --bg 3000` and set `BETTER_AUTH_URL` to the address it prints.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Lint and build, then serve |
| `npm run seed` | Register the built-in sources and fetch essays (safe to repeat) |
| `npm run sync` | Import classics and fetch new essays from every source |
| `npm run classics` | Add the bundled classic essays, skipping existing ones |
| `npm run owner-id -- <handle>` | Print the account ID to use for public admin access |
| `npm run feeds:check` | Test every source through the real pipeline, writing nothing |
| `npm run verify:db`, `npm run audit:essays` | Check the library's data and every essay's HTML |
| `npm run prune` | List stored essays the current title rules reject; `-- --yes` removes them |
| `npm run db:push-local` | Copy `data/pg` to the database in `DATABASE_URL` |
| `npm run db:import-sqlite` | Import an old `data/spark.db` |
| `npm run backup` | Copy the database in `DATABASE_URL` into a folder in `data/` |
| `npm run reset-link -- <email>` | Print a password reset link |
| `npm run push-keys` | Print a pair of notification keys |
| `npm run covers` | Recompute the axes covers are drawn from |
| `npm test` | Unit and API tests |
| `npm run test:e2e` | Existing reader journeys at phone and desktop size |
| `npm run test:public` | Public previews, guest lines, signup, feedback and PNG downloads |
| `npm run bench` | Recommendation latency against a running server |
| `npm run reembed` | Recompute embeddings after switching provider |

With a server's address in `.env`, `bench`, `reembed`, `prune -- --yes` and copying into a library that already has essays refuse to run unless you add `--live`, as in `npm run prune -- --yes --live`.

## Checks and repository setup

The tests use a separate corpus-only fixture. For a fresh checkout, populate the local library first, stop the app, then run the following. Fixture generation copies sources and essays from `data/pg` and excludes accounts and private notes.

```bash
npm run test:fixture
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run test:public
npm audit
```

The existing browser journeys include one real essay fetch. They need network access. Public-site tests use the bundled classics and a throwaway database, with open sign-up and public reading restrictions forced on.

When creating the GitHub repository, use your GitHub no-reply address for commits if you want to keep your email private. Enable secret scanning, push protection, Dependabot alerts and private vulnerability reporting in repository settings where available. `.github/dependabot.yml` schedules dependency checks.

The source code has no license grant yet. Choose one before inviting reuse or contributions. The classic texts and third-party packages have their own terms.

The screenshots above use test data. Local checks cover server permissions, account isolation, reader journeys and the share-image download. Real iPhone share sheets, push delivery, Scriptable widgets, Render startup, Supabase connections and scheduled GitHub runs still need checks on those services.

## Keeping it fresh

Set `SYNC_INTERVAL_MIN` (180 in `fly.toml`) and the server checks every source on that schedule. On a host that sleeps when idle but has 1 GB of memory or more, set `CRON_SECRET` and have any scheduler call `POST /api/cron/sync` with `Authorization: Bearer $CRON_SECRET`. `GET /api/health` shows the last sync.

All settings are listed in `.env.example`.

## Layout

```
src/app/            pages and API routes
src/components/     screens
src/lib/ingest/     feeds, fetching, cleaning, quality rules
src/lib/            recommender, taste, days and runs, recall, nudges, widget, history, briefs, shelf, export, auth
src/db/             schema and connection (migrations in drizzle/)
content/            classic essays and edition credits
scripts/            commands above
tests/ e2e/         Vitest and Playwright
```
