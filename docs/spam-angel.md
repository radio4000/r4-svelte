# Spam angel

Spam detection and moderation. Admins find suspected spam channels and quarantine their accounts; nothing is deleted until 30 days have passed, so a mistake can be undone.

## Problem

SEO operators manually create accounts, add channels, and fill them with tracks whose URLs point to arbitrary websites rather than music. The content looks legitimate at signup but the intent is link placement, not radio curation.

Deleting on sight is too aggressive — false positives hurt real users and the action is irreversible. The goal is to hide content from public views quickly, keep it recoverable, and let admins act with full context.

## Quarantine

The database does the moderation. Quarantine is the one way, and it acts on the account behind a channel slug, all of its channels included. Details in radio4000/supabase `docs/moderation.md`.

- **Admins** have `"admin": true` in their `app_metadata`, set by the database owners in the dashboard SQL editor. No client holds the service role key.
- **A code (2FA)**: to quarantine or release, admins also type a code from their authenticator app, valid 15 minutes, so that an admin's radio left signed in can't. Admins add the app in their account settings (`/account/2fa`); the page asks for a code when the database answers `admin code needed` (`src/routes/spam/admin-code-dialog.svelte`). Other accounts never see 2FA.
- **Quarantine** (`quarantine_user_by_channel_slug`) stamps `quarantined_at` on all the account's channels and blocks its sign in for 30 days. Only admins can read a stamped channel, so its tracks drop out of every view and its follows drop out of the SDK, which both join channels. A raw `tracks` or `channel_track` read by id still finds a track until the purge.
- **Release** (`release_user_by_channel_slug`) undoes it.
- **Purge**: a daily job deletes accounts quarantined for more than 30 days.
- **Queue** (`quarantined_accounts`): each quarantined account, its channels, who quarantined it, and when it will be purged.

## The `/spam` page

[Open it](/spam). Everyone can review; only admins quarantine, and only they see the Quarantined tab. `spam-detector.js` scores channels with fewer than 10 tracks or created in the last two years (spam words in the channel and its tracks, links that aren't music, the same link added again and again), and you review them with the keyboard: `s` quarantines the channel's account (admins), `e` keeps it, `u` undoes the last one (releasing a quarantine).

The Quarantined tab comes from the database, whoever quarantined the accounts, with their deletion day and a Release button. Kept channels stay in this browser.

## Owner experience

A quarantined owner can't sign in: Supabase answers `user_banned`. The sign-in form should say "Your account is under review" with a contact address. Not implemented yet.

## Next

- **Reports**: a "Report spam" action on channel pages for signed-in users, feeding the admins' queue. Whether enough reports should quarantine automatically is open: quarantine also blocks sign in, so false reports would cost a real user more than hiding a channel.
- **Appeal path**: a contact link in the sign-in notice is the minimum.
