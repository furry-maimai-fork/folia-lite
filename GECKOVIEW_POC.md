# GeckoView PoC branch

Branch: `feat/geckoview-poc`

This branch is an experiment, not a release candidate. The stable system-WebView
app stays on `master`.

## What is here

- `debugImplementation("org.mozilla.geckoview:geckoview:146.0.20251217121356")`
- Debug-only `com.folialite.gecko.GeckoPocActivity`
- Debug-only `com.folialite.gecko.GeckoWebUiActivity` loading
  `resource://android/assets/webui/index.html?page=wall`
- Debug-only launchers **Folia Gecko PoC** and **Folia Gecko WebUI**
- `app/src/debug/assets/gecko-poc.html`: WebGL/FPS/UA probe
- ABI splits for `arm64-v8a` and `x86_64`, because the GeckoView AAR contains
  every ABI and an unsplit debug APK is ~492 MB.

## Build

```bash
./gradlew :app:assembleDebug -PversionName=1.2.3 -PversionCode=212
```

Artifacts:

```text
app/build/outputs/apk/debug/app-arm64-v8a-debug.apk   (~189 MB)
app/build/outputs/apk/debug/app-x86_64-debug.apk      (~207 MB)
```

## What it proves

- GeckoView 146 compiles against this project's `compileSdk 36` / AGP 8.13.
- A bundled engine can render a local `resource://android/assets/...` page.
- First device run of the WebGL probe reported **120 fps**, so the engine can
  hit the display cap for the synthetic scene.
- The PoC measures WebGL renderer, FPS and UA on the target device.
- The second launcher loads the real Lite WebUI in demo mode, without a native
  bridge, to test layout and visualizer rendering.

## Bridge experiment

`web/src/index.html` injects a Gecko-only shim when the page is loaded from
`resource://...`. It keeps `window.FoliaNative` synchronous by sending a JSON
envelope through `window.prompt()`; `GeckoWebUiActivity` installs a
`PromptDelegate` and `GeckoNativeBridge` answers with `StateJson`, `LyricRepo`,
`MediaRepo` and the update/settings helpers. This preserves the existing
`bridge.ts` API without `addJavascriptInterface`.

## What it does not do yet

- The bridge currently covers the core state/lyric/control paths, not every
  native method (file pickers, mod install dialogs, overlays, lock screen).
- No `WebViewAssetLoader` replacement for `/user/`, `/video/`, `/font/`,
  `/spectrum/` and mod assets.
- Lock screen, floating overlay and remote-window WebViews are untouched.
- A release Gecko build would need a product flavor and a separate
  applicationId; `debugImplementation` intentionally keeps release small.

## Next steps

1. Add a flavor `gecko` with `applicationIdSuffix ".gecko"`.
2. Implement a typed JS bridge for `state`, `control`, `lyric` and theme pushes.
3. Load the real WebUI from assets and compare FPS/memory against system WebView.
4. Only after that migrate the other three WebView surfaces.
