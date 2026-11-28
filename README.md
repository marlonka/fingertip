# Fingertip

**Feel diagrams, images, and maps with your fingertips.**

*Interactive tactile vector graphics, distinct haptic textures, and real-time voice guidance that help blind and visually impaired people explore visual information independently.*

Built by **Team Ship Happens** for the **Big Berlin Hackathon 2026** (TECH EUROPE) — **F13 Track Challenge**.

---

## The Problem

Blind and visually impaired students often wait **weeks** for specialists to hand-craft a tactile version of a single textbook diagram, anatomical chart, or map. Visual knowledge — from biology and physics to everyday spatial navigation — remains locked behind static pixels that screen readers can only summarize in a sentence or two.

## Our Solution

With **Fingertip**, a blind or visually impaired person simply **points their phone camera at any figure** or **asks aloud for any topic** (e.g., *"Show me the human heart"* or *"Map of Berlin landmarks"*):

1. **Instant Semantic Vectorization (F13)** — F13's native vector model (Espresso) redraws spoken prompts or uploaded camera reference photos (`PNG`/`JPEG`/`WebP` `<= 5 MB`) as clean, simplified, labeled SVGs with distinct geometric regions.
2. **Explore by Touch (Haptics)** — As the user drags a fingertip across the screen, the phone vibrates crisply on region boundaries, renders distinct haptic textures per region, and guides spatial orientation.
3. **Real-Time Voice Narration (Gradium)** — A responsive voice immediately names and explains what lies right under the finger (*"Left ventricle — pumps oxygenated blood to the body"*), while listening for follow-up voice questions.
4. **Swell-Paper Tactile Export** — The exact same clean vectors export directly to high-contrast, swell-paper-ready (microcapsule tactile) sheets for physical printing in schools and universities.

### Why Native Vector Graphics Are Essential

You cannot build tactile exploration on top of a JPEG or PNG. A raster image has no concept of where the left ventricle ends and the aorta begins. **Native vector generation is the breakthrough**: real paths, crisp contours, and named regions allow Fingertip to trigger precise edge haptics, region-specific vibration patterns, and contextual spoken explanations — all from a single clean SVG.

> **Live Demo Beat:** A blindfolded judge places their fingertip on the screen, traces the contours of a generated human heart, feels the boundary into the aorta, hears *"Aorta — carries oxygen-rich blood from the left ventricle to the rest of the body"*, and correctly identifies the anatomy by touch and sound alone.

---

## Architecture Overview

```mermaid
flowchart LR
    U["User (Touch + Voice + Camera)"] --> UI["Fingertip Mobile Web App\n(Haptic Engine + Sanitized SVG Canvas)"]
    UI <--> API["Backend API Proxy\n(Zero Client Secrets + SVG Sanitizer)"]

    API --> GEM["Google DeepMind Gemini\n(Camera Figure Analysis & Region Q&A)"]
    API --> TAV["Tavily\n(Live Factual Grounding)"]
    API --> F13["F13 Vector Model (Espresso)\n(Native Labeled SVG Generation)"]
    API <--> GRA["Gradium Realtime Voice\n(Low-Latency STT & TTS Narration)"]

    F13 --> EXP["Swell-Paper Tactile PDF / SVG Export"]
```

---

## Partner Technologies

Built to satisfy the Big Berlin Hackathon multi-partner stack and track goals:

| Partner | Role in Fingertip |
| --- | --- |
| **F13 (Espresso)** | Core native SVG generator producing clean, labeled drawings (from words or base64 reference images `<= 5 MB`), textbook diagrams, charts, and maps with 55-language labels and optional pixel-aligned `photo: true` PNG overlays (configured server-side via `ESPRESSO_BASE_URL`). |
| **Gradium** | Real-time speech-to-text (hands-free commands) and ultra-low-latency text-to-speech narration anchored to the user's fingertip. |
| **Google DeepMind Gemini** | Multimodal understanding in the live core path: interprets camera photos of textbook figures, drafts tactile-optimized prompts, and generates concise region-by-region explanations. |
| **Tavily** | Real-time web search and factual grounding for up-to-date diagrams, geographic maps, and accurate educational annotations. |
| **Aikido Security** | Automated SAST, secret scanning, and dependency security auditing to maintain a zero-vulnerability build. |

---

## Security & Privacy by Design

Fingertip is engineered from commit one to pass **Aikido Security** checks:

- **Server-side API proxy only** — All partner API keys live exclusively in server environment variables (never bundled into client code).
- **Strict SVG sanitization** — Generated SVGs are sanitized against scripts, inline event handlers, and external links before rendering.
- **No committed secrets** — Comprehensive `.gitignore` and `.env.example` templates keep credentials out of Git history.

See [SECURITY.md](./SECURITY.md) for our full security policy and vulnerability reporting process.

---

## Project Status

**Active Hackathon Build (Nov 28–29, 2026)** — Repository initialized with project architecture, documentation, and security baseline. Application implementation, interactive haptic SVG explorer, Gradium voice pipeline, and swell-paper exporter are actively under construction during the sprint.

---

## Local Setup

> Setup instructions will expand as the backend and frontend modules land during the hackathon.

1. **Clone the repository**
   ```bash
   git clone https://github.com/marlonka/fingertip.git
   cd fingertip
   ```
2. **Activate local secret-scanning Git hooks**
   ```bash
   git config core.hooksPath .githooks
   ```
3. **Configure environment variables (owner-only permissions)**
   ```bash
   install -m 600 .env.example .env
   ```
   Fill in your local API keys inside `.env` (never commit `.env`), then verify hygiene:
   ```bash
   ./scripts/check-env.sh --strict
   ```

---

## Team — Ship Happens

- **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) — Captain
- **Marlon Kaulich** ([@marlonka](https://github.com/marlonka))

Built in Berlin at the **Big Berlin Hackathon** (TECH EUROPE, Nov 28–29, 2026).

---

## License

Released under the [MIT License](./LICENSE).
