# Research Atlas v0.8 — Offline-first + D1 sync beta

This project continues the tested v0.6 annotation interface. **Not production-ready for irreplaceable research data.** Cloudflare account deployment has NOT been performed by ChatGPT.

## What is implemented

- Same-origin static web UI + Cloudflare Worker API (English, top navigation).
- IndexedDB local storage inherited from v0.7, and an IndexedDB operation queue (`research-atlas-sync-v08`).
- Offline changes queue, upload after reconnection, pull cloud snapshots when the page opens / becomes visible / comes online.
- Owner-restricted API: verifies the Cloudflare Access JWT signature, issuer, audience, expiry and exact owner email.
- Revision-based optimistic concurrency; on conflicts, local data and a conflict snapshot are retained rather than silently overwritten. **Manual conflict resolution is not yet implemented.**
- Export sync backup button; includes local records, pending operations and conflict snapshots.
- Existing reading and inline annotation UX, PDF text extraction prototype, web text import.

## Before deploying

1. **Backup your existing data** using v0.6 My Notes → Export all notes. Data on a different URL/origin will not automatically migrate. Save the export somewhere safe. v0.8 does not yet have an import UI; do not assume old data will appear on the new URL.
2. Confirm the existing `research-atlas-api` Worker is protected by Cloudflare Access **All traffic**, including preview and any custom domain. Confirm a new incognito session is blocked.
3. Confirm `research-atlas` D1 exists and the binding name is `DB`.
4. In **D1 → research-atlas → Console**, run ONLY `worker/migrations/0002_atlas_sync.sql`. It adds `atlas_records` and `atlas_applied_operations` without deleting your earlier `publications`, `annotations`, `journals`, `sync_operations` tables. Do not rerun `0001_init.sql` against your existing schema: it belongs to an older design.
5. Obtain the **existing** D1 database ID from Cloudflare Dashboard (not a password). Replace `REPLACE_WITH_YOUR_EXISTING_DATABASE_ID` in `worker/wrangler.toml`.
6. Install Node.js LTS on your computer, open a terminal in `worker/`, and run:

   ```sh
   npm install
   npx wrangler login
   npx wrangler secret put ACCESS_TEAM_DOMAIN
   npx wrangler secret put ACCESS_AUD
   npx wrangler secret put OWNER_EMAIL
   npx wrangler deploy
   ```

   - `ACCESS_TEAM_DOMAIN`: e.g. `my-team.cloudflareaccess.com`, no `https://`.
   - `ACCESS_AUD`: the Access **application audience tag**, not its name or policy ID.
   - `OWNER_EMAIL`: exactly the email used in the Cloudflare Access login policy.
   - **Never paste these values into this chat.** Secrets are entered in your own terminal. Verify whether the deploy preserves the existing Access protection and settings; if not, restore them before testing private data.
   - `wrangler.toml` points at the existing `research-atlas-api` Worker. **Back up its Hello World test script first.**

7. Open `https://<your-worker>.workers.dev/api/health` in an authenticated browser. Expect `{ "ok": true, "authenticated": true }`. If you receive 401, verify `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, and `OWNER_EMAIL`; do not bypass Access.
8. Verify incognito cannot access `/`, `/sync.js`, **and** `/api/sync` before entering real notes.
9. In the authenticated site, add a **throwaway test** highlight + annotation, save, refresh, and verify `My Notes`. Go offline, edit it, reconnect, and watch the lower-left sync status. Test another device with the same account. Confirm that a cloud copy exists by loading a different device, not just seeing the local Saved toast.

## Important limitations

- This is a beta sync bridge for the existing v0.6/v0.7 data format. No Zotero sync, PDF binary storage, direct third-party website highlighting, automatic conflict merge, restore-from-backup UI, or full browser-based end-to-end test suite yet.
- Browser storage can be evicted. Export backups independently and keep copies off-device.
- PDFs are not uploaded to D1. PDF text and the page-to-text anchor are not portable across different devices unless the same PDF is re-imported.
- Browser app/service-worker caches and IndexedDB are **not encrypted**; anyone with access to an unlocked device/browser profile may read them. Cloudflare Access does not erase offline data after logout.
- Automatic background sync cannot be guaranteed on a closed iPad app; open Research Atlas online to trigger synchronization.
- Conflict records are retained in IndexedDB metadata, but there is **no conflict resolution UI yet**. Export the sync backup before changing data if the indicator reports a conflict.
- The prototype's sample papers and concept chart are illustrative, not verified publications or your real reading statistics.
- The current backend uses an additive `atlas_records` JSON store. Earlier normalized tables are left intact and not automatically migrated.
- The first time a device visits the deployed site must be online; subsequent offline launches depend on a successfully installed service worker and browser storage retention.

## Security note

Cloudflare documentation notes `ctx.access` can be unavailable when a Worker serves static assets, so this Worker verifies the signed Access JWT itself rather than relying on `ctx.access`. The API refuses requests without a valid token and configured owner identity. Cloudflare Access must also protect **all** asset and API URLs.

## Developer smoke checks

```sh
node --check worker/src/index.js
node --check web/sync.js
```

SQL migration can be parsed with SQLite. These checks are not a substitute for a deployed, authenticated browser end-to-end test.
