# Fingertip — 5-Minute Live Demo Concept (Two Devices)

> **Status:** Proposal. It restages the finals demo around a laptop plus one phone and would replace the staging in [`stage-5min-playbook.md`](./stage-5min-playbook.md). That file's judge Q&A answers still apply.
> **Target runtime:** `4:45`, with a hard decision point at `3:30`.
> **Checked against:** the code on `main` at `08338d3`, by reading it. Nothing here has been rehearsed yet; the rehearsal list at the end covers what still needs proof.

---

## The idea in four sentences

The audience closes their eyes and hears the name of something they cannot picture. Marlon shows the human heart on the laptop, then asks the app out loud to draw that unknown thing. A new drawing takes one to two minutes, and we fill that time with the strongest proof we have: a jury member, eyes covered, finds the parts of the heart on Flo's phone using vibration, tone and the spoken names. Then the new drawing arrives on the big screen and we explore it by voice.

The waiting time is the reason for the two devices. While the laptop is busy drawing, its screen shows only the loading stage, so it cannot show anything else. The phone opens straight onto the heart with no loading at all, which makes it the right thing to put in someone's hands during the wait.

---

## Who does what

| | Marlon | Flo |
| --- | --- | --- |
| Device | Laptop, Fingertip web app in a full-screen browser | Our own Android phone with the APK installed, open on the heart |
| Shown on | Projector | Not projected; Flo describes what happens |
| Sound out | Laptop to the venue PA | Phone speaker only, loud enough for the person holding it |
| Sound in | Headset microphone, laptop only | Phone microphone paused the whole time |
| Speaks to | The app | The room, on the venue microphone |

Four rules follow from how the app works:

1. **The headset only ever hears commands for the app.** The laptop microphone is always listening, so anything Marlon says to the room would be treated as a request. Marlon pauses it with `Alt+H` (`Option+H` on a Mac) whenever he is not talking to the app. The header reads `Mic paused` while it is off and `Live` when it is on.
2. **The phone microphone stays paused.** On the phone the voice session starts by itself and would react to the PA. Flo presses Volume Down once backstage and checks the header reads `Mic paused`.
3. **Only our own phone, and only one jury member.** No QR code, no link on screen, no invitation to the room.
4. **The phone is an Android phone running the APK, never an iPhone.** Browsers on iPhone and iPad cannot vibrate, so an iPhone gives tone and spoken names only and cannot carry the eyes-covered part. The laptop can be any current desktop browser.

A drawing made on the laptop does not appear on the phone. A new drawing exists only on the device that asked for it, so the phone keeps the heart for the whole demo and the fresh drawing is explored on the laptop. On the laptop there is no vibration, so the audience follows the fresh drawing by tone and spoken names.

---

## Run of show

| Time | What happens | Projector |
| --- | --- | --- |
| `0:00 – 0:40` | Act 1: eyes closed, the unknown word, the problem | Black or the heart |
| `0:40 – 1:15` | Act 2: the heart on the laptop | Heart |
| `1:15 – 1:35` | Act 3: Marlon asks for the new drawing and asks a question while it draws | Loading stage |
| `1:35 – 2:25` | Wait, part A: a jury member feels the heart on the phone | Loading stage |
| `2:25 – 2:50` | Wait, part B: what we built it with | Loading stage |
| `2:50 – 3:30` | Wait, parts C and D: only for as long as it is still drawing | Loading stage |
| about `55 s` | Act 4: the new drawing, explored by voice | New drawing |
| about `25 s` | Act 5: close | New drawing |

With a 60-second render the drawing is ready at `2:15`; we finish parts A and B, skip C and D, and end around `4:10`. With a 120-second render it is ready at `3:15`; we use part C and end around `4:40`. If nothing has arrived by `3:30`, we switch to the backup (see "If something goes wrong").

---

## Act 1 — Eyes closed (`0:00 – 0:40`, Flo)

Marlon's microphone is paused. Flo speaks slowly and leaves the pauses.

