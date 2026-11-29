<p align="center">
  <img src="./docs/brand/fingertip-h5-icon.png" width="128" height="128" alt="Fingertip app icon: pure white tile featuring a black tactile hand reaching toward a Signal Yellow contact orb and sonar arc." />
</p>

<h1 align="center">Fingertip</h1>

<p align="center"><b>Seeing by feeling.</b></p>

https://github.com/user-attachments/assets/00d92221-7bf5-4a62-b18d-9c94377cf73f

<p align="center">
  <sub>▶ 1:45 demo. Turn the sound on: it is a real session, one voice asking and the app answering.</sub>
</p>

<p align="center">
  <b>Blind people are usually told what the world looks like. With Fingertip they ask for any shape out loud and feel it under their own finger.</b><br />
  A tactile relief takes a specialist weeks to make. Fingertip draws one in a minute or two: you speak, and your fingertip glides along the real geometry of what you asked for, feeling raised contours, zooming in by voice and hearing each part named under your touch.<br />
  Built on native SVGs from <b>F13 Espresso</b>, with <b>Gemini 3.8 Live</b>, <b>Gemini 4 Neon</b>, <b>Gradium</b>, <b>Tavily</b> and <b>Aikido Security</b>.
</p>

<p align="center">
  <img alt="Core Partners: F13, Gemini, Gradium, Tavily, Aikido" src="https://img.shields.io/badge/Partners-F13%20%C2%B7%20Gemini%20%C2%B7%20Gradium%20%C2%B7%20Tavily%20%C2%B7%20Aikido-111111?style=flat-square" />
  <img alt="F13 Track: Visualize Anything" src="https://img.shields.io/badge/F13%20Track-Visualize%20Anything-FFCF22?style=flat-square" />
  <a href="./SECURITY.md"><img alt="Security: Aikido 0-Vuln Target" src="https://img.shields.io/badge/Security-Aikido%200--Vuln%20Target-555555?style=flat-square" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-555555?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://<redacted-cloud-run-url>"><img alt="Try Fingertip Live on Google Cloud Run" src="https://img.shields.io/badge/Try%20Fingertip%20Live-111111?style=for-the-badge" height="38" /></a>
</p>

<p align="center">
  <a href="https://<redacted-cloud-run-url>"><b>Live Web App</b></a> ·
  <a href="https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk"><b>Android APK (Pixel 11 Pro LRA)</b></a>
</p>

<p align="center">
  <sub>The live app is online for the hackathon jury, so they can try Fingertip and feel it for themselves. We will switch it off after the live demos.</sub>
</p>

<br />

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="./docs/images/app-heart-1x.png"><img src="./docs/images/app-heart-1x.png" width="100%" alt="Live Fingertip mobile screenshot showing the bundled anatomical Human Heart vector plate on pure white paper with a Signal Yellow bottom voice hairline." /></a>
      <p align="center"><sub><b>Anatomical Heart</b> · Ready on launch</sub></p>
    </td>
    <td width="33%" valign="top">
      <a href="./docs/images/app-eiffel-1x.png"><img src="./docs/images/app-eiffel-1x.png" width="100%" alt="Live Fingertip mobile screenshot showing a voice-requested upright F13 Espresso Eiffel Tower vector plate on pure white paper." /></a>
      <p align="center"><sub><b>Eiffel Tower</b> · Drawn by voice</sub></p>
    </td>
    <td width="33%" valign="top">
      <a href="./docs/images/app-guitar-1x.png"><img src="./docs/images/app-guitar-1x.png" width="100%" alt="Live Fingertip mobile screenshot showing a voice-requested upright F13 Espresso Acoustic Guitar vector plate on pure white paper." /></a>
      <p align="center"><sub><b>Acoustic Guitar</b> · Drawn by voice</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <sub>Unedited mobile screenshots from the shipped app — pure <code>#FFFFFF</code> tactile paper, zero menus, and an always-on <code>4px</code> voice hairline.</sub>
</p>

