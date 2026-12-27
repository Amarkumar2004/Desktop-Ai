# Voice PC automation

PC control runs in the Tauri Windows desktop application. Enable PC Control and the required categories in Desktop Setup. Scrolling requires Keyboard and mouse permission; opening a browser also requires Apps permission. File access remains limited by the configured workspace.

## Scrolling

- `Open Edge`, then `Scroll this website slowly`.
- `Scroll up slowly in Chrome`.
- `Is website ko dheere scroll karo`.
- `Scroll very slowly` or `Scroll down fast`.
- While continuous scrolling is running: `Scroll slower`, `Aur dheere karo`, or `Scroll faster`.
- `Stop scrolling`, `Scrolling band karo`, or `Ruk jao` stops the task.
- Typed commands can specify an interval: `keep scrolling down every 1500 ms in Chrome`.

Slow uses 1200 ms between small steps, very slow uses 2000 ms, and fast uses 250 ms. Speed changes multiply or divide the current interval by 1.5, within 100–5000 ms. These are discrete Windows UI Automation scroll steps, not a pixel-animation guarantee. Scrolling ends at the page boundary, on cancellation, or when the target stops exposing scroll progress.

An explicit window title takes precedence. Browser aliases Chrome and Edge can resolve ordinary browser window titles; if several match, the foreground match is preferred, otherwise specify an exact title. A previously launched application's context is remembered for subsequent scrolling. With no remembered or explicit target, the native executor uses the foreground external window. If SUSI itself has focus, open the intended browser through SUSI first or specify the target. Targets must expose a vertical UI Automation scroll pattern.

## Execution and voice feedback

Supported structured voice actions are translated into a validated native plan rather than reparsing the original sentence. The complete plan is checked before dispatch, and the ordinary PC queue and native permission checks still apply. Unsupported actions fail explicitly. This does not enable arbitrary shell commands or new OS privileges.

The voice UI announces actual completion/error events from the PC queue. Provider text claiming completion is suppressed for delegated PC actions. A launch response means Windows accepted the launch request; it is not evidence that a browser has finished loading a page.

Changing scroll speed cancels the old action and briefly waits for native cleanup before starting its replacement. Stop remains available during the delay between steps.

Rapid speed changes accumulate against the newest requested speed and coalesce into one pending replacement. Stopping the old task during cleanup also cancels its queued speed replacement, so it cannot restart scrolling afterward.

## Validation and packaging

Run `npm test`, `npx tsc --noEmit --incremental false`, `npm run build`, and `cargo check --locked` from `src-tauri` for native validation. Voice and native IPC tests include mocks; live microphone, browser accessibility, and installed speech engines require an interactive desktop check.

The source changes must be included in a new desktop build (`npm run desktop:build`) to update an existing installed application or previously generated EXE/MSI. Source changes do not update those binaries automatically.

### 0.1.21 verification (2026-12-19)

- Existing scrolling, structured action routing, target resolution, permission checks and result announcement implementation reviewed and preserved.
- Added regression coverage for repeated speed changes during native cancellation cleanup and Stop cancelling a pending replacement.
- Full JavaScript suite: 44 files, 549 tests passed. TypeScript and targeted automation lint passed.
- Rust tests: 8 passed; 2 live YouTube tests deliberately ignored by the existing suite. Windows window enumeration was exercised; these tests do not prove scrolling or playback.
- Desktop production staging and MSI packaging were run for version 0.1.21.
- The rebuilt app launched and restored the existing signed-in dashboard. Interactive automation could observe the app but could not focus/type into the console reliably. Browser scrolling and a physical microphone end-to-end test remain unverified; the user was unavailable for the manual check. No claim of live microphone accuracy, successful browser playback or a clean-machine installation is made.
- The user's existing PC permissions were not changed. An isolated test profile enabled keyboard/mouse only for planned integration checks; this profile is not bundled in the installer.

### 0.1.22: voice turn recovery

- Browser speech `interrupted` / `canceled` errors now finish the current audio item and drain the queue. They no longer permanently mark the queue cancelled/busy.
- Clearing audio invalidates the old playback generation and settles its pending synthesis/playback wait. Late results cannot play an old reply over a new turn.
- TTS requests have an 8-second deadline, queue synthesis has a 10-second fallback deadline, and browser/buffer playback has a bounded watchdog. A stalled AI request or stream is cancelled after 45 seconds, surfaces an error and releases the processing state.
- The microphone does not restart between streamed phrases while the AI request is still active. PC-result announcements suspend capture and resume continuous listening after playback. STT completion errors also recover to the listening cycle.
- VAD samples audio on a 40 ms timer rather than animation frames, so an occluded WebView does not need to repaint to detect speech. This does not guarantee operation during OS sleep or browser process suspension.
- Spoken prefixes such as `like an open Chrome` and `and search Amazon website` are normalized into supported PC commands. This is not a general natural-language or page-content correctness guarantee.
- Website requests also accept `and Amazon website open`, `Amazon Website`, and `open open Amazon website`. Recognized service aliases resolve to fixed URLs (Amazon uses Amazon.in); explicit domains such as `open example.org website` are supported. Arbitrary conversational mentions of a website are not rewritten. Website/search actions inherit an explicitly opened Chrome context, including across turns, and still require Apps permission. These requests bypass the conversational model, so it cannot replace execution with an unverified “Opening…” reply.
- Regression suite: 44 files, 564 tests passed; TypeScript and targeted lint passed. Tests include mocked speech interruption, missing speech completion, hung synthesis/AI stream, stale audio cancellation, delayed streamed replies, PC-result microphone suspension, command-prefix routing, the three reported Amazon phrases, chained Chrome targeting and blocked website access when Apps is off.
- User-driven live console evidence showed `Open Chrome` reaching Finished and subsequent utterances being transcribed, with the app returning to Listening. That check preceded the website-routing correction; actual Amazon navigation in the final build and broad microphone accuracy remain unverified.
