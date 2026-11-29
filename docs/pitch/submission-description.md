# Fingertip — Submission Description

> Copy for the jury submission form, in three lengths that tell the same story. Paste the one that fits the field.
> Every product claim was checked against the code on `main` at `bcfd6ef`. The 43 million figure and "weeks" come from `research/01_MARKET_AND_OSS.md`.

---

## One line

Ask for any picture out loud. About a minute later, feel it under your fingertip.

---

## Short (about 80 words)

Fingertip turns the phone in your pocket into tactile paper for blind people. Say what you want to understand — a human heart, the Brandenburg Gate, a shoebill — and F13 Espresso draws it as real vector lines. Empty paper stays silent. Every line answers your finger with a vibration and a tone, every part says its name when you touch it, and you zoom in by voice. A raised drawing used to take a specialist weeks. Now it takes about a minute.

---

## Full (about 450 words)

### Fingertip: feel any picture

Close your eyes and picture a shoebill.

You now have a word and no picture. With your eyes open you would look it up in three seconds. If you are blind, that lookup does not exist. Someone describes the bird to you in words, or a specialist builds a raised drawing by hand, and that takes weeks. Screen readers opened up text decades ago. Pictures never followed, for about 43 million blind people worldwide.

Fingertip is the lookup, built for fingers. Say "Draw a shoebill" to the phone you already own. About a minute later the screen is a sheet of tactile paper:

- **Empty paper is silent.** The shape appears the moment your finger meets a line.
- **Every line answers.** The outline gives a strong double pulse, inner lines a lighter tick, and a tone rises as your finger moves up the page.
- **Every part says its name.** Rest on one and you hear it: "Aortic arch."
- **Your voice does the rest.** "Zoom in on the beak." "What is a shoebill?" The app keeps answering while it is still drawing. There are no menus and no buttons to find.

**Why it needs F13 Espresso.** A photo is a grid of coloured dots. It has no line to follow, and it blurs when you zoom. Espresso draws native vector paths, so the curve on the screen is the edge under your finger, and it stays sharp at 3x and at 8x. Pixels are flat glass. Vectors have edges.

**What each partner does in the live app**

- **F13 Espresso** draws every picture as native SVG.
- **Gemini 3.8 Live** is the whole interface: it listens, runs six voice commands and answers questions during a render. **Gemini 4 Neon** writes the drawing prompt and ties each region of the drawing to its spoken name.
- **Gradium** speaks the name of the part under your moving finger.
- **Tavily** fetches live sources when you ask for a chart or anything current, so the drawing starts from real figures.
- **Aikido Security** tooling keeps it locked down: no key ever reaches the phone, every drawing passes a six-layer sanitizer on our server, and the build ships with 0 known dependency vulnerabilities and 0 leaked secrets.

**Try it with your eyes closed.** The [live web app](https://fingertip-geslr34juq-ey.a.run.app) and the [Android app](https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk) open straight onto a human heart. Put one finger on the screen and find the aorta. It works today, on an ordinary phone, with no special hardware. Vibration needs the phone; in a laptop browser you follow the lines by tone and voice.

Text became accessible decades ago. Pictures are next.

*Team Ship Happens — Florian Kohlhase and Marlon Kaulich, Big Berlin Hackathon 2026.*

---

## What each part is there for

Use this when a form field forces a cut, so no judging criterion drops out by accident.

| Part of the full text | Criterion it answers |
| --- | --- |
| "Picture a shoebill" opening | F13 Real Problem (30%): the jury feels the gap before we name it |
| The four bullets | F13 Creativity (70%): a new way to experience a picture, described by what the hand and ear get |
| "Why it needs F13 Espresso" | F13: the model is the reason the product works, a JPEG could not do it |
| Gemini line | Google DeepMind: two models, each with a job in the live path |
| Gradium line | Gradium: voice is the interface, not an add-on |
| Tavily line | Tavily: grounding where facts matter, stated at its real scope |
| Aikido line | Aikido: concrete controls and counts, details in `SECURITY.md` |
| "Try it with your eyes closed" | Proof it is real, plus the honest limit on vibration |

If the field allows only 150 words, keep the opening, the four bullets, the Espresso paragraph and the closing line.