<p align="center">
  <a href="#a-new-way-to-experience-the-visual-world">Why It Matters</a> ·
  <a href="#features">Features</a> ·
  <a href="#who-its-for">Who it's for</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#under-the-hood">Under the hood</a> ·
  <a href="#security">Security</a> ·
  <a href="#what-comes-next">What comes next</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#resources">Resources</a> ·
  <a href="#aikido-security-report">Aikido report</a>
</p>

<br />

<table>
  <tr>
    <td width="25%" valign="top">
      <p><b>Weeks to minutes</b></p>
      Instead of waiting weeks for someone to emboss a physical relief, ask aloud for anything you wish to know and feel it in a minute or two.
    </td>
    <td width="25%" valign="top">
      <p><b>More than outer lines</b></p>
      Silent background, unmistakable outer silhouettes, finer interior contours, and vertical pitch cues make real spatial proportions come alive under your finger.
    </td>
    <td width="25%" valign="top">
      <p><b>Touch meets voice</b></p>
      Glide across any element and <b>Gradium</b> names it instantly while <b>Gemini 3.8 Live</b> lets you steer, ask questions, and zoom in hands-free.
    </td>
    <td width="25%" valign="top">
      <p><b>Why native SVG + Aikido</b></p>
      <b>Gemini 4 Neon</b> prompts <b>F13 Espresso</b> into true, infinitely zoomable vector paths — hardened end-to-end by <b>Aikido Security</b>.
    </td>
  </tr>
</table>

<br />

## A New Way to Experience the Visual World

For blind and visually impaired people, the visual world has always arrived second-hand. Screen readers unlocked text decades ago, yet when someone wanted to understand the arch of the Eiffel Tower, the chambers of a human heart, or how the bridge and strings sit across an acoustic guitar, they could only listen to another person describe it in words — or wait weeks for an accessibility lab to emboss a single physical swell-paper relief.

<p align="center">
  <a href="./docs/pitch/slide-01-today-1080p.png"><img src="./docs/pitch/slide-01-today-1080p.png" width="100%" alt="16:9 F13 Precision Graphics presentation slide titled Text arrived decades ago. Pictures still arrive second-hand, showing the three current options for 43M blind and 2.2B visually impaired people — screen readers (words only, zero 2D geometry), refreshable Braille displays ($8k to $15k for rare graphic pin tablets), and physical swell paper (weeks to wait, $5,000 to $6,000 per STEM book) — illustrated as native F13 Espresso SVGs." /></a>
</p>

<p align="center">
  <sub>How blind people experience visual information today — 16:9 stage slide (<a href="./docs/pitch/slide-01-today-1080p.png">1080p PNG</a> · <a href="./docs/pitch/slide-01-today-4k.png">4K PNG</a> · <a href="./docs/pitch/slide-01-today.html">HTML slide</a>; native F13 Espresso SVGs).</sub>
</p>

**Fingertip opens up a completely different experience.** Simply speak what you are curious about to the phone already in your hand. In a minute or two, flat glass becomes silent tactile paper you can explore yourself:

- **It truly *feels* different — far beyond tracing an outline.** Empty space stays completely quiet so form emerges out of stillness. Bold outer walls answer with crisp, unmistakable haptic ridges, finer interior geometry softens into subtle inner cues, and a gentle pitch sweep shifts with height as your finger moves — letting you sense curve, balance, and proportion with your own hand.
- **Every element speaks right under your finger.** Move across the aortic arch, the summit spire, or a guitar's sound hole, and **Gradium** immediately speaks what you are touching — fusing physical movement and spoken meaning into one clear mental image.
- **Steer everything by voice, even zooming in.** Talk naturally to **Gemini 3.8 Live** to request any new illustration, say *"Zoom in on the aortic arch"* to inspect intricate details up close, ask questions about what you are feeling, or pause anytime — with no menus or clutter fighting screen readers (on the web, a single bottom tap unlocks browser audio and the microphone first).

