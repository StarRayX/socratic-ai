# UI references & design decisions

The proposal asks for a centered pop-up with a window bar (three dots + centered title), gray left-aligned
tutor bubbles, blue right-aligned student bubbles, a bottom composer with mic/attachment placeholders, and a
dimmed + blurred backdrop. The visual language follows the "clean, minimal canvas with a familiar chat bubble"
pattern common to current AI products.

## Where we looked

- [Mobbin — Web AI Chat UI](https://mobbin.com/explore/web/screens/ai-chat-ui): real product screens (ChatGPT, Claude, Gemini, Perplexity) for composer anatomy and message layout.
- [Eleken — chatbot UI examples (updated 2026)](https://www.eleken.co/blog-posts/chatbot-ui-examples): roundup of chatbot patterns, onboarding nudges, and quick-reply affordances.
- [Built In — the minimalist design trend in AI](https://builtin.com/artificial-intelligence/ai-minimalist-design): why AI interfaces converge on neutral canvases and restrained color.
- Dribbble collections for component detail, e.g. [Chat AI](https://dribbble.com/effectivestudio/collections/7412494-Chat-AI), [AI chatbot interface](https://dribbble.com/umangparikh01/collections/7883622-Ai-chatbot-interface), [Copilot](https://dribbble.com/moritzkathe/collections/7446332-Copilot).
- macOS window chrome (traffic-light dots) — requested by the proposal mockup.

## Patterns we adopted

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
