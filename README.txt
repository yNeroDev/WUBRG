WUBRG 2.1.1
React, TypeScript, Vite, Capacitor Android.

Install Node.js and pnpm, then run:
  pnpm install --frozen-lockfile
  pnpm run dev

Build and test:
  pnpm run build
  pnpm run test

Android:
Install Java 21 and the Android SDK.
  pnpm run build
  pnpm exec cap sync android
  pnpm exec cap open android

Capacitor sync regenerates native dependency paths and copies the web build.
Private release signing credentials are excluded. Configure your own signing
credentials for release builds. The original publisher must retain the
original key to issue updates to existing installations.

This archive includes app code, runtime assets, native sources, dependency
lockfile, and asset generation scripts. Dependencies and build caches must
be installed separately.

Public release preparation is pending, including privacy documentation,
third-party asset and license review, and current Google Play requirements.