None of this is possible on flat pixel images, which are silent grids that blur the moment you zoom and carry no knowledge of where one structure ends and another begins. Because **Gemini 4 Neon** works invisibly in the background to guide **F13 Espresso**'s native SVG model and bind every region to spoken anatomy, every plate is living vector geometry — crisp at `1x`, `3x`, or `8x` magnification, and secured end-to-end by **Aikido Security**.

<p align="center">
  <a href="./docs/pitch/stage-infographic-4k.png"><img src="./docs/pitch/stage-infographic-1080p.png" width="100%" alt="16:9 F13 Precision Graphics stage infographic comparing how blind people experience visual information today — screen readers, refreshable Braille displays, and physical swell-paper reliefs illustrated with F13 Espresso SVGs — alongside four unedited Fingertip app screenshots (Eiffel Tower 1x, Human Heart 1x, Aortic Arch 3x voice zoom, and Acoustic Guitar 1x), flat pixel versus native SVG geometry, and the live Gemini 3.8 Live, Gemini 4 Neon, F13 Espresso, Gradium, and Aikido Security pipeline." /></a>
</p>

<p align="center">
  <sub>16:9 stage infographic in F13 design style — click for <a href="./docs/pitch/stage-infographic-4k.png">4K PNG</a> or open the interactive full-screen <a href="./docs/pitch/stage-infographic.html">HTML slide</a> (illustrations generated as native SVGs with F13 Espresso).</sub>
</p>

<br />

## Features

Every screenshot below is captured directly from the live Fingertip app.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="./docs/images/app-generating-eiffel.png"><img src="./docs/images/app-generating-eiffel.png" width="100%" alt="Live Fingertip generating screen displaying Drawing status, five bouncy grey and Signal Yellow dots, and Drafting Eiffel Tower on pure white paper." /></a>
      <h3>Just talk — generate anything on demand</h3>
      Ask aloud for any landmark, anatomy diagram, or everyday object: <i>"Draw the Eiffel Tower"</i> or <i>"Draw an acoustic guitar."</i> Behind the scenes, <b>Gemini 4 Neon</b> crafts a touch-optimized prompt for <b>F13 Espresso</b> to draft an upright 9:16 native SVG, while <b>Gemini 3.8 Live</b> shares calm spoken updates until the shape is ready under your hand.
    </td>
    <td width="50%" valign="top">
      <a href="./docs/images/app-heart-3x.png"><img src="./docs/images/app-heart-3x.png" width="100%" alt="Live Fingertip screenshot zoomed 3x into the Human Heart aortic arch showing thick magnified vessel lines and a Signal Yellow fingertip contact dot." /></a>
      <h3>Zoom in by voice or pinch — never blurry</h3>
      Say <i>"Zoom in on the aortic arch"</i> to jump straight to <code>3x</code> on any named part, or pinch smoothly up to <code>8x</code>. Because plates are true vector paths rather than pixels, haptic ridges and touch boundaries remain razor-sharp at any magnification.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="./docs/images/app-eiffel-3x.png"><img src="./docs/images/app-eiffel-3x.png" width="100%" alt="Live Fingertip screenshot zoomed 3x into the Eiffel Tower antenna spire and summit observation deck with a Signal Yellow fingertip touch indicator." /></a>
      <h3>Feel silhouette, depth, and detail</h3>
      Blank paper stays 100% quiet so the shape leaps out the moment your finger meets an edge. Outer boundaries fire high-impact haptic pulses while interior latticework and landmarks respond with lighter ticks and vertical pitch feedback so you can follow a tower spire from base to tip.
    </td>
    <td width="50%" valign="top">
      <a href="./docs/images/app-guitar-3x.png"><img src="./docs/images/app-guitar-3x.png" width="100%" alt="Live Fingertip screenshot zoomed 3x into the Acoustic Guitar sound hole, rosette rings, pickguard edge, and bridge with a Signal Yellow fingertip contact dot." /></a>
      <h3>Instant voice labels under your fingertip</h3>
      Glide over the sound hole, rosette, or bridge and <b>Gradium</b> names each element on contact while muting Gemini's mic so the two voices never collide. Steer the whole app eyes-closed — describe the plate, zoom back out, pause listening, or close the app — with Android TalkBack direct-touch built in.
    </td>
  </tr>