> "Close your eyes for a moment. All of you. Keep them closed."
>
> "Now picture a shoebill."
>
> *(three seconds of silence)*
>
> "Most of you now have a word and no picture. With your eyes open you would look it up in three seconds. If you are blind, the picture stays out of reach. Someone describes it to you in words, or a specialist builds a raised drawing by hand, and that takes weeks. Open your eyes. We built the three-second version, for fingers."

A wording note: we ask people to close their eyes, and we do not say "imagine you are blind". Ten seconds with closed eyes is not blindness, and jurors with an accessibility background tend to react badly to that comparison. "You have the word and no picture" makes the same point without it.

## Act 2 — The heart (`0:40 – 1:15`, Marlon drives, Flo talks)

The laptop shows the heart, which is the app's start screen. Marlon explores with the mouse held down, because the app only reacts to a mouse while the button is pressed.

1. Drag across the empty white area: complete silence.
2. Drag across the outer wall and two inner parts: a tap tone on every line, and the app speaks the name of each part, for example "Aortic arch".
3. `Alt+H` to switch the microphone on, then: **"Zoom in on the aortic arch."** The view jumps to three times the size. One short drag, then **"Zoom out."** `Alt+H` again.

> "This is Fingertip. Empty paper is silent. Every line makes a sound, and on a phone you also feel it as a vibration. Rest on a part and the app tells you what it is. You steer everything by voice."

## Act 3 — Ask for the new drawing (`1:15 – 1:35`, Marlon)

`Alt+H`, then:

> **"Draw a shoebill, the tall stork with the huge shoe-shaped beak."**

The app confirms and the loading stage appears. Straight away, a second question:

> **"While you draw: what is a shoebill?"**

The app answers in a sentence or two without restarting the drawing. Now the room knows the thing in words, which is exactly what a blind person had before. Marlon then pauses the microphone (`Alt+H`) and turns the laptop volume down to about a third. This matters: while it draws, the app says a short reassurance roughly every ten seconds, and at full volume that would talk over Flo.

> Flo: "It is drawing now. A new picture takes a minute or two. You just heard the app keep answering while it works. Let us use the time."

---

## The wait — four parts, used in order

### Part A — A jury member feels the heart (`50 s`, Flo)

Flo walks to the jury with the phone and a fresh sleep mask. Closed eyes are fine if the person prefers.

> "Would you help us? Cover your eyes. One finger on the screen. Slide slowly from the left edge to the right, and say 'now' when you feel something."

The juror reaches the outer wall of the heart: a strong double pulse and a tone.

> "That is the outer wall of a heart. Follow that edge with your finger. Now go inside it and stop. What did the phone say?"

The juror repeats the name they heard, for example "Right ventricle".

> Flo, to the room: "Eyes covered, never seen this app, and it took about fifteen seconds to find a chamber of the heart."

The phone stays with Flo's hand close to it. He takes it back before moving on.

### Part B — What it is built with (`25 s`, Marlon on a second room microphone if there is one, otherwise Flo)

> "Here is what is working right now. Gemini Live listens and steers the app. A second Gemini model writes the instructions for the drawing. F13 Espresso draws it as real lines instead of pixels, which is why every line can become an edge under a finger. Gradium speaks the name of the part you touch. And Aikido's tooling keeps it locked down: every drawing is cleaned on our server, and no key ever reaches the phone."

### Part C — Why lines and not pictures (`25 s`, only if it is still drawing)

> "A photo is a grid of coloured dots. There is no line in it to follow. Because our drawings are made of lines, the finger gets an edge, and you can zoom in three times and it stays sharp. The same engine draws a plant cell, a map of Berlin or a chart for a maths class."

### Part D — Back to the juror (`20 s`, only if it is still drawing)

> "One sentence: what did that feel like?"

Unscripted. Flo repeats the answer into the microphone so the room hears it.

---

## Act 4 — The new drawing (about `55 s`)

