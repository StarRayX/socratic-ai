# UI references & design decisions

## Primary reference

The overlay is styled after **Golo's** light-theme AI chat work on Dribbble, chosen by the team:

- [AI Chat Interface in Light Theme (2024)](https://dribbble.com/shots/24101037-AI-Chat-Interface-in-Light-Theme)
- [AI Chat Interface in Light Theme (2025)](https://dribbble.com/shots/26887635-AI-Chat-Interface-in-Light-Theme)
- [AI Chat Inputs UI](https://dribbble.com/shots/26907920-AI-Chat-Inputs-UI)

What we took from it (colours sampled from the shots):

| Element | Golo | SocraticAI |
|---|---|---|
| Palette | Neutral grays (`#F6F6F6`, `#909090`, `#E7E7E7`), black text, one indigo accent `#4C49FA` | Same tokens in `content/overlay.css` and `ui/base.css` |
| Window | White, ~28px radius, hairline ring + soft long shadow, no title-bar fill | Same; keeps the spec's three window dots + centred title |
| Status lines | Gray icon + gray text ("Thought ›", "Generating…" with shimmer) | "Topic · mitochondria", shimmering "Thinking about your answer…", inline errors |
| Tag chips | Violet text on `#F5F1FF` | "Held back from Gemini" tag over the intercepted prompt |
| Composer | Rounded card, text on top, tool row below: `+`, pill chips, round mic, filled round send | Same; the quiz unlock lives in the tool row as a chip |
| Lists | Plain rows, gray pill on hover, keycap labels | Quiz choices with A–D keycaps |
| Disclaimer | Small centred gray line under the composer | "SocraticAI won't give you the answer — it helps you find it." |

Deviation required by the proposal: tutor messages are **gray left bubbles** and student messages **blue right bubbles**.
To stay in Golo's restrained style, the student bubble is a soft blue tint (`#EEF0FF`) rather than a solid fill.

## Other references considered

- [Mobbin — Web AI Chat UI](https://mobbin.com/explore/web/screens/ai-chat-ui): real product screens (ChatGPT, Claude, Gemini, Perplexity) for composer anatomy and message layout.
- [Eleken — chatbot UI examples (updated 2026)](https://www.eleken.co/blog-posts/chatbot-ui-examples): roundup of chatbot patterns, onboarding nudges, and quick-reply affordances.
- [Built In — the minimalist design trend in AI](https://builtin.com/artificial-intelligence/ai-minimalist-design): why AI interfaces converge on neutral canvases and restrained color.
- Dribbble collections for component detail, e.g. [Chat AI](https://dribbble.com/effectivestudio/collections/7412494-Chat-AI), [AI chatbot interface](https://dribbble.com/umangparikh01/collections/7883622-Ai-chatbot-interface), [Copilot](https://dribbble.com/moritzkathe/collections/7446332-Copilot).
- macOS window chrome (traffic-light dots) — requested by the proposal mockup.

## Earlier pattern notes

| Pattern | Where it comes from | How SocraticAI uses it |
|---|---|---|
| Neutral canvas, one accent color | ChatGPT / Claude / Linear-style minimalism | White window, slate text, a single blue (`#2563EB`) for student bubbles and primary actions |
| Asymmetric bubble corners | iMessage / most chat UIs | Tutor bubble has a sharp top-left corner, student bubble a sharp top-right — shows who is speaking without labels |
| Pill composer with inline icons | Gemini & ChatGPT composers | Attachment (left), mic + send (right); mic/attach are disabled placeholders as the spec asks |
| Focus ring on the whole composer | Modern input anatomy (Dribbble "AI Prompt Input Anatomy") | Soft blue halo on `:focus-within` instead of a hard textarea outline |
| Stepper / progress chips | Onboarding flows | "Think it through → Check understanding → Done" so students know how to exit |
| Context card for the original prompt | Perplexity's quoted query | Dashed card "You asked Gemini: …" keeps the student's question visible |
| Typing indicator | Universal chat convention | Three pulsing dots while Gemini responds |
| Celebration state | Duolingo-style completion | Green check badge + score pill on quiz pass |

## Accessibility notes

- Overlay is `role="dialog" aria-modal="true"`; the page behind is made `inert` (no focus, no clicks).
- All controls are real `<button>`s with labels; quiz choices are `role="radio"` with `aria-checked`.
- Visible `:focus-visible` rings; `prefers-reduced-motion` disables all animation.
- Text contrast: body `#0F172A` on white, secondary `#475569` (≥ 7:1 and ≥ 4.5:1).
- Overlay styles live in a Shadow DOM so host-site CSS (Gemini/ChatGPT/Claude) can't distort it.