</table>

<br />

## Who it's for

Fingertip is built blind-first, and it stays that way. But the thing it does — turning any picture into a shape you can feel and question on the phone you already own — matters to far more people than its first users.

| Who | Why it matters to them | What they would do with it |
| --- | --- | --- |
| **Blind and low-vision people** | At least 2.2 billion people live with a vision impairment, most of them over 50. A tactile graphic today means a specialist, special paper and a wait. | Ask for anything they are curious about and explore it alone, at home, in a minute or two. |
| **Schools, teachers and universities** | Many blind pupils learn in mainstream classrooms next to sighted classmates, and a single transcribed STEM textbook can cost $5,000–$6,000 and take a semester to arrive. | Say *"draw the human heart"* in the middle of a lesson, so a blind pupil explores the same figure at the same moment as the rest of the class. |
| **Government and the public sector** | Public bodies in the EU must already make their websites and apps accessible (Directive (EU) 2016/2102, BITV 2.0 in Germany), and the UN CRPD commits states to equal access to information. A line of alt text meets the letter of that duty for a map or a chart, but not the point of it. | Make what they publish feelable: station and building floor plans, district and election maps, statistics charts, evacuation routes, forms and signage. |
| **Publishers** | The European Accessibility Act has applied to new e-books since June 2025, with a transition period for existing offerings until 2030. Dense figures are the expensive part of compliance. | Convert textbook figures into touch-explorable vectors at a cost per figure rather than per specialist-week. |
| **Museums and cultural sites** | Most of a collection sits behind glass, and a physical tactile station covers one object at a time. | Offer any painting, building or artifact as a tactile plate on the visitor's own phone, with no hardware to install or maintain. |
| **Transit, hospitals and venues** | Printed tactile maps go out of date the moment a layout changes. | Let people learn a station, campus or clinic layout by touch before they travel there. |
| **Sighted and neurodivergent learners** | What is built for blind users often helps everyone — the curb-cut effect. Touch and sound can make a figure stick where a flat picture does not. | Trace a shape with a finger while a voice explains it, instead of only looking at it. |

Sources and the full evidence base — demographics, legal scope, competitor pricing and peer-reviewed blind-HCI studies — are in [Market, HCI and Research](./docs/MARKET-HCI-AND-RESEARCH.md).

<br />

## Architecture

Clients never hold API keys. Conversational voice connects directly to **Gemini 3.8 Live** via single-use server-locked tokens, and touch narration connects directly to **Gradium** via short-lived WebSocket tokens (with a server-side REST WAV fallback). **Gemini 4 Neon**, **F13 Espresso**, **Tavily**, token minting, and our **saxes** SVG sanitizer run inside our Aikido-hardened Hono proxy on Google Cloud Run.

```mermaid
flowchart LR
    U["Blind or Low-Vision<br/>Explorer"] --> APP["Fingertip App<br/>Web &amp; Android APK"]

    APP <-->|"Ephemeral WSS Token"| LIVE["Gemini 3.8 Live<br/>Voice &amp; App Control"]
    APP <-->|"Short-Lived WSS Token<br/>(Touch Element Voice)"| GRA["Gradium TTS"]
    APP <-->|"HTTPS / SSE"| API["Hono API Proxy<br/>Cloud Run · europe-west3"]

    subgraph SEC["Server-Side Security Boundary (Aikido-Hardened)"]
        API
        SAN["6-Layer saxes SVG Sanitizer<br/>&amp; SQLite Store"]
    end

    API -->|"Background Prompting<br/>&amp; Region Binding"| NEON["Gemini 4 Neon"]
    API -->|"9:16 Native SVG"| F13["F13 Espresso"]
    F13 --> SAN --> API
    API <-->|"Token Mint &amp; REST WAV Fallback"| GRA
    API -->|"Live Fact Grounding"| TAV["Tavily"]
```

