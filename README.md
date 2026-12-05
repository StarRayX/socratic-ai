# SocraticAI: Think Deeper, Learn Forever

A Chrome extension for the study *"The Impact of Socratic AI on Student Learning of Junior High School Students in The Philippine School Dubai"*.

When a student asks Gemini, ChatGPT or Claude to just give them the answer to a Biology question, SocraticAI stops the message. It asks guiding questions instead. The student gets back to the chat after passing a short quiz.

| Dialogue | Exit quiz | Unlocked |
|---|---|---|
| ![Dialogue](docs/screens/07-quiz-unlocked.png) | ![Quiz](docs/screens/12-quiz-answered.png) | ![Success](docs/screens/16-success.png) |

## Contents

- [Install](#install)
- [Set up](#set-up)
- [Try it](#try-it)
- [Update](#update)
- [Export the data](#export-the-data)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)
- [For developers](#for-developers)

## Install

1. Download the code: click **Code → Download ZIP** above and unzip it, or run `git clone https://github.com/StarRayX/socratic-ai.git`. Keep the folder somewhere it won't be deleted.
2. In Chrome, go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder inside the download.
4. Pin SocraticAI from the puzzle-piece menu so its icon shows in the toolbar.

## Set up

The settings page opens by itself after you install.

1. Get a free **Gemini API key** at [aistudio.google.com](https://aistudio.google.com) (**Get API key**). Paste it in.
2. Click **Test connection**. It should succeed.
3. Leave **Demo mode** off and **AI check** on.
4. Set a **Researcher PIN**. It stops students from changing settings, and it is the only way to end a session early.
5. Enter the student's anonymous **Participant code**, for example `P07`.

## Try it

Open a **new** Gemini tab. Paste a screenshot of a Biology quiz question, type "what's the answer?" and press Enter. SocraticAI should block the message and start asking questions.

## Update

Download the code again (or run `git pull`). Then click the reload arrow on SocraticAI in `chrome://extensions`. Your settings and data are kept.

## Export the data

Click the SocraticAI icon in the toolbar, then **Export Data**. You get one .zip file with JSON and CSV files that open in Excel or SPSS.

## Privacy

- Logs stay on the laptop. There is no server or account.
- Prompts that need checking, their images, and the tutoring chat are sent to the Gemini API. This includes prompts typed on ChatGPT and Claude. Mention this in the consent form.
- Images are deleted when a session ends and are never exported.

## Troubleshooting

- **Nothing happens on Gemini:** open a new tab. Tabs that were open before you installed or reloaded the extension don't have it.
- **"Quota exceeded" or "429":** a free API key only allows a limited number of requests a day. SocraticAI switches to a backup model, but if all of them run out, wait until the next day.
- **Stuck in a session:** click the lock icon at the top of the window and type the researcher PIN.

## For developers

Plain Manifest V3 JavaScript, no build step. Requires Node 18 or later.

```bash
npm test                         # unit tests
npm install --no-save playwright # once, for the browser tests
npm run test:e2e                 # full flow on a mock chat page
npm run test:ai                  # AI check against a fake Gemini API
npm run package                  # builds dist/socratic-ai-v<version>.zip
```

The page selectors for each site are in `SITES` at the top of `extension/content/content.js`.
