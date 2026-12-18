# Gujarat Steel Tender Radar

A private opportunity register for Aarti Enterprise. The Next.js web process and a separate Node worker share PostgreSQL. Both use Asia/Kolkata for business dates. Source text is handled as untrusted data. The system has no buyer messaging, checkout, credit purchase, contact unlocking, quote submission or bid submission operation.

## Start on your own host

Use a Linux server with Docker Compose v2, OpenSSL, a domain and an HTTPS reverse proxy. The web service listens on the host's loopback interface. PostgreSQL data and encrypted snapshots live in separate persistent volumes. The repository contains code, tests and configuration templates. Every install starts with an empty business database.

```sh
git clone https://github.com/091ramboy-dev/gujarat-steel-tender-radar.git
cd gujarat-steel-tender-radar
bash scripts/configure-host.sh
docker compose config --quiet
docker compose build web
docker compose up -d --no-build
docker compose ps -a
curl --fail http://127.0.0.1:3000/api/health
```

The configuration script asks for your HTTPS origin and administrator email. It generates five independent random secrets in a new mode-600 `.env` file. Keep these keys in a secure backup. The script refuses to overwrite an installation. First startup may take a few minutes. Expect the setup job to exit with code 0 and the other four services to remain up. The health check will pass once the worker reports in.

Point your HTTPS reverse proxy to 127.0.0.1 on port 3000. For example, with Caddy on the host and DNS pointing to it, replace the example domain below. Keep webhooks behind the required signature checks. An additional identity proxy in front of the dashboard must allow supported providers to reach their webhook endpoints.