| Partner | Role in Fingertip |
| --- | --- |
| **F13 Espresso** | Generates native upright 9:16 raised-line SVGs (`labels: false`) with bold outer silhouettes and crisp interior geometry that flat pixel generators cannot deliver. |
| **Google DeepMind** | **`gemini-3.8-live`** powers natural English dialogue and 6 non-blocking voice commands (draw, zoom in, zoom out, describe, stop, close); **`gemini-4-neon`** runs silently in the background to prompt F13 Espresso and bind geometric regions to spoken descriptions. Engineered end-to-end with **Gemini 4 Neon** in **Google Antigravity**. |
| **Gradium** | Low-latency English touch voice (`api.gradium.ai`) names and explains elements directly beneath your moving finger via short-lived WebSocket tokens and REST WAV fallback. |
| **Tavily** | Grounds data- and time-sensitive requests (charts, statistics, current figures) in live web context before **Gemini 4 Neon** writes the F13 Espresso prompt. Optional: without a key the step is skipped and the drawing still completes. |
| **Aikido Security** | Keeps every secret off the client, sanitizes every upstream SVG through a 6-layer `saxes` XML allowlist, enforces SSRF/CSP guards, and protects the supply chain via **Aikido Safe Chain**, **OSV-Scanner**, and `gitleaks`. |

<br />

## Under the hood

- **120Hz tactile physics & Pixel 11 Pro LRA:** Zero-rerender pointer tracking (`TactileSessionController`), Weber-Fechner proximity gradients, native Android `USAGE_ACCESSIBILITY` LRA pulses (unattenuated by ringer mute), and `TalkBackBridgePlugin` hover passthrough.
- **Dual-voice anti-echo:** Bidirectional mic gating keeps **Gemini 3.8 Live** and **Gradium** touch descriptions cleanly separated so neither voice ever echoes into or cuts off the other.
- **Cloud Run & rolling Android APK:** Deployed on Google Cloud Run (`europe-west3`) in a digest-pinned non-root Alpine container, paired with automated `apk-latest` GitHub Release builds.

## Security

Fingertip targets Aikido Security's **Most Secure Build** track — see [SECURITY.md](./SECURITY.md) for the complete threat model.

- **Zero client secrets:** `ESPRESSO_API_KEY`, `ESPRESSO_BASE_URL`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, and `JUDGE_PASSCODE` stay strictly server-side; CI verifies none of the partner key or stage secret identifiers appear in `apps/web/dist`.
- **6-layer SVG sanitization:** Every generated vector passes a streaming `saxes` XML allowlist re-serializer on the server and mounts via `DOMParser('image/svg+xml')` on the client (zero `dangerouslySetInnerHTML`).
- **Network & prompt boundaries:** Exact-host SSRF guards, strict CSP/HSTS/CORS, split rate limiters, and `<untrusted_data>` isolation against prompt injection.
- **Verified gates:** `0` TypeScript errors, `0` ESLint security warnings, `0` `npm audit` vulnerabilities, `0` `gitleaks` leaks, and SHA-40 pinned GitHub Actions with **Aikido Safe Chain** and **OSV-Scanner**.

## What comes next

The first version of Fingertip was built in a single day at the Big Berlin Hackathon. Today it does one thing well: you ask in English for an object, landmark or anatomy figure, and explore the result with one finger on Android or the web. Everything below is the road from there, in the order we would take it.

