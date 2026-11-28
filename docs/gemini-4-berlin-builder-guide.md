# Build with Gemini 4: Berlin builder guide

> Official Google DeepMind builder guide for Big Berlin Hack teams (November 2026).

This gives Big Berlin Hack teams the complete November 2026 model dictionary, 15-minute terminal setup and five copy-pasteable API patterns. Our stack pairs Gemini 4 Carbon, Neon and Hydrogen with the Decisions API. Antigravity Managed Agents also execute code inside Google-hosted or self-hosted sandboxes.

## How to choose between Carbon, Neon, Hydrogen and Decision 1

Gemini 4 Carbon, Gemini 4 Neon and Gemini 4 Hydrogen share one unified 1 million token context window and built-in tools. All three support long-decode generation up to 1 million tokens. Gemini Decision 1 runs on the dedicated Decisions API to score bounded choices and rubrics in 150 to 250 milliseconds without output tokens.

The table below compares these four core models. Context limits are in tokens, and paid-tier prices are in US dollars per 1 million input and output tokens, including thinking tokens.

| Model | Thinking and context | Role and price |
| --- | --- | --- |
| Gemini 4 Carbon | 3 levels (medium default), 1M shared tokens | Deepest reasoning for architecture, proofs and security ($2 in, $10 out promotional; paid tier) |
| Gemini 4 Neon | 4 levels (high default), 1M shared tokens | Fast frontier coding, refactoring, analysis and science ($3 in, $15 out; paid tier) |
| Gemini 4 Hydrogen | 4 levels (high default), 1M shared tokens | Fast daily coding, apps and subagents (free tier, or $1.50 in, $7.50 out) |
| Gemini Decision 1 | Single pass, 262,144 input tokens, 0 output | Calibrated yes-or-no, choice and rubric routing (free in AI Studio, $0.10 in paid) |

Gemini 4 Carbon promotional pricing runs through 30 November 2026 and moves to $4 input and $20 output on 1 December 2026. Gemini 4 Argon also remains active on the paid tier with three thinking levels and the same request schema.

Most winning teams combine two or three models in one loop. Gemini Decision 1 gates inputs in milliseconds, Gemini 4 Neon or Carbon handles complex reasoning, and Gemini 4 Hydrogen runs parallel subagent tasks. See the model selection guide for side-by-side benchmarks and multi-model patterns.

## Complete model and agent toolkit

Beyond the core reasoning and decision models, the Gemini API includes managed agents, live voice and camera streaming, speech, images, video, music and open models. Match each component in the table below to the specific job in your build.

| Job in app | Model or agent | When to use |
| --- | --- | --- |
| Deepest frontier reasoning | Gemini 4 Carbon | Hardest long-horizon architecture, root-cause isolation, formal math or science proofs and security audits |
| Fast frontier completion | Gemini 4 Neon | Complex multi-file refactoring, analytical synthesis, charts, spreadsheets and science while users wait |
| Fast daily workhorse | Gemini 4 Hydrogen | Everyday coding, interactive web apps, agentic video inspection and parallel worker subagents |
| Calibrated routing and scoring | Gemini Decision 1 | Evaluates 1 to 1,000 yes-or-no, choice or rubric questions with zero output tokens |
| Autonomous Linux sandboxes | Antigravity Managed Agent | Runs Hydrogen by default (or Neon and Carbon) inside Google-hosted or self-hosted sandboxes |
| Lightweight high-speed text | Gemini 3.5 Flash-Lite | Sub-second text generation at $0.30 input and $2.50 output per 1M tokens |
| Cited background research | Deep Research agent | Asynchronous multi-step web and literature sweeps that return structured, cited reports |
| Live camera and voice | Gemini 3.8 Live | Two-way low-latency voice and video over WebSockets with interruptions and non-blocking tools |
| Transcription and translation | Gemini 3.5 Transcribe and Live Translate | Streaming captions, speaker-labeled audio transcription and continuous speech translation across 70+ languages |
| Expressive speech synthesis | Gemini 3.8 Flash TTS | Studio speech in 130 languages with voice design, voice replication and multi-speaker dialogue |
| 4K images and UI assets | Nano Banana 2.1 | Generates and edits characters, UI sprites, typography and 4K textures from reference images |
| Video with sound | Gemini Omni 1.2 Flash | Generates 3 to 15 second clips with synchronized audio (uploaded video editing unavailable in Europe) |
| Songs and audio loops | Lyria 3.5 | Full 44.1 kHz stereo songs with vocals, or 30-second instrumental game loops |
| Local or private open models | Gemma 4 | Apache 2.0 open-weight models for the Interactions API or private local execution |

