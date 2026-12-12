# Export and restore a library

Open **Settings → Backup and export** after imports finish. Plain backups and readable exports contain unencrypted routes, notes and conversations. Prefer **Encrypted backup** for recovery. Save them to a private location outside the app. Keep the last known good backup until a separate test installation can open its replacement.

## Protect a backup

Choose **Encrypted backup**, enter and repeat a long unique passphrase of at least 12 characters, then select **Save encrypted backup**. Save the passphrase separately. There is no reset or recovery key. Choose **Restore encrypted backup** with the passphrase entered once and follow the replacement steps below. The plain restore button only accepts plain backups.

The encrypted file uses the [age format](https://age-encryption.org/v1) with a passphrase and scrypt work factor 16. The same validated library archive is inside. Private app storage temporarily holds plaintext during export and restore. The working database, readable exports and existing backups remain unchanged. Encryption protects the exported file only. Test recovery independently before relying on it.

## Read the data outside CorrePlatano

Choose **Export my data**. Extract the ZIP and open README.md. CSV files summarize active FIT sessions. Use JSON for exact notes, missing values, manual entries, metric provenance, plans, links and tracking history. Conversation numbers correspond to the order in conversations.json. Original workout filenames are their SHA-256 digests. The manifest lists each payload's size and digest.

## Move or recover a library

1. Choose **Back up library** and save a new `.correplatano-backup` file. A readable ZIP cannot be restored. Keep the backup under 2 GiB with a database up to 512 MiB and individual originals up to 32 MiB.
2. On a clean test installation, stop active coaching and imports. **Restore library replaces the destination library.** Save any existing data first. Choose the backup, review the warning and select **Replace library**. Select **Keep current library** to cancel. Wait for the restore confirmation. If the library is busy, close the activity being read and retry. After an interruption, relaunch to let recovery finish before trying again.
3. Restart, check a known original, profile, note, linked plan, goal, shoe mileage and conversation. Verify the destination's coach sharing choices. The source's API key is excluded. On a clean device enter it separately if you want to use coaching.
4. Check the map inventory in the backup's manifest.json under `mapPacks`, or in the readable ZIP under `maps/manifest.json`. Maps stay on the destination. Bundled maps come with Android builds. Keep a separate copy of any installed vector pack, then [verify and add it again](prepare-and-verify-offline-maps.md) if needed. An unavailable inventory means the app could not inspect local packs during backup.

A checksum detects accidental corruption. Restore only a backup you trust. If recovery reports ambiguous files, preserve the app data and your backup before investigating. Do not clear storage.