| Horizon | Step | Why |
| --- | --- | --- |
| **First** | Structured testing with blind and low-vision people, together with blind schools and associations | The haptics follow published blind-HCI research. Sustained use by the people it is for is what tells us what to change. |
| **First** | German and further languages for voice and touch labels | Voice is English-only today, while F13 Espresso can already label drawings in dozens of languages. |
| **First** | iPhone release with Core Haptics | The Capacitor iOS project and Swift haptics plugin are in the repo; only the Android APK ships. |
| **Then** | Photo to plate: point the camera at a textbook page, a sign or a child's drawing | Today every plate starts from a spoken request. The world people want to feel is mostly already in front of them. |
| **Then** | A shared library of plates and tactile postcards | The server can already publish and list plates; the app does not show them yet. |
| **Then** | Export to swell paper and 3D print | A plate you felt on glass becomes a physical relief a school can hand out. |
| **Then** | Maps and charts from real data | Floor plans, transit maps and live statistics are what public bodies and venues need most. |
| **Later** | An API for publishers, public bodies and museums to convert figures in bulk | Turns one person's tool into accessibility infrastructure. |
| **Later** | Refreshable tactile displays as a second output | The same vector plates could drive the pin-matrix devices some schools already own. |
| **Later** | Classroom mode, where a teacher guides several phones through one plate | A teacher can bring every pupil to the same part of a figure at once. |

## Get started

The hosted app and the APK both use our Cloud Run server, which runs on our own partner API credits. It stays online for the jury during judging and will be switched off after the live demos. After that, voice and new drawings need a local server with your own keys; the demo video and the source stay available.

Vibration needs an Android phone: the APK uses the native haptics motor, and Chrome on Android falls back to basic web vibration. Laptop browsers and every browser on iPhone or iPad cannot vibrate, so there a drawing is explored by tone and spoken names only.