Copy the Python configuration below into your project so your team has the verified model identifiers and both clients ready from minute one. Current versions of the Google GenAI Python and JavaScript libraries use the stable API for model calls and the beta API for Managed Agents and Decisions.

```python
from google import genai

MODEL_IDS = {
    # Gemini 4 reasoning and coding models (1M unified context + long decode)
    "frontier_deep": "gemini-4-carbon",
    "frontier_fast": "gemini-4-neon",
    "fast_workhorse": "gemini-4-hydrogen",
    "frontier_argon": "gemini-4-argon",
    "text_fast_lite": "gemini-3.5-flash-lite",
    # Calibrated multimodal routing, gating, and rubric scoring (v1beta)
    "decisions": "gemini-decision-1",
    # Managed agents (v1beta)
    "antigravity_agent": "antigravity-preview-09-2026",
    "deep_research": "deep-research-preview-04-2026",
    "deep_research_max": "deep-research-max-preview-04-2026",
    # Live voice, camera, transcription, translation, and speech
    "live_voice_vision": "gemini-3.8-live",
    "live_extended_thinking": "gemini-3.8-live-extended-thinking",
    "transcribe_batch": "gemini-3.5-transcribe",
    "transcribe_live": "gemini-3.5-transcribe-live",
    "live_translate": "gemini-3.5-live-translate-preview",
    "tts_studio": "gemini-3.8-flash-tts",
    "tts_fast": "gemini-3.8-flash-lite-tts",
    # Native images, video with audio, music, and multimodal embeddings
    "image_default": "gemini-nano-banana-2.1",
    "image_pro": "gemini-3-pro-image",
    "image_fast": "gemini-3.1-flash-lite-image",
    "video_audio": "gemini-omni-1.2-flash",
    "music_song": "lyria-3.5",
    "music_loop": "lyria-3-clip-preview",
    "embeddings": "gemini-embedding-2",
    # Open-weight Gemma 4 models on the Interactions API
    "gemma_dense": "gemma-4-31b-it",
    "gemma_moe": "gemma-4-26b-a4b-it",
}

# Stable v1 client for Interactions API model calls
client = genai.Client()

# v1beta client for Managed Agents, Environments, and the Decisions API
beta_client = genai.Client(http_options={"api_version": "v1beta"})
```

Keep this central dictionary in one shared module so every teammate imports verified model strings rather than guessing retired names.

## Terminal setup for your coding agent

Run the terminal commands below once at the start of Big Berlin Hack to install the current libraries, coding-agent skills, live documentation server and command-line binary.

```bash
pip install -U "google-genai>=3.2.0"
npm install @google/genai@latest

# Connect live Gemini API documentation and official skills to your coding agent
npx add-mcp "https://gemini-api-docs-mcp.dev"
npx skills add google-gemini/gemini-skills --skill gemini-api-dev
npx skills add google-gemini/gemini-skills --skill gemini-live-api-dev
agy plugin install https://github.com/google-gemini/gemini-skills

# Optional: install the stateless Gemini API CLI for media tools and self-hosted sandboxes
curl -fsSL https://raw.githubusercontent.com/google-gemini/gemini-api-cli/main/scripts/install.sh | bash
```

Once those tools are installed, your coding agent will pull current Gemini 4 Neon patterns directly instead of suggesting deprecated syntax.

## Five core API patterns for your build

