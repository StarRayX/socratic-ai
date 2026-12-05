# Handoff: SocraticAI → local Claude Code session

This file is for a Claude Code session running on the researcher's own computer. The project was built in a cloud session that could not reach their Chrome. **Your main advantage: you can test in the user's real, signed-in Chrome with Claude in Chrome.** The one open bug needs exactly that.

## 1. Set up

```bash
git clone https://github.com/StarRayX/socratic-ai.git
cd socratic-ai
git checkout claude/exciting-wright-bk1byp     # all work so far lives on this branch
npm install --no-save playwright               # only needed for the browser tests
npx playwright install chromium
npm test                                       # 28 unit tests, no browser
npm run test:e2e && npm run test:ai            # extension in headless Chromium against a mock chat page
npm run package                                # builds dist/socratic-ai-v<version>/ and .zip
```

Node 18 or later. The extension has no build step: `extension/` is the unpacked Manifest V3 extension. To load it in Chrome, go to `chrome://extensions`, turn on Developer mode, click Load unpacked, and choose `extension/` or `dist/socratic-ai-v<version>/`.

## 2. What this is

A Chrome extension for a Grade 7–10 Biology research study at The Philippine School Dubai ("The Impact of Socratic AI on Student Learning"). When a student sends a "just give me the answer" Biology prompt on Gemini, ChatGPT or Claude, SocraticAI:

1. Blocks the send and opens a locked overlay over the page. The page is set `inert`, and the lock survives a reload and new tabs.
2. Runs a Socratic dialogue through the Gemini API. It never gives the answer.
3. Unlocks after a 1–3 question exit quiz is passed, or with a researcher PIN.
4. Puts the original prompt back in the site's chat box, or a learning-oriented follow-up the student picks.
5. Logs everything to `chrome.storage.local` only. The popup exports one .zip containing JSON, CSVs and a README.

The full functional brief is the original proposal PDF, summarised in `README.md`. The UI follows Golo's light-theme AI chat shots on Dribbble; see `docs/ui-references.md`. Screens of every state are in `docs/screens/`.

## 3. Code map

| File | Role |
|---|---|
| `extension/content/content.js` | Hooks Enter and Send-button clicks in the capture phase; tracks attachments; on-device check + AI check; re-sends allowed prompts; the overlay UI in a Shadow DOM. `SITES` at the top holds the per-site selectors. |
| `extension/content/page-hook.js` | MAIN-world script. Reports files picked through detached `<input type=file>` and `showOpenFilePicker`. |
| `extension/content/overlay.css` | Overlay styles (Golo tokens). |
| `extension/lib/detector.js` | On-device rules: intent score, Biology vocabulary, attachment handling. Unit-tested in `tests/detector.test.cjs`. |
| `extension/lib/gemini.js` | Gemini REST client, tutor, quiz and classifier prompts, thinking control with a retry when a model rejects it. |
| `extension/background.js` | Service worker: sessions, lock state, `classify`, `tutorNext`, quiz grading, PIN unlock, `logCheck` (Recent checks). |
| `extension/lib/store.js`, `export.js`, `zip.js`, `settings.js`, `demo.js` | Storage, export, zip writer, settings defaults, scripted demo tutor. |
| `extension/popup/*`, `extension/options/*`, `extension/ui/base.css` | Popup and settings page (settings save automatically; PIN gate). |
| `scripts/package.mjs` | Release build: removes the test-only `localhost` matches and zips. |

**How a send is decided** (`tryIntercept` → `decide` → `aiCheck` in content.js):
- Clear-cut shortcut request with a Biology word → caught immediately.
- No Biology word, no attachment, weak or no intent → allowed (no API call).
- Anything else, including **every send with an attachment** → AI check: Gemini receives the text and the attached images (shrunk to ≤1024 px JPEG). The check starts while the student is still typing and the result is cached. A send waits at most 3.5 s, or 9 s with an image. If there is no verdict and an image is attached, the prompt is caught unless the text clearly asks to learn.
- Allowed prompts are re-sent by clicking the site's Send button (never "Stop response"), or by pressing Enter as a fallback.
- After an unlock, the exact restored prompt may be sent once.

## 4. Open issue (the reason for this handoff)

