# SocraticAI — *Think Deeper, Learn Forever*

A Chrome extension prototype for the Research in Daily Life 2 study
*"The Impact of Socratic AI on Student Learning of Junior High School Students in The Philippine School Dubai"*
(Group 6 — Mendoza J, Adoan, Aniciete, Cesario).

When a student types a "just give me the answer" Biology prompt into **Gemini, ChatGPT or Claude**, SocraticAI
stops the prompt from being sent, locks the page behind a blurred overlay, and guides the student with Socratic
questions. The overlay unlocks only after the student passes a short AI-generated exit quiz.

| Dialogue | Exit quiz | Unlocked |
|---|---|---|
| ![Dialogue](docs/screens/07-quiz-unlocked.png) | ![Quiz](docs/screens/12-quiz-answered.png) | ![Success](docs/screens/16-success.png) |

All 25 screens and states: [docs/screens](docs/screens/README.md).

## How it works

1. **Background layer:** a content script runs on `gemini.google.com`, `chatgpt.com` and `claude.ai`. It stays out of the way until the student submits a prompt.
2. **Detection** happens in two stages:
   - **On-device rules** ([`extension/lib/detector.js`](extension/lib/detector.js)) handle the clear-cut cases instantly. An explicit "give me the exact answer" on a Biology term is caught. A prompt with no answer-seeking signal, no Biology word and no attachment goes straight through.
   - **AI check** ([`classifyPrompt` in gemini.js](extension/lib/gemini.js)): everything in between, including anything with an attached image, is sent to Gemini with the image. Gemini judges whether it is Biology and whether the student wants the answer handed over. To keep this fast, the check starts **while the student is typing** (after a short pause, or as soon as an image is pasted), so the answer is usually ready when they press Enter. Images are shrunk to 1024 px first, and the check asks Gemini for minimal thinking and a short reply. You can choose a faster **Check model** (a "flash-lite" model) in settings. If the answer isn't ready when Enter is pressed, a small "SocraticAI is checking…" pill shows. If the prompt is fine, SocraticAI sends it on the student's behalf. If the check fails or takes more than 4 seconds, the on-device rules decide.

   When a prompt is caught, the site never receives it.
3. **Overlay:** a centered window with three window dots, the title *SocraticAI - Think Deeper, Learn Forever*, gray tutor bubbles, blue student bubbles, and a composer with mic and attachment placeholders. The page behind is dimmed, blurred and made `inert`.
4. **Socratic engine** ([`extension/lib/gemini.js`](extension/lib/gemini.js)): the Gemini API is prompted never to state the answer and to ask one focused question per turn. It also reports when the student understands the concept.
5. **Exit quiz:** after a set number of replies, or when the tutor judges the student ready, the student can take a 1–3 question multiple-choice quiz written by Gemini about the session topic. All answers must be correct. If any are wrong, the student goes back to the dialogue and the right answers are not shown.
6. **Unlock:** the overlay closes and the original prompt is put back in the site's chat box, still editable.

The lock cannot be escaped by pressing Escape, reloading the page, or opening a new Gemini, ChatGPT or Claude tab. An open session follows the student. A researcher can end a session with the **PIN** using the lock icon in the overlay's title bar. Those sessions are logged as `unlockMethod: "admin_pin"`.

## Data and privacy

- **Logs stay on the device.** Everything is saved in `chrome.storage.local`. There is no server, database or account.
- **What goes to the Gemini API:** prompts that need the AI check, with any attached images, and the tutoring conversation (plus its images) for the tutor's replies and the quiz. This also applies to prompts typed on ChatGPT or Claude, so **mention it in the study's consent form**. You can turn the AI check off in settings, which leaves only the on-device rules. No logs, participant codes or identities are sent.
- Attached images are kept only while a session is open, are never exported, and are deleted when it ends.
- Each session records: (1) the initial prompt, (2) the full transcript, (3) every quiz attempt with questions, responses and score, (4) the mastery pass flag. It also records the participant code, the site, timestamps, and the detection score and matched rules.
- **Export:** the extension menu (toolbar icon) has *Export Data (JSON)* plus three CSVs: one row per session, one per message, and one per quiz answer. The CSVs open directly in Excel or SPSS.

## Install (research team)

1. Get the package: run `npm run package` (or download `socratic-ai-v<version>.zip` from whoever built it) and unzip it to a folder that will stay put, e.g. `Documents/SocraticAI`. Chrome loads it from that folder.
2. Open Chrome and go to `chrome://extensions`. Turn on **Developer mode** (top right), click **Load unpacked**, and select the unzipped folder (the one containing `manifest.json`).
3. Pin SocraticAI from the puzzle-piece menu so the toolbar icon is visible.
4. The settings page opens automatically:
   - Paste a **Gemini API key** from Google AI Studio (aistudio.google.com, then *Get API key*).
   - Click **Test connection**. It lists the models your key can use. The default is `gemini-3.8-flash`. Pick another fast "flash" model if that one isn't listed.
   - Set a **Researcher PIN**. Once a PIN is set, students cannot open settings, export data or turn the extension off.
   - Enter the anonymous **Participant code** for this laptop, for example `P07`.
   - Use **Try a prompt** to see which prompts would be intercepted, and adjust **Sensitivity** if needed.
5. Optional: turn on **Demo mode** to try the full experience without an API key, using a scripted tutor. Don't use it for the actual study.

To update: replace the folder's contents with the new version and click the reload icon on the SocraticAI card in `chrome://extensions`. Session data is kept.

Chrome only installs extensions from outside the Chrome Web Store as unpacked folders (or through managed school policy). Publishing to the Web Store, even as unlisted, would allow one-click installs and automatic updates.

## Development

No build step: the extension is plain Manifest V3 JavaScript.

```bash
npm test             # unit tests: detector, export, quiz validation
npm run test:e2e     # loads the extension in headless Chromium and runs the full flow on a mock chat page (demo mode)
npm run test:ai      # real (non-demo) path with the AI check against a fake Gemini API: images, re-send, fallback
npm run test:live    # live gemini.google.com, demo mode (needs internet)
npm run test:live-ai # live gemini.google.com, AI-check re-send and image path (needs internet)
npm run screens      # captures every screen into docs/screens
npm run package      # builds dist/socratic-ai-v<version>/ and .zip (test-only localhost matches removed)
```

```
extension/
  manifest.json
  background.js          service worker: Socratic engine, session log, lock state
  content/content.js     detection hooks + locked overlay (Shadow DOM)
  content/overlay.css
  lib/detector.js        on-device shortcut + Biology detection
  lib/gemini.js          Gemini API client and tutor/quiz prompts
  lib/demo.js            scripted offline tutor for demo mode
  lib/store.js           chrome.storage.local session store
  lib/export.js          JSON / CSV export
  lib/settings.js
  popup/                 extension menu: stats + Export Data
  options/               settings page
tests/                   unit tests, e2e test, mock chat page
docs/ui-references.md    UI references and design decisions
```

## Known limitations

- **Site selectors:** Gemini, ChatGPT and Claude change their page markup often. The selectors for the chat box and send button are in `SITES` at the top of `content/content.js`. Check them on the live sites before each testing session.
- **Not tested against the live Gemini API yet.** The automated tests use demo mode, so the Gemini prompts still need a run with a real key.
- A student who disables the extension from `chrome://extensions` can bypass it. Use managed Chrome profiles for the study if that matters.
- The mic and attachment icons are visual placeholders only, as the proposal specifies.