The Interactions API handles stateful multi-turn model and agent calls. The Decisions API handles fast closed-set routing, gating and rubric scoring.

### Pair Neon or Carbon with Hydrogen across thinking levels

Gemini 4 Neon and Gemini 4 Hydrogen support four thinking levels: `low`, `medium`, `high` (their default) and `xhigh` (extra-high). Gemini 4 Carbon and Argon support three levels and default to `medium`. Use Neon at `high` or extra-high when a user or coding loop is waiting on complex multi-file edits, analytical reasoning or vulnerability patching. Escalate to Carbon for your hardest multi-hour architecture or proof tasks, and delegate fast parallel implementation to Hydrogen.

You can chain Neon, Carbon and Hydrogen inside one server-managed session by passing the previous interaction identifier. For single outputs past 65,536 tokens (up to the 1 million shared window), enable long-decode background execution and join all output steps.

```python
import time
from google import genai

client = genai.Client()

# Turn 1: Gemini 4 Neon designs surgical multi-file interfaces and invariants fast
plan = client.interactions.create(
    model="gemini-4-neon",
    input=(
        "Audit our payment retry service for race conditions, design lock-safe "
        "module interfaces, and list deterministic edge-case tests."
    ),
    generation_config={
        "thinking_level": "high",  # "low" | "medium" | "high" (default) | "xhigh"
    },
)

# Turn 2: Gemini 4 Hydrogen implements modules and unit tests in the same session
build = client.interactions.create(
    model="gemini-4-hydrogen",
    previous_interaction_id=plan.id,
    input="Implement all modules and the full pytest suite from the plan above.",
    generation_config={
        "thinking_level": "high",  # "low" | "medium" | "high" (default) | "xhigh"
    },
)
print(build.output_text)

# Optional long decode (> 65,536 tokens up to 1M shared window):
long_run = client.interactions.create(
    model="gemini-4-neon",
    input="Generate the complete multi-service migration spec and test suite.",
    background=True,
    generation_config={"thinking_level": "high", "max_output_tokens": 262144},
)
while long_run.status in ("in_progress", "queued"):
    time.sleep(5)
    long_run = client.interactions.get(id=long_run.id)

full_text = "".join(
    part.text
    for step in long_run.steps
    if step.type == "model_output"
    for part in step.content
    if part.type == "text"
)
```

Start evaluations on Gemini 4 Neon at `high`, test `medium` for lower latency, and reserve extra-high or Gemini 4 Carbon for the hardest steps.

### Route, gate and score with the Gemini Decisions API

When your code needs a structured judgment to branch on rather than prose, call the Decisions API or test prompts in the Decisions Playground. One call evaluates 1 to 1,000 independent questions over a multimodal input up to 262,144 tokens in one forward pass. Every answer returns calibrated probabilities and a confidence score from 0 to 1 with zero output tokens billed.

The table below summarizes the three question types supported in every request.

| Question type | Goal | What it returns |
| --- | --- | --- |
| Yes or no | Test whether a specific condition holds | Probability between 0.01 and 0.99 plus confidence |
| Multiple choice | Pick one option from 2 to 255 choices | Winning key, per-option probabilities summing to 1 and confidence |
| Ordered rubric | Rate input across 2 to 255 ordered levels | Probability-weighted continuous score, level probabilities, legend and confidence |

Multiple-choice keys sort alphabetically in UTF-8 order, so use an explicit catch-all key named `other` rather than positional labels like none-of-the-above. Always check the confidence score in code so low-certainty cases escalate to Gemini 4 Neon, Carbon or a human reviewer.