The loading stage disappears, a three-note chime plays and the drawing is on screen. Marlon turns the volume back up. The app should start describing the drawing by itself, a short overview using clock positions. If it stays quiet, Marlon presses `Alt+H` and says **"Describe it."** Then:

1. Mouse held down, drag along the outline and across two inner parts. The app names them.
2. With the microphone on: **"Zoom in on the beak."** One drag at three times the size. **"Zoom out."** Microphone off again.

> Flo: "Two minutes ago this picture did not exist. Nobody drew it, nobody embossed it, nobody labelled it."

If the drawing came early and there is time left, Flo asks the juror which part to zoom into and Marlon says it.

## Act 5 — Close (about `25 s`, Flo)

> "Text became accessible decades ago. Pictures did not. Fingertip makes any picture touchable, on the phone a blind student already owns, in the time it takes to ask for it. We are Team Ship Happens. Thank you."

---

## Choosing the unknown thing

Shoebill is the working choice. It has to pass these tests in rehearsal, and so does any replacement:

- Most people in the room do not know what it looks like.
- It is taller than it is wide, because every drawing is upright.
- One clear outline with a handful of inner parts worth naming.
- The speech recognition gets the word right. Adding a short description to the command ("the tall stork with the huge shoe-shaped beak") protects against a mishearing.

Alternates to try: theorbo (a lute with a very long neck) and axolotl. Generate each candidate three times, keep the one that gives a good drawing every time, and write down how long each render took.

---

## If something goes wrong

| Problem | What we do |
| --- | --- |
| No drawing by `3:30`, or the app reports an error | Marlon switches to a second browser window where the same subject was drawn at soundcheck. Flo says so: "This one is from our soundcheck an hour ago, same pipeline." Then Act 4 as written. |
| The app mishears the subject | Marlon repeats the full command with the description. If it has already started drawing the wrong thing, we go with it and say what happened. |
| The app starts answering Flo | Marlon's microphone was left on. `Alt+H`, check the header reads `Mic paused`. |
| No juror wants to do it | Flo covers his own eyes and does part A himself, describing what he feels. |
| Venue Wi-Fi fails | Laptop moves to a phone hotspot prepared in advance. The heart ships inside the phone app, so it still responds to touch without a connection; the spoken names normally need one. |

Setting up the backup window: at soundcheck, open a second window, draw the subject, and once it has arrived say "stop listening" so that window stops using the microphone. Do not reload it afterwards, because a drawing is kept in memory only. Start the voice session in the main window after that.

---

## Before we walk on

**Laptop**
- Browser full screen, notifications off, sleep off, sound out to the PA, headset chosen as the microphone and already permitted.
- Main window on the heart. Click the canvas once to start the voice session, let the greeting finish, then `Alt+H`. Header reads `Mic paused`.
- Backup window ready as described above.

**Phone**
- Android phone with the APK installed, not an iPhone and not the browser version.
- Do Not Disturb off, because it switches off the vibration motor. Media volume around two thirds.
- App open on the heart, Volume Down pressed once, header reads `Mic paused`.
- Screen timeout long enough for five minutes. Pin the app to the screen so a stray swipe cannot leave it.

**Props**
- A new sleep mask in its wrapper. Two room microphones if the venue has them.

## What rehearsal has to prove

1. A full generation on the laptop with the microphone paused for two minutes, and the voice session is still `Live` afterwards.
2. How loud the laptop should be during the wait so the reassurance lines stay in the background.
3. The headset does not pick up the PA badly enough to trigger the app while the microphone is on.
4. A person who has never used the app finds the heart's outer wall and one named part with covered eyes in under 30 seconds. Try it on three people.
5. Touch still works in the backup window after "stop listening".
6. Total runtime with a 60-second and a 120-second render.

## One decision still open

In this concept the juror feels the heart, which ships with the app, while the fresh drawing is explored on the laptop by sound. If we want the juror to feel the fresh drawing as well, the app needs a way to open a drawing on a second device. The server already stores every drawing; the app has no screen or link for opening one. That is a small feature, and worth building only if we have the time to rehearse it properly.
