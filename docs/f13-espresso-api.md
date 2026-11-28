# F13 Espresso API Reference

Canonical specification for the **F13 Espresso** vector generation API used by Fingertip, updated for the **Reference Image** release (Big Berlin Hack — 27 November 2026).

Send a request in words and get one picture back as an SVG — a drawing of a real thing, a textbook diagram, a chart, or a map. Or send a picture of your own (**a reference image**) and get a vector drawing of it.

---

## 1. Connection & Auth

Configure `ESPRESSO_BASE_URL` and `ESPRESSO_API_KEY` strictly in server-side environment variables (`.env`, never committed to Git and never exposed to browsers or mobile bundles).

| Setting | Value |
| --- | --- |
| Base URL | `$ESPRESSO_BASE_URL` (server-side env, e.g. `https://<espresso-host>/v1`) |
| Generate endpoint | `POST /chat/completions` |
| Key check endpoint | `GET /models` |
| Model | `espresso` |
| Authentication | `Authorization: Bearer $ESPRESSO_API_KEY` |

Operational rules:
- **OpenAI Chat Completions compatible:** Non-streaming single JSON response (`stream: true` is rejected with `400`).
- **Server-side only:** Browsers are blocked from calling the endpoint directly, and keeping calls behind Fingertip's Hono backend keeps `ESPRESSO_API_KEY` out of client bundles and APKs.
- **48-hour key lifetime:** Keys expire after 48 hours; renew on the original key page with the same email. Use `GET /models` to verify a key quickly.
- **300s timeout, zero automatic retries:** Drawings take the longest. Configure `timeout: 300_000` ms (`300` s) and `maxRetries: 0` (`max_retries=0`) so slow renders are never duplicated. Show an honest loading state in UIs.
- **Rate limit:** At most **2 requests per second** per email address (all keys for the same email share quota). Fingertip serializes outbound Espresso calls with `>= 600ms` spacing and respects `Retry-After` on `429`.

---

## 2. Quick Start

> **Fingertip Backend Note:** In `apps/server/src/services/espresso.ts`, Fingertip calls Espresso via native Node `fetch` + `AbortSignal.timeout(300_000)` (no `openai` SDK dependency) to keep the Aikido SCA footprint minimal. SDK snippets below are included for reference.

### curl

```bash
curl -sS "$ESPRESSO_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $ESPRESSO_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model": "espresso",
       "messages": [{"role": "user", "content": "a red bicycle"}]}' \
  | jq -r '.choices[0].message.content' > bicycle.svg
```

### JavaScript / TypeScript (Native `fetch` — Fingertip Standard)

```ts
const response = await fetch(`${process.env.ESPRESSO_BASE_URL}/chat/completions`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.ESPRESSO_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "espresso",
    messages: [{ role: "user", content: "map of Iceland with Reykjavík marked" }],
  }),
  signal: AbortSignal.timeout(300_000),
});
const body = await response.json();
if (!response.ok) {
  throw new Error(`${response.status} ${body.error.code}: ${body.error.message}`);
}
const svg = body.choices[0].message.content; // "<svg …>…</svg>"
```

### Python (OpenAI SDK)

```python
import os
from openai import OpenAI

client = OpenAI(
    base_url=os.environ["ESPRESSO_BASE_URL"],
    api_key=os.environ["ESPRESSO_API_KEY"],
    timeout=300,
    max_retries=0,
)
completion = client.chat.completions.create(
    model="espresso",
    messages=[{"role": "user", "content": "an acoustic guitar"}],
    extra_body={"labels": True, "language": "de"},  # Espresso's own fields
)
with open("guitar.svg", "w") as file:
    file.write(completion.choices[0].message.content)
```

### TypeScript (OpenAI SDK)

```ts
import { writeFile } from "node:fs/promises";
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: process.env.ESPRESSO_BASE_URL,
  apiKey: process.env.ESPRESSO_API_KEY,
  timeout: 300_000,
  maxRetries: 0,
});

try {
  const completion = await client.chat.completions.create({
    model: "espresso",
    messages: [{ role: "user", content: "a hot air balloon" }],
    // Espresso's own fields are not in OpenAI's types: pass them through.
    ...({ photo: true } as object),
  });
  await writeFile("balloon.svg", completion.choices[0].message.content ?? "");
  // The photo that `photo: true` asked for, when one was made.
  const { generated_image } = completion as unknown as {
    generated_image?: { image: { b64_json: string } };
  };
  if (generated_image) {
    await writeFile("balloon.png", Buffer.from(generated_image.image.b64_json, "base64"));
  }
} catch (error) {
  if (error instanceof OpenAI.APIError && error.code === "unsupported_request") {
    // 422: these words name nothing to draw. Ask for other words.
  } else throw error;
}
```

