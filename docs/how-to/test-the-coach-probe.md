# Test the Android coach probe

Use this guide to run a debug Android build seeded with a local OpenCode Go development key and verify the S0 coach probe lifecycle.

Because embedded debug keys can be extracted from build artifacts, use only a scoped, rotatable key, keep artifacts private, never upload probe APKs, and clean up with `mise run clean:android` when finished.

## 1. Create the ignored probe env file

Create `.env.android-probe` (matched by `.env*` in `.gitignore`) with restrictive permissions:

```bash
umask 077
cat > .env.android-probe <<'EOF'
OPENCODE_API_KEY=<scoped-rotatable-development-key>
EOF
chmod 600 .env.android-probe
git check-ignore -v .env.android-probe
```

Do not paste the real key into shell arguments, logs, screenshots, or tracked files.

## 2. Run a probe build

Run against the physical Moto G85 5G, the live HMR loop, or the Pixel 9 AVD:

```bash
# Physical Moto G85 5G: build, install, cold-launch, and verify.
mise run deploy:android:probe

# Physical phone live dev server with probe key:
mise run dev:android:probe

# Pixel 9 AVD: FIT smoke + live OpenCode Go completion/tool/cancel probe:
CORRE_PLATANO_ANDROID_HEADLESS=1 mise run test:android:avd:probe
```

_(Set `CORRE_PLATANO_ANDROID_PROBE_ENV_FILE` to read from another env file path.)_

## 3. Execute the in-app Coach probe checklist

1. Keep networking enabled and open **Settings → Developer probes → Coach probe**. The probes section appears in development builds and in probe builds only (`VITE_ENABLE_PROBES=1`, which the `:probe` mise tasks set), so a normal release build hides it.
2. Confirm **OpenCode Go** is selected by default and reports **OpenCode Go key stored securely** (in a normal secret-free build, enter the key and save it first).
3. Clear/reopen the probe or restart the app and confirm the status persists without exposing the key text.
4. Keep the default prompt and select **Start probe**. Expect `deepseek-v4-flash` on `OpenCode Go`, a fixed `read_activity_summary` tool result (`5,000 m / 1,800 s / five laps`), streamed text, and **Coach probe finished** within five rounds.
5. Start another request and immediately cancel it; verify a single cancelled terminal state with no trailing text deltas.
6. Verify usage and model selection in your OpenCode account at `https://opencode.ai/zen`.
7. Switch back to a normal secret-free build (`mise run deploy:android`) to verify missing-key and durable-deletion behavior (probe builds intentionally re-seed an empty OpenCode Go keyring slot on probe launch).
8. Clean up probe artifacts when done:

```bash
mise run clean:android
```
