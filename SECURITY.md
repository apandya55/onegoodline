# Security

Please report suspected vulnerabilities privately through GitHub's **Report a vulnerability** button when the repository owner has enabled it. Avoid public issues containing database addresses, session cookies, account information or steps that expose another reader's notes.

For your own deployment, update dependencies, keep database and notification keys in the host's secret settings, and serve over HTTPS. Rate limiting is held in memory and assumes one application instance. A restart clears those limits. Hosted sign-up is open unless `INVITE_CODE` is set.

## Admin access

On a public site, only the account matching `OWNER_USER_ID` can add library sources, read visitor feedback or read restricted essays in full. Set it to the immutable database ID printed by `npm run owner-id`, after creating your account locally. Transferring the database preserves that ID. Changing a display name or handle does not grant access. If the owner account is deleted, another reader does not inherit its privileges.

Local development uses the oldest account as the owner. `FULL_TEXT=licensed` enables public restrictions on localhost for testing. The Docker image and Render always enforce public restrictions.

## Data boundaries

- The repository excludes databases, notes, model caches and `.env` files.
- Personal API queries are scoped to the signed-in account. Public shelves are opt-in.
- Public essay responses omit restricted full text on the server. The HTML page, JSON endpoint and collision passages use the same rule.
- Scraped HTML is sanitized before storage. Outbound fetching checks DNS and redirect destinations to block private and metadata addresses.
- Feedback is private to the configured owner. Anonymous feedback is limited per address and across the site.
- Signing in with Google or GitHub never opens an existing password account because the email matches. Its reader connects it from the account page. The access keys those sites return are not stored.
- Sign-out clears offline essay/API copies and reloads the page to discard cached account views. Browser storage is useful for offline reading, but it is not a secure vault for a shared device.
- Supabase row-level security is enabled with no public policies. The server connects with a privileged database connection. Never put that connection string in client-side code.

## Dependencies

`package.json` overrides LinkeDOM's HTML parser to version 12 and the older esbuild-kit tooling's esbuild to version 0.28. They address the parser's denial-of-service reports and an esbuild development-server advisory. Parsing, builds and database migration generation have been checked with these overrides. Recheck them when upgrading the parent packages.

`npm audit` is a dependency advisory check. It cannot establish that the entire application is secure.
