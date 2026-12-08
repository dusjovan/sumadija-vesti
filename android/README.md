# Lepenica for Android

A small Android app that shows the website
(`siteUrl` in `gradle.properties`) full-screen: links to the site stay in the
app, other links open in the browser, Back walks back through the site, pull
down to refresh, and the site's Share button opens Android's share sheet. The
news always comes from the live site, so the daily update needs no new app.

## Getting the APK

GitHub builds it (`.github/workflows/android-apk.yml`) whenever something in
`android/` changes on `main`, or by hand under **Actions › Android app (APK) ›
Run workflow**. The latest version is always at:

https://github.com/dusjovan/sumadija-vesti/releases/latest/download/lepenica.apk

Open that link on the phone, then open the downloaded file and allow
installing from that source when Android asks.

## Signing

Without any setup the app is signed with a debug key that GitHub keeps in its
build cache, so a new version installs over the old one. If that cache is ever
lost (it is dropped after 7 days without a build), the next APK has a new key
and Android asks you to uninstall the old app first.

For a permanent key (needed for Google Play), create one once:

```bash
keytool -genkeypair -keystore lepenica.jks -alias lepenica -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 lepenica.jks > lepenica.jks.b64
```

and add two repository secrets under **Settings › Secrets and variables ›
Actions**: `LEPENICA_KEYSTORE_BASE64` (the contents of `lepenica.jks.b64`)
and `LEPENICA_KEYSTORE_PASSWORD`. Keep `lepenica.jks` and its password safe
and never commit them: Google Play updates must always be signed with it.
