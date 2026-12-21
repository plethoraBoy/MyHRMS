# App Store Release

## Google Play (Android AAB)

1. Build a signed AAB: see [ANDROID_BUILD.md](ANDROID_BUILD.md).
2. Play Console → app `com.myhrms.app` → Testing → Internal testing.
3. Upload the AAB, complete the Data safety form (employee data, encrypted in
   transit, no ads, no data sale), content rating and privacy policy URL.
4. Notes: the app requires a corporate account; describe the workspace login.
5. Promote to closed/open testing, then production with a staged rollout.

Required assets: 512×512 icon, feature graphic, phone/tablet screenshots,
short and full description.

## Apple App Store / TestFlight (iOS)

1. Archive in Xcode (or `yarn tauri ios build` with signing) → Organizer.
2. Upload to App Store Connect, wait for processing.
3. TestFlight for internal testing; App Store for release.
4. App Privacy ("nutrition label"): declare employee/contact/payment data as
   applicable to the deployment, linked to identity, not used for tracking.
5. Export compliance: standard HTTPS/TLS only (exempt encryption question
   answered accordingly).
6. Review notes: provide a demo workspace account for reviewers if the login
   gates the whole app.

## Windows / macOS / Linux distribution

- Windows: signed NSIS/MSI installers (see [WINDOWS_BUILD.md](WINDOWS_BUILD.md)).
- macOS: signed and notarized DMG (see [MACOS_BUILD.md](MACOS_BUILD.md)).
- Linux: AppImage/DEB/RPM (see [LINUX_BUILD.md](LINUX_BUILD.md)).

Enterprise distribution (Microsoft Store, Mac App Store) is optional and has
additional sandbox requirements; the current bundles target direct download.

## Privacy checklist

- Privacy policy URL for every store listing.
- Account deletion path documented and available in-app (store requirement).
- No sensitive HR data on lock screens by default.
- Push notification credentials (FCM/APNs) provisioned server-side.
- Screenshots must not contain real employee data.