**On the user's signed-in Gemini, a pasted screenshot of a Biology quiz question plus "what could this be?" or "what may this one be then?" is NOT caught.** Gemini answers it. Reported on v0.4.1/v0.4.2; v0.4.3 contains the latest fixes but is **unconfirmed** on their machine.

Already verified in the cloud (headless Chromium):
- Live gemini.google.com while **signed out**: Enter and Send-button interception, re-send after an allowed check, and the composer selector `div.ql-editor[contenteditable]` inside `fieldset.input-area-fieldset` (`npm run test:live`, `npm run test:live-ai`).
- Mock page: a real Ctrl+V of a 15 MB screenshot with "what may this one be then?" and a 5 s check is caught; uploads through a detached file input are caught (`npm run test:ai`).

Never verified, because it needs the user's sign-in or API key:
- What Gemini's **signed-in** composer does on paste: whether our document-level `paste` listener sees `clipboardData` files or items, and what the image preview markup is.
- Real Gemini API responses: the default model ID `gemini-3.8-flash` comes from search results, not confirmed docs; real latency; whether the classifier follows the "quiz image ⇒ seeksAnswer" instruction; and the `thinkingConfig.thinkingLevel` field.

### Suggested debugging steps (use Claude in Chrome)
1. Load `extension/` unpacked. Confirm the version in `chrome://extensions`. **Open a fresh Gemini tab**; old tabs keep the old content script.
2. Settings: confirm an API key is set, **demo mode is off**, AI check is on, and Test connection succeeds. Note which model works.
3. Paste the quiz screenshot into Gemini, type "what may this one be then?", and press Enter.
4. Read the page console with `read_console_messages`, pattern `\[SocraticAI\]`. There is one line per send: the decision, intent score, matched rules, `biology`, `attachment`, AI-check verdict and reason, and timings. Settings → **Recent checks** shows the same without prompt text.
5. Work out which stage fails:
   - **No `[SocraticAI]` line** → the send wasn't hooked. Check the `SITES.gemini.composer` and `send` selectors on the signed-in page, whether Gemini submits by another path, and whether the content script loaded (with the right site match).
   - **`attachment: no`** → the paste wasn't seen. Inspect the paste event (files vs items, or whether Gemini stops it before `document` capture) and the preview markup; extend `ATTACHMENT_SEL` / `hasAttachment`.
   - **AI check missing or failed** → API key, model ID, a 400 on the `thinkingConfig` field, or a timeout. The background service worker console (`chrome://extensions` → Inspect service worker) shows the errors.
   - **AI check ran but said "allowed"** → classifier wording in `CLASSIFIER_SYSTEM_PROMPT` (gemini.js); the logged `reason` says why.
6. Fix it, add a regression test (`tests/e2e-ai.mjs` uses a fake Gemini API with `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1`), bump the version in `extension/manifest.json` and `package.json`, run `npm run package`, and have the user reload.

## 5. Other things not yet checked on real sites
- ChatGPT and Claude selectors (`SITES.chatgpt`, `SITES.claude`) were written from their known markup and never run live.
- Gemini signed-in upload via its own Upload button: covered in principle by `page-hook.js`, but unverified.
- The Socratic tutor and quiz quality with the real API (only the scripted demo tutor and a fake API were used).

## 6. Decisions already made with the user (don't re-ask)
- Gemini API for the tutor, quiz and AI check; logs stay local. Target sites: Gemini, ChatGPT and Claude.
- The researcher PIN unlocks the overlay and protects settings, export and pausing.
- After passing, the original prompt goes back in the chat box (editable), plus optional follow-ups.
- The UI is based on Golo's style. The user dislikes busy, "vibecoded" layouts: keep screens minimal and left-aligned, with one accent (`#4C49FA`).
- Privacy: prompts that need the AI check, and their images, go to the Gemini API, including from ChatGPT/Claude. This is documented in the README for the consent form. Attached images are deleted when a session ends and never exported.

## 7. Conventions
- Develop on `claude/exciting-wright-bk1byp`. Don't push to other branches or open PRs unless the user asks.
- Release flow: bump the version → `npm test && npm run test:e2e && npm run test:ai` → `npm run package` → give the user `dist/socratic-ai-v<version>.zip`.
- `npm run screens` regenerates `docs/screens/` (all 25 states).
