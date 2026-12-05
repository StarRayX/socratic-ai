# SocraticAI — all screens

Generated in demo mode by `npm run screens` (`tests/screens.mjs`). The mock page stands in for Gemini / ChatGPT / Claude.

## Overlay — dialogue

**01. The student types a shortcut prompt on the AI site (mock page standing in for Gemini).**

![01-site-before.png](01-site-before.png)

**02. Intercepted: the prompt is held back and SocraticAI reads the question.**

![02-opening-thinking.png](02-opening-thinking.png)

**03. The tutor opens with a question instead of an answer. Quiz is locked.**

![03-first-question.png](03-first-question.png)

**04. The student explains their thinking; the send button activates.**

![04-typing.png](04-typing.png)

**05. Waiting for the tutor’s next question.**

![05-reply-thinking.png](05-reply-thinking.png)

**06. “Quiz unlocks after 1 more answer”.**

![06-quiz-locked-progress.png](06-quiz-locked-progress.png)

**07. Enough reasoning: “I’m ready for the quiz” appears in the toolbar.**

![07-quiz-unlocked.png](07-quiz-unlocked.png)

**08. Researcher unlock (lock icon): ends the session with the PIN.**

![08-researcher-pin.png](08-researcher-pin.png)

**09. Wrong PIN.**

![09-researcher-pin-wrong.png](09-researcher-pin-wrong.png)

## Overlay — quiz and unlock

**10. The quiz is generated from the conversation.**

![10-quiz-preparing.png](10-quiz-preparing.png)

**11. Exit quiz: 1–3 multiple-choice questions.**

![11-quiz.png](11-quiz.png)

**12. All answered: Submit enables.**

![12-quiz-answered.png](12-quiz-answered.png)

**13. Not all correct: the wrong answer is marked, the right one stays hidden.**

![13-quiz-failed.png](13-quiz-failed.png)

**14. Back to the dialogue; the tutor revisits the missed question.**

![14-back-to-discussion.png](14-back-to-discussion.png)

**15. All correct: each answer shows its explanation.**

![15-quiz-passed.png](15-quiz-passed.png)

**16. Unlocked: recap of key ideas and a choice of what to ask next.**

![16-success.png](16-success.png)

**17. Choosing “Check my explanation”, pre-filled with the student’s own words.**

![17-success-choice.png](17-success-choice.png)

**18. Back on the site with the chosen prompt in the chat box, ready to edit or send.**

![18-site-after.png](18-site-after.png)

## Edge cases

**19. API problem (here: an invalid key). The student can retry; a researcher can unlock.**

![19-error.png](19-error.png)

**20. Narrow window (small laptop / split screen).**

![20-narrow-window.png](20-narrow-window.png)

## Extension menu and settings

**21. Extension menu, locked: export needs the researcher PIN.**

![21-popup-locked.png](21-popup-locked.png)

**22. Extension menu, unlocked: stats and one-click Export Data.**

![22-popup-unlocked.png](22-popup-unlocked.png)

**23. Not configured yet: SocraticAI stays inactive until a key is set.**

![23-popup-no-key.png](23-popup-no-key.png)

**24. Settings, locked behind the researcher PIN.**

![24-settings-locked.png](24-settings-locked.png)

**25. Settings: Gemini key and model, detection, quiz, research options.**

![25-settings.png](25-settings.png)