---

## 3. What It Draws

There is no parameter for the kind of picture. **The words of the request choose it, unless the request carries a reference image: a request with a reference image is always a drawing of the picture sent.**

| Kind | What you get | Example phrasing |
| --- | --- | --- |
| **Drawing** | A drawing of a real thing as it looks (default when none of the other three are named, and **always** what you get when a reference image is sent). | `"a red bicycle"`, `"the Brandenburg Gate"`, `"a golden retriever puppy, sitting"` |
| **Diagram** | A school-textbook diagram with its own labels: science, maths, anatomy, geography. | `"Bohr model of sodium"`, `"a labelled plant cell"`, `"graph of y = x² − 4"` |
| **Chart** | A chart or structured diagram laid out from the figures, steps, or items you give. | `"bar chart of votes: Yes 412, No 288, Abstain 37"`, `"flowchart of how a pull request gets merged"` |
| **Map** | A map of a place, with cities/landmarks marked, countries highlighted, or a river drawn. | `"map of Peru"`, `"map of Germany with Berlin, Hamburg and Munich marked"` |

> [!IMPORTANT]
> **Fingertip Routing Rule:** Because a reference image **forces Drawing mode** and is **never** drawn as a diagram, chart, or map, Fingertip must send **camera photos of single objects, products, prototypes, or artwork** as Espresso reference images, while **photographed textbook diagrams, charts, or maps** must be interpreted by `gemini-4-neon` into a **text-only** Espresso prompt.

---

## 4. Request Schema

Send a JSON body with `Content-Type: application/json` (total body `<= 8 MB`):

| Field | Type | Behavior |
| --- | --- | --- |
| `model` | `string`, required | Must be `"espresso"`. |
| `messages` | `array`, required | The last `user` message is the request: a string, or an array of text parts and **at most one reference image**. At most `8,000` characters of text. Prior messages are not read. |
| `labels` | `boolean`, default `false` | `true` names each part of a **drawing** beside it (best-effort). |
| `language` | `string`, default `"en"` | Language code for a **drawing's** labels. One of the 55 supported codes below. |
| `photo` | `boolean`, default `false` | `true` also returns an aligned PNG photo of the thing a **drawing or diagram** shows (best-effort). |

Field handling:
- `labels` and `language` affect **drawings only**; `photo` affects **drawings and diagrams only**. Sent with other picture kinds, they change nothing. Diagrams, charts, and maps carry their own labels, and a chart's labels follow the language of its request.
- Standard Chat Completions fields such as `temperature` and `max_tokens` are **accepted and ignored**.
- **Refused with `400 invalid_request`** (`param` names the field): `stream: true`, `n > 1`, `tools`, `response_format` other than text, `audio`, and **a reference image that cannot be used** (link, wrong format, `> 5 MB`, unreadable, more than one, or not in the last `user` message).

---

## 5. Reference Image Input

Send a photo of an object, product shot, prototype, or drawing in the last `user` message using OpenAI's `image_url` part with a **base64 data URL**:

```json
{
  "model": "espresso",
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "my watering can" },
        { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,/9j/4AAQSk…" } }
      ]
    }
  ],
  "labels": true
}
```

Rules and behavior:
- **Always a drawing of your picture:** Never drawn as a diagram, chart, or map, regardless of what the words say, and no external picture is looked for.
- **Words are optional:** Send the picture alone, or include a short name (`"my watering can"`) so `labels: true` writes part names knowing what the object is.
- **Full flag compatibility:** `labels`, `language`, and `photo` all work on reference-image drawings, individually or together.
- **Format & size constraints:** Must be a **PNG, JPEG, or WebP** of **at most 5 MB**, **at most one per request**, inside the **last `user` message** as a base64 data URL. **Remote links (`https://…`) are NOT fetched** — read the bytes and base64-encode them. Anything else returns `400 invalid_request`.
- **Magic-byte detection:** Espresso reads the image format from the decoded bytes themselves, so the `image/jpeg` media type prefix in the data URL need not match the underlying PNG/JPEG/WebP bytes. *(Fingertip still validates magic bytes server-side before forwarding and rejects SVG uploads.)*
- **Best input quality:** A clear picture of one subject on a plain background draws best.