```python
from google import genai

beta_client = genai.Client(http_options={"api_version": "v1beta"})
IMG_URI = "https://storage.googleapis.com/generativeai-downloads/images/spill.jpg"

# Evaluate a photo and note against yes/no, routing choice, and rubric risk
decision = beta_client.decisions.create(
    model="gemini-decision-1",
    input=[
        {"type": "image", "uri": IMG_URI, "mime_type": "image/jpeg"},
        {"type": "text", "text": "Warehouse aisle check before forklift dispatch."},
    ],
    questions={
        "has_hazard": {
            "type": "noul",
            "instructions": "Is there a liquid spill or obstacle on the floor?",
        },
        "route_to": {
            "type": "choice",
            "instructions": "Which workflow should handle this inspection?",
            "criteria": {
                "clear_for_dispatch": "Floor is dry, clear, and safe.",
                "local_cleanup": "Minor contained spill with cleanup gear nearby.",
                "safety_hold": "Major spill, broken glass, or blocked exit.",
                "other": "Unrelated or unreadable camera frame.",
            },
        },
        "severity": {
            "type": "score",
            "instructions": "Rate the operational risk shown in the inspection.",
            "criteria": [
                "Clear and ready for dispatch.",
                "Minor localized issue requiring brief cleanup.",
                "Severe safety hazard requiring immediate halt.",
            ],
        },
    },
)

hazard = decision.answers["has_hazard"]
route = decision.answers["route_to"]
severity = decision.answers["severity"]

if route.confidence < 0.75 or hazard.noul > 0.50:
    print(f"Escalate: route={route.choice}, risk={severity.score:.2f}")
else:
    print(f"Auto-routed to {route.choice} (confidence={route.confidence:.2f})")
```

Combining fast Decisions API gates with Gemini 4 reasoning keeps latency low and avoids fragile regex or JSON-parsing wrappers.

### Run Managed Agents in a Google-hosted sandbox

The Antigravity Managed Agent starts an isolated Google-hosted Linux sandbox in one call, with sandbox compute unbilled during preview. It runs Gemini 4 Hydrogen by default for fast iteration, and supports Gemini 4 Neon, Carbon or Argon through agent configuration. You can cap total token spend and reuse the returned environment identifier across turns so installed packages and files persist.

```python
from google import genai

beta_client = genai.Client(http_options={"api_version": "v1beta"})

# Start a Google-hosted Linux sandbox backed by Gemini 4 Neon
# Model defaults to "gemini-4-hydrogen"; also accepts "gemini-4-carbon"
run1 = beta_client.interactions.create(
    agent="antigravity-preview-09-2026",
    environment="remote",
    agent_config={
        "type": "antigravity",
        "model": "gemini-4-neon",
        "max_total_tokens": 100000,
    },
    input=(
        "Create a Python FastAPI service with SQLite, write an integration test "
        "suite, run pytest, and fix any failures until every test passes."
    ),
)
print(f"Sandbox ID: {run1.environment_id}")
print(run1.output_text)

# Reuse the exact same sandbox and conversation state on the next turn
run2 = beta_client.interactions.create(
    agent="antigravity-preview-09-2026",
    previous_interaction_id=run1.id,
    environment=run1.environment_id,
    input="Add rate-limiting middleware and re-run pytest to verify zero regressions.",
)
print(run2.output_text)
```

When a hosted sandbox needs third-party keys like GitHub or Stripe, register them with the Credentials API and domain allowlists. Secrets are injected at the network proxy so raw credentials never enter the model context.

### Bring your own sandbox with self-hosted Managed Agent environments

Connect a self-hosted environment when your build needs GPUs, physics or robotics simulators, custom Docker images, private networks or microVM providers. Supported setups include Docker, Podman, Vercel Sandbox, E2B, Modal, Daytona, Cloudflare Sandbox, Fly.io, Google Cloud Run and Agent Substrate on Kubernetes.

Model reasoning stays on Google servers while shell and confined file tools execute inside your container over outbound HTTPS with zero inbound ports. Authenticate the sandbox worker with its scoped environment key rather than placing your main Gemini API key inside the container.

First, create a self-hosted environment and connect the open-source Gemini API command-line worker inside an isolated container or microVM.