Try the live app at [<redacted-cloud-run-url>](https://<redacted-cloud-run-url>), install the [Android APK (`apk-latest`)](https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk), or run locally on Node `26` LTS:

```sh
git clone https://github.com/marlonka/fingertip.git
cd fingertip
git config core.hooksPath .githooks
npm ci
install -m 600 .env.example .env   # add ESPRESSO_BASE_URL, ESPRESSO_API_KEY, GEMINI_API_KEY, GRADIUM_API_KEY, TAVILY_API_KEY
./scripts/check-env.sh --strict && npm run verify
npm run dev                        # API on :3000, Web SPA on :5173
```

<details>
<summary><b>Environment variables (<code>.env.example</code>)</b></summary>

| Variable | Required | Purpose |
| --- | :---: | --- |
| `ESPRESSO_BASE_URL` | Yes | Private F13 Espresso OpenAI-compatible endpoint (never committed) |
| `ESPRESSO_API_KEY` | Yes | Server-side credential for F13 Espresso vector generation |
| `GEMINI_API_KEY` | Yes | Server-side key for `gemini-3.8-live` tokens and `gemini-4-neon` |
| `GRADIUM_API_KEY` | Yes | Server-side `x-api-key` for `api.gradium.ai` touch narration |
| `TAVILY_API_KEY` | Optional | Server-side key for Tavily fact grounding of chart and current-data drawing prompts; without it grounding is skipped (`check-env.sh --strict` still expects it) |
| `APP_ORIGIN` | Prod | Primary CORS allowlist (`http://localhost:3000` locally) |
| `DB_PATH` | Optional | SQLite path (defaults to `./data/fingertip.sqlite`) |
| `JUDGE_PASSCODE` | Optional | Server-side lockdown passcode gating billable AI and voice routes (at least 12 characters in production) |
| `VITE_API_BASE_URL` | APK only | Sole public client-side `VITE_*` var pointing native APK builds to Cloud Run |

</details>

## Resources

Tech stack, partner APIs, and tools used to build Fingertip:

| Area | Resources |
| --- | --- |
| **Partner APIs** | **F13 Espresso** (native SVG generation) · **Google DeepMind** `gemini-3.8-live` and `gemini-4-neon` via `@google/genai` · **Gradium** realtime voice · **Tavily** fact grounding |
| **Client** | React `19`, Vite `8`, Tailwind `4`, Zustand, wouter, rbush, and Capacitor `8` (Android APK and iOS) with native Kotlin and Swift haptics plugins |
| **Server** | Node `26` LTS, Hono `4`, Zod `4`, `saxes`, built-in `node:sqlite`, `ws`, and pino |
| **Language & tooling** | Lean TypeScript `7` monorepo (npm workspaces) with only 15 production dependencies and zero native C++ addons; ESLint `9`, Vitest `5`, and Playwright |
| **Security** | **Aikido Security**, **Aikido Safe Chain**, **OSV-Scanner**, `gitleaks`, and SHA-40 pinned GitHub Actions |
| **Hosting & delivery** | Google Cloud Run (`europe-west3`), Docker, and GitHub Actions with rolling `apk-latest` releases |
| **AI development tools** | **Google Antigravity** with **Gemini 4 Neon** for end-to-end engineering; **Claude Mythos 5.2 / Fable 5.2** for the final security checks and code improvements, and for the HTML-based edit of our showcase video, which we recorded in the Fingertip mobile app on a smartphone |
| **Documentation** | [Security Policy](./SECURITY.md) · [Gemini Model Registry](./GEMINI_MODELS.md) · [API Reference](./docs/API-REFERENCE.md) · [Architecture & Packages](./docs/ARCHITECTURE-AND-PACKAGES.md) · [Code Knowledge Graph](./docs/knowledge-graph/MAP.md) |

---

## Team & License

Built in Berlin by **Team Ship Happens** — **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) and **Marlon Kaulich** ([@marlonka](https://github.com/marlonka)) — at the **Big Berlin Hackathon 2026** (TECH EUROPE).

Released under the [MIT License](./LICENSE).

---

## Aikido Security Report

Final Aikido scan of `main` on 29 November 2026: **0 open issues**. The scan covers dependencies, exposed secrets, SAST, infrastructure as code, licenses and malware, plus Aikido's AI code analysis. The first scan of this repository listed 15.

<p align="center">
  <a href="./docs/images/aikido-security-report.png"><img src="./docs/images/aikido-security-report.png" width="100%" alt="Aikido repository page for fingertip on branch main. The issue counter reads 0 issues, the last scan finished 2 minutes earlier, 17 issues solved today, the type filter is set to all types, and the issue table says No Issues found." /></a>
</p>

How the list reached zero:

- **Fixed in code:** a committed Gradle lockfile ([#9](https://github.com/marlonka/fingertip/pull/9)), signing secrets and APK publishing restricted to `main` with stricter secret scanning ([#11](https://github.com/marlonka/fingertip/pull/11)), signed and expiring judge cookies ([#12](https://github.com/marlonka/fingertip/pull/12)), storage, upload and voice concurrency limits ([#13](https://github.com/marlonka/fingertip/pull/13)), throttled stage logins ([#14](https://github.com/marlonka/fingertip/pull/14)), unguessable plate links ([#16](https://github.com/marlonka/fingertip/pull/16)), a minimum judge passcode length ([#17](https://github.com/marlonka/fingertip/pull/17)), hidden SVG content kept away from touch and audio ([#18](https://github.com/marlonka/fingertip/pull/18)), and a blank app-switcher snapshot on iOS ([#19](https://github.com/marlonka/fingertip/pull/19)).
- **Accepted and ignored in Aikido with a written reason:** these are design decisions that remain in the code.
  - The demo is public and account-free. Generation and voice routes are open behind rate, concurrency and storage limits, and `JUDGE_PASSCODE` is an optional lockdown switch.
  - Plates have no owner, so an unlisted plate is protected by its 16-hex random link.
  - The rolling `apk-latest` build is debug-signed with a SHA-256 integrity checksum. No release keystore is configured.
  - WebSocket capacity limits are global rather than per IP because a venue audience shares one address, and rate-limit state lives in the single pinned instance.
- **Closed as not applicable:** findings on code that had already been deleted, and one false positive (the Android launcher activity has to be exported).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/fingertip-h5-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/brand/fingertip-h5-mark-light.svg" />
    <img src="./docs/brand/fingertip-h5-mark-light.svg" width="28" height="28" alt="" />
  </picture>
</p>