```caddyfile
radar.example.org {
    request_body {
        max_size 12MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

Open the HTTPS origin and sign in with the administrator address and ADMIN_PASSWORD from the server's private environment file. Change the password from your account menu. Add team members under Settings. Review Source Health before using the numbers. Use Private Leads → Import email to add a received Gmail or Justdial enquiry. Download the original message as an .eml file from Gmail first.

## Deployment and updates

For a pre-existing remote history, fetch first, inspect it and integrate on a feature branch. Never force-push over existing work. GitHub Pages cannot run this app. Use a Linux host with persistent storage, Docker Compose v2, a TLS reverse proxy and enough RAM for Chromium and OCR. A persistent managed PostgreSQL database and two long-running Node services also work. Keep the database private.

1. For manual configuration instead of running the setup script, copy `.env.example` to `.env`, restrict it with `chmod 600 .env`, and populate the required entries. Generate **separate** POSTGRES_PASSWORD, RADAR_DB_PASSWORD, RADAR_KEY and BACKUP_KEY values with `openssl rand -hex 32` for each. Set RADAR_ORIGIN to your HTTPS origin, ADMIN_EMAIL to the first administrator’s email and a random ADMIN_PASSWORD of at least 12 characters. Use a deployment secret manager. Never commit credentials.
2. Run `docker compose config --quiet`, then `docker compose build web` and `docker compose up -d --no-build`. The setup service initializes the schema and first administrator, then exits. The web, worker and backup services use the same image. Inspect `docker compose ps -a` and `docker compose logs --tail=60 setup worker backups`. Run one worker by default. Web binds to 127.0.0.1:3000 on the host.
3. Put HTTPS in front of that address. For example, configure your host Caddy site with `reverse_proxy 127.0.0.1:3000`. Restrict the dashboard to staff using a VPN or identity proxy when available. Pass webhook bodies without modification. Restrict request sizes to 12 MB and apply rate limits to login, upload, export and webhook paths. Keep Secure cookies enabled. Use an encrypted disk, current images, restricted database credentials, and a dedicated work mailbox. Restrict container egress to the enabled providers, your mail server and internal infrastructure.
4. Visit `/api/health`. Expect 200 after the worker starts. It returns 503 for a missing or over-four-minute-old heartbeat. Monitor that endpoint, worker logs, snapshot age, mail failures and Source Health. Configure external uptime alerts with your own monitoring service. Committed changes trigger dashboard refreshes while the live stream is connected. A two-minute refresh also reconciles open dashboards. In a real deployment, review provider terms and intervals before enabling any account connections.
5. Sign in, create staff accounts under Settings, verify the district and grade rules, then test a permitted import. Confirm delivery sites and any OCR conflicts manually. In Reports, queue a test email only after configuring the internal recipient. Verify receipt independently. A sent log means the provider accepted the request. Verify delivery in the destination inbox.
6. To upgrade, back up first. When upgrading from the original release, add a fresh `RADAR_DB_PASSWORD` with `openssl rand -hex 32` to your private environment file. Preserve POSTGRES_PASSWORD, RADAR_KEY and BACKUP_KEY. Ensure RADAR_ORIGIN matches the browser's HTTPS origin. Users sign in again after the cookie upgrade. Pull the reviewed revision, rebuild the shared image and run Compose again. Rerun `docker compose run --rm setup` when replacing encrypted integration configuration. Setup leaves an existing admin password unchanged. Never erase persistent volumes to apply an update.

### Sign-in and account security

- Open your name at the bottom of the sidebar. Use **Set up authenticator**, confirm the current password and scan the QR code with a time-based authenticator. Enter a new six-digit code within ten minutes. The QR is generated locally. Save the ten recovery codes in a private password manager. Each recovery code works once in place of the authenticator code and still requires a password. You can replace the codes from this same screen. Keep a second named administrator for business continuity.
- Authenticator enrollment is optional. Each user enrolls individually. Never send an authenticator key, code or password to another user or put one in an issue. There is no emailed account-reset link. Lost access without recovery codes needs a trusted operator to verify identity and arrange a replacement user account.
- The account panel lists up to ten sessions with approximate browser and platform names, start times and last activity. Revoke any other session or all other sessions. Changes to passwords or second-factor settings revoke all other sessions. Tokens expire at twelve hours or after one hour without activity. A dashboard update alone does not keep a login alive. A disconnected dashboard shows its last sync time, then clears the rendered workspace at the last server-confirmed session expiry. Background tabs can suspend timers, so lock the workstation when away. Account changes in another tab invalidate requests bound to the previous session, including edits and sign-out.
- Production uses Secure, HttpOnly, host-only cookies, strict same-site restrictions, origin checks, request budgets and a new script nonce on each HTML response. Do not cache HTML, API responses or event streams at a CDN. Keep edge rate limits. The application limits sign-in attempts to eight per email per 15 minutes and 120 total per minute. HTTPS clients must send the configured origin. Use a consistent server clock for time-based codes.
- Compose and the single-machine launcher give the app and worker a restricted PostgreSQL login. The schema owner provisions the database. The runtime role cannot create tables in the default PostgreSQL 17 installation, grant privileges or delete leads, audit entries or evidence. This separation is enforced at the database level. Use distinct system accounts or containers for stronger host isolation. The single-machine launcher stores keys on the same disk.
- Run Compose on a dedicated PostgreSQL instance. Setup requires role provisioning rights and refuses to repurpose another installation's `radar_runtime` role. For a managed database, have the operator provision equivalent grants from `scripts/runtime-role.mjs` and supply a restricted DATABASE_URL to web and worker after migrations. Run `npm run setup` as the schema owner. Preserve a separate credential for backups.
- Source history, notes and reports remain internal. Dashboard syncs omit raw email bodies, attached pages and structured contact fields. Authorized searches run in PostgreSQL and return matching record IDs. Opening a private record is audited. Public-only viewers cannot access private records or internal notes. Business fields still require encrypted storage and proper user access.

### Live updates, alerts and daily work

- The header indicator refers to the dashboard connection. An authenticated server-sent event stream at `/api/live` forwards change signals after committed PostgreSQL transactions. The browser reloads permitted data and reconciles on reconnect. No source bodies or contact details are sent in the event stream. Reverse proxies must support streaming without buffering and keep connections open between 20-second heartbeats. Use a direct database connection or session pooling for the LISTEN client. Transaction-only pooling cannot preserve a LISTEN subscription.
- If streaming is interrupted, the client falls back to a 15-second refresh while connected. A closed stream or 45 seconds without a heartbeat triggers reconnection with backoff. A dashboard read times out after 15 seconds. The app never queues failed edits for blind replay. Normal polling intervals, provider delays and permissions still govern source freshness. The worker can check two different hosts concurrently. The scheduler runs independently of slow checks. Source Health keeps up to 30 days of actual observations and shows the last 60 plus a rolling 24-hour success count. Upgrade imports only the last recorded check per source. Missing intervals remain unknown.
- Use **Action queue** to claim unassigned work and see due reminders and urgent deadlines. You can set a one-hour follow-up or snooze an overdue reminder. A concurrent edit will ask you to reopen the latest record before saving. Notifications support account-specific read status across devices. Optional desktop alerts run only while the tab remains open with permission. They omit buyer details. No third-party push provider is connected.
- Under **Filters**, name a view to save the current tab, search, filters, scope, layout and sort. Up to 20 views per account are encrypted in PostgreSQL. Reopen or remove one in Filters. Use the calendar export to download an iCalendar snapshot of upcoming deadlines and reminders under the current filters. Entries use UTC instants or all-day dates where no time was given. Tentative events need verification. The file omits buyer names, contact details, addresses and messages. Re-export after changes.
- Uploaded workbooks are parsed in a separate process with a time limit, a bounded JavaScript heap, restricted filesystem access and no application credentials. Install util-linux for prlimit, which applies resource limits to Poppler and Tesseract. Split workbooks above 40 sheets, 256 columns, 1,001 rows including header, 80,000 characters per sheet or one million total characters. Never enable macros in downloaded evidence. Treat all original documents as untrusted.

### Private single-machine service

With Node 24, npm, Chromium, Poppler, Tesseract, PostgreSQL 17 client utilities and an HTTPS reverse proxy on an isolated Linux host, run `npm ci`, `npm run build` and `npm run live` as a non-root user. Restrict port 3000 to the proxy. This launch mode starts a separate persistent PostgreSQL cluster on loopback port 55445, a production Next.js server, the worker and encrypted backups. It requires development dependencies for embedded PostgreSQL. Use the Compose instructions above for a dedicated host.

On first launch, the owner retrieves the single-use setup code from `.runtime/live/activation.txt` locally. Sign up via HTTPS using the code, name, work email and a password of at least 12 characters. Only a digest is retained in the database until activation. The code expires after seven days. Restart the launcher to replace an expired unused code. Never expose that directory to the web or commit it. The cluster password, runtime password, document key and backup key are stored separately in `.runtime/live/key`, `runtime`, `vault` and `backup`. Keep encrypted off-host backups and protect recovery keys separately. A sleeping machine suspends checks and delivery. A checkout alone does not carry over accounts, data, or integrations.

### Local live-mode development

Use PostgreSQL 17 and create an empty database owned by the app role. Install the Linux packages listed in the Dockerfile including the Gujarati and Hindi language packs. Set DATABASE_URL, RADAR_KEY, ADMIN_EMAIL, ADMIN_PASSWORD, BACKUP_KEY and OCR_LANGS=eng+guj+hin. Set CHROMIUM_PATH if your Chromium binary is elsewhere. COOKIE_INSECURE=1 is only for local HTTP development on a trusted machine. Use a single .env in the project root. Do not put server secrets in NEXT_PUBLIC variables.

```sh
npm ci
npm run setup
npm run dev
# Separate terminal
npm run worker
```

For production use `npm run build` and `npm start`. Use `node scripts/worker.mjs --once` for one iteration. Workers and web servers must share the same database and key. A deployment that only runs Next.js will miss automated checks and email.

## Boundaries and onboarding

**Coverage is partial.** Counters describe records in this database. A source with no successful check has unknown demand. The two IITGN first-page indexes, GSFC and GACL are enabled on initial setup. Select any checked index in Overview or Source Health to inspect the underlying entries, including entries without a steel match. No third-party seller account is configured in the repository. No other polling starts by default. Public checks use robots rules, HTTPS, no redirect following, conditional requests where supported, record fingerprints, a 30-minute default, backoff and Retry-After. Manual refresh queues eligible checks, respects retry holds and spaces index checks at least five minutes apart. Never lower intervals below published limits. If an operator changes access rules, disable that source. Missing rows never imply cancellation. The system cannot establish full market coverage.

| Source | What is accessible and how to onboard |
| --- | --- |
| [IIT Gandhinagar online](https://iitgn.ac.in/tender/mmonline/1) and [offline](https://iitgn.ac.in/tender/mm/1) | Public first-page index text, reference, dates and document links. Google Drive and portal documents are not automatically fetched. Import a permitted copy and record delivery from the notice. Date-only cutoffs require time verification. |
| [GSFC](https://www.gsfclimited.com/tendering) and [GACL](https://gacl.com/tenders/) | Public tender titles, published dates and links. Review the linked evidence and import the applicable BOQ. An issuer based in Vadodara does not establish a delivery location. |
| [Vadodara Municipal Corporation](https://vmc.gov.in/tenders.aspx) | Disabled by default. Use manual notice imports where HTTP access is denied. Verify access permission and local network policy before enabling the advertisement index. HTTP 401, 403 or 451 and explicit robots denials stop automatic public checks until an administrator re-enables them. |
| [Dudhsagar Dairy](https://dudhsagardairy.coop/tenders/) | Enable the wider Gujarat watchlist and then this source. The public tender table excludes the separate vendor portal. Optionally enable PUBLIC_DAIRY_PDFS=1 on the worker after verifying rights. One new or expired same-origin uploads PDF per check, cached for one day, maximum 6 MB. Other linked files require manual import. |
| [Gujarat nProcure](https://tender.nprocure.com/), [GeM](https://gem.gov.in/), [CPPP](https://eprocure.gov.in/cppp/) | Manual official notice, BOQ, CSV and amendment import. Use the matching source and stable bid reference, add the direct URL and verified status. No authenticated browser automation. For automation obtain a documented permitted feed and verify access, pagination and rate limits first. |
| [GSECL](https://www.gsecl.in/tenders), government bodies, dairies, PSUs and manufacturers | Use GSECL for GUVNL notices and Official RFQ for other official pages. Supply the official record URL and buyer. Check eligibility, delivery and amendments at the issuer. These are manual paths. |
| [IndiaMART Lead Manager](https://help.indiamart.com/knowledge-base/im-lms-leads-api/) | **Confirmed seller account lead types in this checkout: none verified.** Use a seller-authorized export or log the received request. Aarti must verify API entitlement, field names, the enabled QUERY_TYPE codes and locked status using its own contract and test payloads. Only the mapped types are accepted. Never infer access to marketplace BuyLeads. |
| Justdial | Select Justdial for an authorized business export, .eml or manually received enquiry. Classify a directory entry as Listing. It becomes an unverified prospect. No listing harvest or unauthenticated enquiry API. |
| Business inbox and website | Import authorized .eml records with text or HTML bodies, use the CSV template, or send the signed event below from an authorized server-side form or a business-leads-only mailbox rule. For Gmail OAuth, see the label restrictions below. |
| WhatsApp Business | Manual authorized export or a dedicated leads-only Cloud API number and signed Meta webhook. Only text on the configured number is processed. Inbound texts start as prospects until a staff member verifies a request. No personal chat access, media retrieval or outbound messages. |
| CRM and calls | Use Add lead for one record or CSV import. Assign stable request IDs for repeated exports. Keep separate requests from the same buyer distinct. |

### Connect Gmail or Google Workspace

1. Create a dedicated business mailbox or use Aarti's authorized business account. Create a **custom label** such as `Aarti Leads`. Manually apply it to received enquiries or create a narrowly scoped Gmail filter. Avoid labels covering unrelated personal mail. Google grants mailbox-level read access. Radar limits message requests to the custom label, skips sent mail, drafts, spam and trash, and never changes messages.
2. Enable the Gmail API in your Google Cloud project. Set up the consent screen, restrict access to approved Workspace users where possible, and create an OAuth web application client. Add the exact redirect URI displayed in **Source Health → Gmail** including its trailing slash. Google may require a verified domain, administrator approval, API verification or a test-user entry. External test-mode grants can expire after seven days. When a temporary host cannot be registered, use exported messages until you have a domain you control.
3. Enter the client ID and secret in that private admin form, set the label exactly, and authorize the business account. The default scope is `gmail.readonly`. Optional internal email adds `gmail.send`. The callback uses the same signed-in session, state, PKCE and a ten-minute expiry. Tokens and client credentials are encrypted. A connection is usable only after label verification. Disconnect in Source Health and revoke Google permissions in your Google account to remove access.
4. The worker scans one label page per scheduled check, up to 25 messages per page. It continues through pages and restarts at the newest page on completion to detect older mail newly tagged. Gmail IDs prevent repeat downloads. Message-ID deduplicates Gmail and .eml imports. Justdial senders use the Justdial source. Listings and uncertain messages stay prospects. Enquiries start with unverified availability. Review the buyer, delivery site, size and quantity against the stored original. The app treats HTML as text. Import authorized attachments separately. Use manual import for unsupported or oversized mail. Gmail setup does not enable IndiaMART or bypass any seller controls.
5. In Reports, explicitly queue a test email and verify the destination. Gmail-only sending is restricted to the connected internal address. To opt into scheduled delivery, add that address in Settings. If SMTP is configured, its allowlist and test recipient take precedence. Never enable a buyer address for internal delivery.

The manual path accepts up to 50 .eml messages per batch at 8 MB each. In Gmail, open an enquiry and choose More → Download message. In Private Leads select Import email and choose the source. Review each result before using it. This path needs no Gmail OAuth client.

### Source evidence and imports

Use the CSV template under Add lead or [download the header](public/import-template.csv). Use the IDs in `lib/core.mjs` as source and type codes. Import source IDs are iit, iitoff, gacl, gsfc, vmc, dairy, nprocure, gem, cppp, gsecl, official, indiamart, justdial, inbox, website, whatsapp, crm and call. Types are tender, enquiry, order, indirect, award and prospect. Send one record per row with title, buyer and source. A private request needs original text and Direct or BuyLead evidence. Use Listing or Unknown when appropriate. A confirmed order requires reference, proof (PO or acceptance URL or record locator) and confirmed date. Mark the linked enquiry Won separately. A workflow stage alone cannot confirm an order.

Use ISO dates and times, e.g. `2026-08-17T15:30` in IST or a timestamp with an explicit offset. Never invent a time for a date-only cutoff. Use state Open, Closed, Cancelled or Unverified. Use separate request IDs per order and reference. To ingest an amendment, repeat the source ID or public buyer and reference, provide the full applicable record, set revision to Corrigendum, Extension, Cancellation, Award or Correction and check verification after comparing the evidence. Use a new source ID and reference for Retender and include the previous reference in terms.retender. All revisions stay in history. Conflicting sources stay flagged until verified. OCR and grade conflicts remain flagged while the contradictory evidence is present.

The optional CSV items, links, evidence and terms columns take JSON values with normal CSV quoting. Use item fields from `lib/core.mjs`, for example `[{"description":"SS 304 sheet","quantity":"1","unit":"sheet","evidence":"BOQ row 7"}]`. Missing fields can stay blank. Paste original text verbatim. Record separate buyer and delivery addresses, PIN, contacts, submission evidence and next action. File import accepts restricted-size PDF, XLS/XLSX, BOQ CSV, and TXT. Use the separate Import email dialog for EML. File limits are 8 MB, 40 PDF pages, up to 1,000 spreadsheet rows per sheet and 500 matching lines per record. Split larger inputs before import. Extract and upload authorized email attachments separately. Do not upload masked or locked data.

Matching uses English, Gujarati and Hindi aliases, delivery-site gazetteer rules, grade token boundaries and explicit units. It is deterministic and can miss unconventional wording, mixed scans with text layers or complex BOQ layouts. Only pages with fewer than 40 extracted characters use OCR. Search includes extracted page text. Verify all flagged values against the displayed source page or row. No minimum quantity or value applies. Nonlocal records remain in their category views. Wider Gujarat matches are separated from local demand. Ambiguous delivery, conflicting facts, stale sources and unverified statuses stay outside verified open counts. Priority sorting uses fit, age, location and deadline. Follow-ups and alerts are in-app.

## Connection secrets

Provide a single-line JSON object in INTEGRATION_SECRETS to setup, then remove the plaintext bootstrap value from the runtime environment. Rerunning setup with a JSON object replaces the non-Google connection settings and preserves the Gmail grant. An empty environment variable leaves it unchanged. An explicit `{}` clears the non-Google settings. The example only describes the shape. Omit unconfigured keys. Use secrets of at least 32 random bytes for relay HMACs. Never put them into client JavaScript.

```json
{
  "smtp": {"host":"smtp.example.invalid","port":587,"user":"sender","pass":"REPLACE","from":"reports@example.invalid"},
  "allowedRecipients":"team@example.invalid,internal-test@example.invalid",
  "testTo":"internal-test@example.invalid",
  "hooks":{"website":"REPLACE","inbox":"REPLACE","indiamart":"REPLACE"},
  "indiaPush":true,
  "indiaScope":{},
  "metaSecret":"REPLACE",
  "metaVerify":"REPLACE",
  "phoneId":"REPLACE"
}
```

Set the internal allowlist in lowercase. SMTP uses TLS on 465 and STARTTLS elsewhere except loopback tests. After setup, an administrator can configure a subset of allowed recipients under Settings. The test button queues only testTo, which also needs to be allowlisted. No paid providers are provisioned.

**Signed relays.** POST JSON to `/api/hooks/website`, `/api/hooks/inbox` or `/api/hooks/indiamart` after enabling the integration in Source Health. Set X-Radar-Timestamp to Unix seconds and X-Radar-Signature to `sha256=` followed by lowercase hex HMAC-SHA256 of the timestamp, a literal dot and the exact raw request body. The key is hooks[source]. The app accepts five minutes of skew and deduplicates by source ID. Website and inbox payloads carry sourceId, title, buyer, original, delivery, contact, received and request. Only set request=true after verifying explicit material demand. A relay must authenticate its upstream and filter for business leads.

**IndiaMART.** Prefer a supported seller push to an authorized relay. The relay verifies the provider's contract, then signs the provider record using the convention above. Map only verified QUERY_TYPE codes in indiaScope to Direct or BuyLead. The adapter expects UNIQUE_QUERY_ID, QUERY_TYPE, SUBJECT or QUERY_PRODUCT_NAME, QUERY_MESSAGE, QUERY_TIME, SENDER_COMPANY or SENDER_NAME, SENDER_ADDRESS, SENDER_MOBILE, SENDER_EMAIL and IS_LOCKED. Unknown types are skipped. A BuyLead with no explicit unlocked indication is locked. Locked records retain only safe ID and classification metadata. The API never unlocks contacts. For seller-approved polling only, set indiaPush=false, supply indiaKey and configure the interval at or above the account minimum. Confirm the read-only crmListing/v2 endpoint, time format, record limit and response schema with IndiaMART before enabling. Initial lookback is 24 hours, with a one-minute overlap thereafter. Backfill a long outage by seller export, verify the cursor, then have the database operator reset last_ok to NULL for that source. This adapter is unverified against Aarti's account. If a contract differs, leave polling off and use authorized imports.

**WhatsApp.** Configure the app secret, verification token and dedicated phone number ID. Enable the source and subscribe the business account messages callback to `/api/hooks/whatsapp`. The service handles GET verification and validates X-Hub-Signature-256 against the raw POST. Verify in Meta's test environment first. For a push source, delayed means no signed event within twice the configured interval plus two minutes. A quiet account may simply have no activity.

## Reports, monitoring and recovery

The worker checks every 30 seconds. Defaults are 08:00 for the preceding day, Monday 08:30 for the preceding Monday–Sunday and the first at 09:00 for the preceding month. Edit times under Settings. Period activity uses first recorded time, explicit confirmation time or revision time. Open demand is evaluated at generation. On a scheduled day a late worker catches up after the scheduled time. For longer gaps, reconcile the missing period before relying on the archive. Manual PDFs never queue delivery. Files are searchable and carry period, generation time, links, page numbers and source gaps. Private phone and email are masked in reports. Use the authenticated dashboard for available contacts.

Scheduled report keys and recipient rows are unique. A worker atomically claims the row before SMTP. Explicit pre-delivery failures retry with backoff. Uncertain SMTP results are held for manual reconciliation, including a process failure mid-send. Inspect Reports and reconcile the stable Message-ID with the provider before any manual resend. No automatic buyer contact occurs.

The database stores scrypt password hashes, expiring hashed session tokens, AES-256-GCM encrypted integration secrets, uploaded evidence and PDF archives. Structured business records and extracted text require protected storage and a trusted database operator. Admins manage matching, sources, accounts and schedules. Staff can read and update business records and generate reports. Viewers have read-only public data access. Inspect recent audit events under Settings. Protect logs and rotate credentials if exposed. Keep RADAR_KEY available for restores. Changing it without re-encrypting data makes stored documents and integration secrets unreadable.

`npm run backup` writes an encrypted custom pg_dump once per IST date. The Compose backup service checks hourly and stores snapshots in /backups. Copy encrypted snapshots off-host, enforce your retention policy, monitor free space and test restores. To recover on an isolated host with the correct BACKUP_KEY and RADAR_KEY, run the following with workers and delivery disabled and a new empty database. Protect and remove decrypted staging files after verification.

```sh
node scripts/backup.mjs --decrypt /secure/radar-YYYY-MM-DD.dump.enc /secure/recovery.dump
pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" /secure/recovery.dump
```

Verify the restored accounts, attachments, source state, report archive and outgoing queue. Reconcile unsent mail before enabling the worker.

## Verification

- `npm test` runs the eight requested scenarios and additional authorization, timing and order checks using real PostgreSQL, a raster-only PDF, Tesseract and a loopback-only SMTP receiver. Security tests cover origin restrictions, time-based codes, recovery, database grants, duplicate webhook deliveries, read receipts, simultaneous writes, privacy, event streams and file limits. Run as a non-root user.
- `npm run build` checks the production Next.js build. Run `npm run test:browser` after building. The test launches an isolated database and web server on port 3111, verifies activation and rejected code replay, mail imports, updates, exports and responsive layouts. Two independent browser contexts verify live arrival, recovery after a closed stream, conflict warnings, saved views, calendar privacy, alert state, session revocation and expiry while offline. The test also enrolls an authenticator and signs in with a recovery code. All synthetic buyer records stay in isolated, randomly named test databases. Test teardown removes each disposable cluster after PostgreSQL stops. Google API responses in automated tests are simulated. A real account and external email must be verified separately.
- `npm run test:official` is an opt-in read-only network test of the IITGN offline first page, an isolated private import and local email delivery. Use PUBLIC_DAIRY_PDFS=1 only where permitted to include the dairy table and a same-origin PDF. Do not repeatedly poll upstream sites.
- `npm audit --omit=dev` checks installed production dependencies. Run the deployment checks on the actual host, including source rights, SMTP, backup restore, access controls, proxy and TLS.

- Run `node tests/recovery.mjs` with PostgreSQL 17 pg_dump and pg_restore on PATH to check encryption and restoration into a second disposable database.