```bash
# 1. Create a self-hosted environment (save environment_key; returned once)
ENV_JSON=$(curl -fsSL -X POST \
  "https://generativelanguage.googleapis.com/v1beta/environments" \
  -H "x-goog-api-key: $GEMINI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"mode": "self_hosted"}')

export GEMINI_ENVIRONMENT_ID=$(echo "$ENV_JSON" | jq -r '.id')
export GEMINI_ENVIRONMENT_KEY=$(echo "$ENV_JSON" | jq -r '.environment_key')

# 2. Inside your container or sandbox, connect over outbound HTTPS:
gemini-api environments connect \
  --environment-key "$GEMINI_ENVIRONMENT_KEY" \
  --root-dir /workspace \
  --workdir /workspace
```

For multi-container clusters where ephemeral worker pods should hold zero long-lived keys, the self-hosted runtime guide also supports split lease-token mode. Next, pass your connected environment identifier to the Antigravity Managed Agent from Python, using Neon, Hydrogen or Carbon.

```python
import os
from google import genai

beta_client = genai.Client(http_options={"api_version": "v1beta"})

interaction = beta_client.interactions.create(
    agent="antigravity-preview-09-2026",
    environment=os.environ["GEMINI_ENVIRONMENT_ID"],
    agent_config={
        "type": "antigravity",
        "model": "gemini-4-neon",  # Or "gemini-4-hydrogen" / "gemini-4-carbon"
    },
    input=(
        "Inspect the project mounted in /workspace, run the GPU simulation "
        "benchmark, and optimize the bottleneck kernel until all checks pass."
    ),
)
print(interaction.output_text)
```

Omit Google-hosted fields like repository sources, network allowlists and inline environment variables, because your self-hosted container controls its own filesystem and network.

### Debug physical systems and interfaces with agentic video understanding

Gemini 4 Carbon, Neon, Hydrogen and Argon all support agentic video understanding. When enabled, the model scrubs across timestamps and zooms into high-resolution frames to isolate layout glitches, robotics drift or audio mismatches.

```python
from google import genai

client = genai.Client()

trial_video = client.files.upload(file="demo_recording.mp4")

diagnosis = client.interactions.create(
    model="gemini-4-neon",
    input=[
        {"type": "video", "uri": trial_video.uri, "processing": "agentic"},
        (
            "Find the exact timestamp where the WebGL frame rate drops or UI "
            "layout shifts, explain the cause, and write the CSS and JS patch."
        ),
    ],
    generation_config={"thinking_level": "high"},
)
print(diagnosis.output_text)
```

Video inputs default to static frame sampling unless you set agentic processing explicitly, so enable it whenever frame-accurate visual debugging matters.

## Official documentation and references

Bookmark these official guides for your team during the Berlin sprint:

- Read the Gemini 4 Neon launch announcement and What is new in Gemini 4 Neon
- Compare Gemini 4 Carbon, Gemini 4 Hydrogen, Choosing a model and Latest Gemini models (`https://aistudio.google.com/llms.txt`)
- Explore the [Decisions API guide](https://aistudio.google.com/docs/decisions-api) (also archived locally at [docs/gemini-decisions-api.md](./gemini-decisions-api.md)), the [Gemini Decision 1 model page](https://aistudio.google.com/docs/models/gemini-decision-1), the Decisions API launch post and the interactive [Decisions Playground](https://aistudio.google.com/apps/f6cbef57-8bad-443a-813f-4d4c8f9750af?fullscreenApplet=true)
- Review the [Interactions API overview](https://aistudio.google.com/docs/interactions-overview), [Structured outputs](https://aistudio.google.com/docs/structured-output), [Files API](https://aistudio.google.com/docs/files), and [Media resolution](https://aistudio.google.com/docs/media-resolution)
- Configure hosted and self-hosted sandboxes in [Managed Agent environments](https://aistudio.google.com/docs/agents) and the self-hosted runtime docs
- Prototype in Google AI Studio Build, AI Studio Live and Google Antigravity
- Equip your coding environment with the [official Gemini API coding-agent guide](https://aistudio.google.com/docs/coding-agents.md), the Gemini API skills (`https://github.com/google-gemini/gemini-skills`), the Gemini API command-line tool and Live API examples

Reach the Google team anytime in the {Tech: Europe} Discord for architecture reviews, credit help and practice demo feedback.
