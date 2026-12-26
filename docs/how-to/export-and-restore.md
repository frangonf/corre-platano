# Export and restore a library

Open **Settings → Backup and export** after imports finish. Plain backups and readable exports contain unencrypted routes, notes and conversations. Prefer **Encrypted backup** for recovery. Save them to a private location outside the app. Keep the last known good backup until a separate test installation can open its replacement.

[Private daily check-ins](daily-check-in.md) are included in every full backup. A readable export omits them unless you select the check-in option for that export. Nearby sharing excludes check-ins.

## Before a schema 13 upgrade

1. In the previous build, make a library backup and keep that build available. Keep the backup outside the app and separate from any new backups.
2. Check recovery on a disposable installation before opening the original library with the candidate. A readable ZIP or a nearby transfer cannot replace a recovery backup.
3. After upgrading, verify key dates, days off, notes, plan links, goals and activity counts. Add a test phase to a disposable library and check it survives a new backup and restore.
4. Older builds cannot open a schema 13 library. Recover the pre-upgrade backup with its matching build on a clean installation if you need the earlier state. It will lack later edits. See [signed upgrades](sign-android.md#verify-an-upgrade).

## Protect a backup

Choose **Encrypted backup**, enter and repeat a long unique passphrase of at least 12 characters, then select **Save encrypted backup**. Save the passphrase separately. There is no reset or recovery key. Choose **Restore encrypted backup** with the passphrase entered once and follow the replacement steps below. The plain restore button only accepts plain backups.

The encrypted file uses the [age format](https://age-encryption.org/v1) with a passphrase and scrypt work factor 16. The same validated library archive is inside. Private app storage temporarily holds plaintext during export and restore. The working database, readable exports and existing backups remain unchanged. Encryption protects the exported file only. Test recovery independently before relying on it.

## Test a backup before replacing anything

Choose **Check plain backup** or enter the passphrase once and choose **Check encrypted backup**. Pick a trusted file. CorrePlatano opens a disposable copy, checks the database, schema and original file checksums and displays the file count. This uses temporary storage and leaves your library unchanged. Still rehearse recovery on a separate installation before retiring an old backup.

## Sync original workouts nearby

On two trusted devices on the same private network, open **Nearby workout sync**. On the first device select **Host**, enter its private IPv4 address from Wi-Fi settings and create an invitation. On the second device select **Join**, enter the entire invitation and start sync. Protect the invitation like a password. It permits a single connection within two minutes. Stop or leave the page to end the offer.

Both devices exchange missing active original files, including any embedded locations, timestamps, identifiers and health data. They keep separate manual entries, deletions, plans, keys and conversations. Files with removed or unselected sessions stay out. The app checks SHA-256 digests and runs normal imports. Review possible duplicates in Activities. A transfer can add some files before interruption. Retry with a fresh invitation. Each direction accepts up to 128 files or 64 MiB per pass, 32 MiB per file, with up to 50,000 eligible files per catalog.

Use version 2 on both devices. Notes and effort ratings are off by default. If both people opt in for this exchange, each device offers the latest 100 annotated active workouts with resolved duplicates. Match the original hash and session number. Review each proposed local result and keep or apply it. Missing peer fields preserve your local values. Deletions do not propagate. Close the panel to discard pending suggestions. If you both have edits, choose one direction to apply, keep the desired version on the other device and sync again to check convergence.

This experimental path uses [Noise](https://noiseprotocol.org/noise.html) NNpsk0 with an ephemeral invitation on a direct TCP connection. Network observers can still see addresses and traffic volume. Test with synthetic workouts before trusting either device. There is no background sync or relay.

## Read the data outside CorrePlatano

Choose **Export my data**. Extract the ZIP and open README.md. CSV files summarize active imported sessions. Use JSON for exact notes, missing values, manual entries, metric provenance, plans, links and tracking history. Conversation numbers correspond to the order in conversations.json. Original filenames use their SHA-256 digests and the corresponding file extension. The manifest lists each payload's size and digest.

## Move or recover a library

1. Choose **Back up library** and save a new `.correplatano-backup` file. A readable ZIP cannot be restored. Keep the backup under 2 GiB with a database up to 512 MiB and individual originals up to 32 MiB.
2. On a clean test installation, stop active coaching and imports. Finish or stop nearby sync before restoring. A successful restore discards pending note suggestions. **Restore library replaces the destination library.** Save any existing data first. Choose the backup, review the warning and select **Replace library**. Select **Keep current library** to cancel. Wait for the restore confirmation. If the library is busy, close the activity being read and retry. After an interruption, relaunch to let recovery finish before trying again.
3. Restart, check a known original, profile, note, linked plan, goal, shoe mileage and conversation. Verify the destination's coach sharing choices. The source's API key is excluded. On a clean device enter it separately if you want to use coaching.
4. Check the map inventory in the backup's manifest.json under `mapPacks`, or in the readable ZIP under `maps/manifest.json`. Maps stay on the destination. Bundled maps come with Android builds. Keep a separate copy of any installed vector pack, then [verify and add it again](prepare-and-verify-offline-maps.md) if needed. An unavailable inventory means the app could not inspect local packs during backup.

A checksum detects accidental corruption. Restore only a backup you trust. If recovery reports ambiguous files, preserve the app data and your backup before investigating. Do not clear storage.