### Reference Image Examples

**curl:**

```bash
IMAGE=$(base64 < can.jpg | tr -d '\n')
curl -sS "$ESPRESSO_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $ESPRESSO_API_KEY" \
  -H 'Content-Type: application/json' \
  -d @- <<EOF | jq -r '.choices[0].message.content' > can.svg
{"model": "espresso", "labels": true,
 "messages": [{"role": "user", "content": [
   {"type": "text", "text": "my watering can"},
   {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,$IMAGE"}}]}]}
EOF
```

**JavaScript / TypeScript (Native `fetch`):**

```ts
import { readFile } from "node:fs/promises";

const image = (await readFile("can.jpg")).toString("base64");
const response = await fetch(`${process.env.ESPRESSO_BASE_URL}/chat/completions`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.ESPRESSO_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "espresso",
    labels: true,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "my watering can" },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image}` } },
        ],
      },
    ],
  }),
  signal: AbortSignal.timeout(300_000),
});
const body = await response.json();
const svg = body.choices[0].message.content;
```

**Python (OpenAI SDK):**

```python
import base64

with open("can.jpg", "rb") as file:
    image = base64.b64encode(file.read()).decode()

completion = client.chat.completions.create(
    model="espresso",
    messages=[
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "my watering can"},
                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{image}"}},
            ],
        }
    ],
    extra_body={"labels": True},
)
svg = completion.choices[0].message.content
```

---

## 6. Response Shape & Using the SVG

### Standard Completion

```json
{
  "id": "chatcmpl-…",
  "object": "chat.completion",
  "created": 1795795176,
  "model": "espresso",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "<svg …>…</svg>", "refusal": null },
      "logprobs": null,
      "finish_reason": "stop"
    }
  ]
}
```

### With `photo: true`

A drawing or diagram requested with `photo: true` includes a top-level `generated_image` field alongside `choices`:

```json
"generated_image": {
  "svg": "<svg …>…</svg>",
  "image": { "format": "png", "width": 1024, "height": 1024, "b64_json": "iVBORw0KGgo…" }
}
```

- `svg` repeats the drawing; `image` is the aligned `1024×1024` PNG in the exact same coordinate frame so SVG contours lie directly over the photo.
- For diagrams, the photo depicts the subject using the diagram's shapes without text — labels stay in the SVG.
- Both `labels` and `photo` are **best-effort**: a response can omit them, so always check before using `generated_image`.

### SVG Properties & Fingertip Security Contract

- Complete standalone SVG starting with `<svg xmlns="http://www.w3.org/2000/svg"` with `width`, `height`, and `viewBox`.
- Real `<text>` elements set in `Saans, 'Helvetica Neue', Helvetica, Arial, sans-serif`.
- Size ranges from a few KB to ~1 MB (detailed maps are largest; Fingertip caps sanitizer input at `1.5 MB`).
- **Fingertip Security Requirement:** Even though Espresso emits script-free SVGs with no external file loads, Fingertip treats all model output as untrusted — every SVG MUST pass through the server-side `saxes` 6-layer allowlist re-serializer and mount client-side via `DOMParser('image/svg+xml')` (never `dangerouslySetInnerHTML` or `.innerHTML`).

---

## 7. Errors

Errors follow OpenAI's `{ "error": { "message", "type", "param", "code" } }` format:

| Status | `code` | When | Action |
| --- | --- | --- | --- |
| `400` | `invalid_request` | A field cannot be used (`param` names it), or a reference image is a URL link, not PNG/JPEG/WebP, over 5 MB, or unreadable. | Fix the request payload / validate image bytes before sending. |
| `400` | `invalid_json` | The body is not valid JSON. | Fix the request serialization. |
| `401` | `invalid_api_key` | The key is missing, wrong, or past its 48-hour lifetime. | Renew `ESPRESSO_API_KEY` on the key page. |
| `404` | `model_not_found` | `model` is not `"espresso"`. | Set `model: "espresso"`. |
| `413` | `request_too_large` | The request body exceeds **8 MB**. | Send less — resize/compress the reference image. |
| `415` | `unsupported_media_type` | Missing `Content-Type: application/json`. | Set the JSON header. |
| `422` | `unsupported_request` | Words name nothing drawable (e.g. `"hello, how are you today?"`). | Ask for concrete drawable words (Fingertip auto-rephrases once). |
| `429` | `rate_limit_exceeded` | More than 2 requests/second (or too many concurrent) for the email account. | Wait `Retry-After` seconds before retrying. |
| `502` | `generation_failed` | Transient failure creating the picture. | Safe to retry once. |
| `504` | `timeout` | The picture took too long. | Safe to retry once. |

---

## 8. Limits

- **Stateless:** One picture per request. Nothing is remembered between calls — to revise a picture, resend the full request in new words.
- **Pictures out only:** Words in, or one reference image of your own, and SVG (plus optional PNG) out — no text answers or tables.
- **Text limit:** At most `8,000` characters of text in the last `user` message.
- **Reference image limit:** At most **1** reference image per request — PNG, JPEG, or WebP of up to **5 MB**, sent as a base64 data URL in the last `user` message. Total JSON request body `<= 8 MB`.
- **Disallowed OpenAI features:** No streaming (`stream: true`), `tools`, JSON `response_format`, `audio`, or `n > 1`.
- **Rate limit:** `<= 2 req/s` per email address across all keys issued to that email.
- **Timeout:** Up to `300` seconds; disable automatic client retries (`maxRetries: 0`).

---

## 9. Prompting & Agent Tool Design

### How to Ask

- **Name the kind when you want a chart, diagram, or map:** `"bar chart of…"`, `"flowchart of…"`, `"map of…"`. Without it, Espresso produces a drawing.
- **Charts:** Put figures inline in plain prose (`"Yes 412, No 288, Abstain 37"`). Supported chart types: `bar`, `stacked bar`, `line`, `scatter`, `pie`, `donut`, `radar`, `Gantt`, `timeline`, `flowchart`, `sequence diagram`, `decision tree`, `mind map`, `org chart`, `Venn diagram`, `cycle`, and `2×2 matrix`. Steps can be left out for sensible defaults; omitted real-world figures are looked up automatically (supply verified Tavily figures when accuracy matters).
- **Maps:** Name the place, then what to mark (cities/landmarks) or highlight (countries), or name a river with cities along it.
- **Drawings:** Name one thing with optional color, pose, or view; pass `labels: true` and `language` for part names.
- **Diagrams:** Phrase like a school textbook figure (`"the water cycle"`, `"cross-section of a volcano"`, `"free-body diagram of a block on a 30° incline"`).
- **Your own thing:** Send a clear photo as a reference image (`<= 5 MB` PNG/JPEG/WebP), ideally on a plain background, and say what it is beside it so labels use accurate terminology.

### Agent Tool Schema

Expose one `draw` tool to the agent (in Fingertip, `generate_espresso_tactile_svg`). **Never ask an LLM agent to output raw base64 image data in tool arguments** — pass an opaque server-side `image_path` or `capture_id` and have server code read, validate, and base64-encode the file before calling Espresso:

```json
{
  "name": "draw",
  "description": "Draw one picture from a request in words and get it back as SVG. Draws real things, textbook diagrams, charts from the figures or steps given, and maps. One picture per call, and nothing is remembered between calls, so put everything in the request.",
  "parameters": {
    "type": "object",
    "properties": {
      "request": {
        "type": "string",
        "description": "What to draw: 'a red bicycle', 'the water cycle', 'bar chart of votes: Yes 412, No 288', 'map of Peru'."
      },
      "labels": {
        "type": "boolean",
        "description": "Name the parts of a drawing of a real thing."
      },
      "language": {
        "type": "string",
        "description": "Language code for those labels, such as 'de'."
      },
      "image_path": {
        "type": "string",
        "description": "Optional server-side file path or capture ID for a reference image (always produces a drawing of that picture)."
      }
    },
    "required": ["request"]
  }
}
```

---

## 10. Supported `language` Codes (55)

Applies to **drawing labels** (`labels: true`) only:

`en`, `fr`, `de`, `es`, `it`, `pt-PT`, `pt-BR`, `nl`, `ca`, `eu`, `gl`, `cy`, `ga`, `mt`, `sv`, `da`, `nb`, `fi`, `is`, `pl`, `cs`, `sk`, `hu`, `sl`, `hr`, `ro`, `et`, `lv`, `lt`, `bg`, `sr`, `sr-Latn`, `bs`, `mk`, `sq`, `el`, `tr`, `uk`, `ru`, `be`, `zh-Hans`, `zh-Hant`, `ja`, `ko`, `id`, `ms`, `fil`, `vi`, `th`, `hi`, `bn`, `ar`, `fa`, `ur`, `he`

---

## 11. Verified Examples (61 — Live-Tested 27 November 2026)

### Drawings of real things (15)
- `a red bicycle` · `the Brandenburg Gate` · `the Berlin TV Tower` · `a yellow Berlin U-Bahn train` · `a Trabant car` · `a döner kebab` · `a cup of espresso on a saucer` · `a friendly toy robot` · `a brown bear standing on its hind legs` · `a golden retriever puppy, sitting`
- `an espresso machine` (`"labels": true`)
- `an acoustic guitar` (`"labels": true, "language": "de"`)
- `a running shoe` (`"labels": true, "language": "ja"`)
- `a quadcopter drone` (`"labels": true, "language": "es"`)
- `a hot air balloon` (`"photo": true`)
- *(Plus reference-image drawing example: photo of a watering can with `"my watering can"` and `"labels": true`.)*

### Textbook diagrams (19)
- `Bohr model of sodium` · `the structure of a caffeine molecule` · `a labelled plant cell` · `the human heart, labelled` · `the DNA double helix, labelled` · `parts of a flower` · `the water cycle` · `cross-section of a volcano` · `the layers of the Earth` · `the solar system` · `the phases of the Moon` · `series circuit with two bulbs and a switch` · `ray diagram of a convex lens forming a real image` · `free-body diagram of a block on a 30° incline` · `a right triangle with sides 3, 4 and 5` · `graph of y = x² − 4` · `a number line from −5 to 5 with −2 and 3 marked` · `the pH scale` · `the electromagnetic spectrum`

### Charts and structured diagrams (18)
- `bar chart of votes: Yes 412, No 288, Abstain 37`
- `line chart of monthly active users: Jan 1200, Feb 1850, Mar 2400, Apr 3900, May 5200, Jun 7100`
- `stacked bar chart of energy sources by year: 2022 coal 30, gas 15, renewables 45; 2023 coal 26, gas 14, renewables 52; 2024 coal 22, gas 13, renewables 59`
- `scatter plot of height in cm against weight in kg: (150, 52), (160, 58), (165, 63), (172, 70), (180, 79), (188, 90)`
- `pie chart of how a hackathon team spends its time: coding 55%, debugging 25%, pitching 12%, snacks 8%`
- `donut chart of browser share: Chrome 64%, Safari 19%, Firefox 6%, other 11%`
- `radar chart of a developer's skills out of 10: frontend 8, backend 6, design 4, data 7, pitching 5`
- `bar chart of the GDP of the G7 countries`
- `Gantt chart for a two-day hackathon: ideas Saturday 10:00 to 12:00, build Saturday 12:00 to Sunday 10:00, polish Sunday 10:00 to 13:00, demos Sunday 14:00 to 15:00`
- `timeline of the Berlin Wall: built 1961, Kennedy's speech 1963, fall 1989, reunification 1990`
- `flowchart of how a pull request gets merged`
- `sequence diagram of a user logging in with a one-time code sent by email`
- `decision tree for whether to ship on Friday`
- `mind map of ideas for a hackathon project about city bikes`
- `org chart: a CEO; under her a CTO and a CFO; under the CTO, Engineering and Data`
- `Venn diagram of frontend, backend and design skills`
- `cycle diagram: build, measure, learn`
- `2×2 matrix of effort against impact with four features: dark mode (low effort, low impact), search (low effort, high impact), offline sync (high effort, high impact), custom themes (high effort, low impact)`

### Maps (9)
- `map of Berlin with the Brandenburg Gate, Alexanderplatz and Tempelhofer Feld marked`
- `map of Germany with Berlin, Hamburg and Munich marked`
- `map of Europe with Germany, France and Poland highlighted`
- `map of South America with Brazil and Argentina highlighted`
- `world map with Brazil, India and Japan highlighted`
- `map of Japan with its four main islands labelled`
- `map of Iceland with Reykjavík marked`
- `map of Peru`
- `the Rhine with Basel, Cologne and Rotterdam`
