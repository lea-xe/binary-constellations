# Binary Constellations

*Every message has a sky.*

A generative installation. A visitor types a word, a sentence, a memory or a thought. The text is encoded as UTF‑8, and every bit becomes a star. Each finished constellation then drifts back into a **shared night sky** that grows over the course of the exhibition.

Built with React, TypeScript, Vite and the native Canvas 2D API. It has no backend, needs no network and sends nothing to any outside service.

---

## Quick start

You need **Node.js 22.18 or newer** ([nodejs.org](https://nodejs.org)).

```bash
cd binary-constellations
npm install          # once (needs internet)
npm run dev          # development server with hot reload → http://localhost:5173
```

### Running it as the installation

```bash
npm run installation   # builds the project, then starts the kiosk
# or, if dist/ is already built:
npm run kiosk
```

On macOS you can also **double-click `Start Installation.command`**.

The launcher (`scripts/kiosk.mjs`, no dependencies):

1. serves `dist/` on `http://127.0.0.1:4173`, which is only reachable from this machine;
2. opens Chrome full-screen in **kiosk mode**, using its own profile in `.kiosk-profile/`;
3. starts Chrome with `--kiosk-printing`, so **posters print silently** to the macOS default printer;
4. mirrors the shared sky to **`data/sky.json`**, plus one dated copy per day. If the browser storage is ever wiped, the sky is restored from that file.

Options: `npm run kiosk -- --windowed` (a normal window, useful for setting up), `-- --no-browser` (serve only), `-- --port 4200`.

To leave kiosk mode press **⌘Q** (or Alt+F4 on Windows).

> `dist/` comes pre-built, so `npm run kiosk` works even before `npm install`. Node is the only requirement. Running `npm run build` replaces it with a fresh Vite build.

### Exhibition checklist

- [ ] Set the printer as the macOS **default printer** and load A4 (or A3) paper.
- [ ] System Settings: turn off display sleep and screen saver. The app also requests a screen wake lock.
- [ ] Run `npm run kiosk -- --windowed` once, open the operator panel, set the poster size and theme, and make one test print.
- [ ] Clear the test messages from the sky (operator panel → *Clear sky*).
- [ ] Start `npm run kiosk` (or double-click the launcher).

---

## Two screens: terminal + sky view (beamer / ceiling)

The installation has two interfaces that run in the **same browser** and stay in sync live (BroadcastChannel and shared local storage; nothing leaves the machine):

| | URL | Purpose |
| --- | --- | --- |
| **Terminal** | `/` | Visitors type their message, see their constellation form, print the poster. |
| **Sky view** | `/?view=sky` | The projection: the whole shared sky, for a beamer or the ceiling. No interface. |

**Open it** with the **Open sky view ↗** button at the top right of the terminal's start screen, or from the operator panel. Once it's open, the button changes to **● Sky view live**.

- If Chrome asks to *manage windows on all your displays*, click **Allow**. The sky view then opens directly on the second display (the beamer). The choice is saved in the kiosk profile, so you only allow it once.
- On the beamer window, **double-click or press F** for fullscreen. The keyboard focus then returns to the terminal; if typing doesn't reach it, click once into the terminal.
- Operator setting **"Open the sky view automatically when the installation starts"**: the kiosk launcher allows pop-ups, so the beamer window opens on its own. After that, only the one fullscreen click is needed.

**What the sky view does:**

- **New message:** the visitor's binary appears in the middle of the sky and flows into the stars. The constellation stays centre stage, large, with its message underneath. When the visitor presses *New message* (but at least 9 s and at most 28 s later), it shrinks and **flies into its own place** among the others. If the next message is already waiting, it moves on sooner.
- **In between:** past constellations take turns in a **spotlight**. Each one swells to show its full structure, a ring appears around it, and its message, number and time are shown beside it. Then it settles back and the next one lights up. This never stops, so the ceiling is always alive.
- Past constellations are drawn brighter than on the terminal, because beamers wash out faint light.

**Sky view keys** (shown when the mouse moves):

- **F**: fullscreen
- **R**: rotate 180° (projector mounted upside down)
- **M**: mirror (rear projection or ceiling)
- **C**: message captions on/off
- **I**: info line on/off

These settings are remembered.

> Both windows must be in the same Chrome profile (that's automatic when the sky view is opened from the terminal). Opening `/?view=sky` in a *different* browser shows the sky, but without live updates.

## How visitors use it

| Screen | Keys |
| --- | --- |
| Start | Just type. **↵** maps the message, **⇧↵** adds a line break. |
| While it forms | Any key skips to the finished constellation. |
| Result | **B** view binary · **C** copy binary · **P** print poster · **N** / **Esc** / **↵** new message |

A mouse is optional. Moving it over the artwork lights up nearby stars, reveals the whole byte under the pointer (its 0-bits too) and shows that character's binary and hex values.

**Idle behaviour:** a finished constellation returns to the sky after **75 s** without input. A countdown shows during the last 10 s. After **30 s** of quiet on the start screen, the **attract loop** starts: past constellations light up one at a time, with their message and number. Typing or moving the mouse ends it at once.

## Operator panel: `Ctrl + Shift + O`

Hidden from visitors. From here you can:

- browse, search and **remove** individual messages (moderation);
- **export** the sky as JSON, **import** it (merges by id) or **clear** it (click twice);
- change the idle timings, turn attract-loop captions on or off, and choose whether to hide the cursor;
- set the **poster** size (A4 / A3), theme (*Night* = dark, *Paper* = ink-saving light version), the edition label and the footer line;
- toggle fullscreen, test-print the current poster, or save the current artwork as a PNG.

Settings are stored in the browser, on this machine.

## Web mode

Add `?mode=web` to the URL (for example `http://localhost:5173/?mode=web`) for the normal website behaviour described in the brief. In web mode:

- **SAVE CONSTELLATION** (or **S**) replaces *Print poster* and downloads `binary-constellation-<message>.png`, artwork only, at 3200 × 2000 px;
- the cursor never hides, and there is no wake lock and no backup endpoint.

---

## The visual grammar: from text to sky

```
message ─NFC→ UTF-8 bytes ─→ 1 byte = 1 cluster ─→ 1 bit = 1 star
```

1. **Encoding** (`src/lib/encoding.ts`): text is normalised to Unicode NFC and encoded with `TextEncoder`. Every byte is written as 8 bits with its leading zeros. A character can take 1–4 bytes (ä = `11000011 10100100`, ✨ = 3 bytes), and the binary view groups the bytes under the character they belong to.
2. **Path** (`src/lib/constellation.ts`): byte clusters are laid along a curve. Short messages sweep in a single arc; longer ones curl into a spiral, and very long ones into a **two-armed spiral**. Spaces and line breaks open wider gaps, so words read as separate groups. Bytes of one multi-byte character huddle together.
3. **The byte shapes its cluster:**
   - **ASCII letters** (`01xxxxxx`) form a short stroke whose curvature comes from bits 2–4. The **1s lift off one side and the 0s sink to the other**, so the bit pattern is visible in the geometry.
   - **Digits and punctuation** form a small ring with the 1s on the outer rim. Punctuation stars are icy blue.
   - **UTF-8 lead bytes** (`11xxxxxx`) form two spokes, and **continuation bytes** (`10xxxxxx`) a tight phyllotaxis spiral. Their 1s are **lavender**, so accents, umlauts and emoji visibly change colour.
   - **The space byte** (`00100000`) collapses into dust with a single lone marker star: its one 1-bit.
   - The low five bits rotate the cluster, and the number of 1s sets its spread.
4. **Bits become stars:** a **1** is a bright star, larger when it belongs to a longer run of 1s. A **0** is a faint point of dust.
5. **Connections:**
   - neighbouring 1-bits inside a byte are joined, so each byte draws its own small glyph;
   - inside a word, the brightest star of each byte joins a minimum spanning tree, and an edge is drawn only when the two bytes **share at least one of their five low bits**;
   - between words, at most 3 faint dashed **bridges** appear where the bytes on either side of the space have an **even Hamming distance**;
   - any edge that would cross an existing one is dropped, which keeps the drawing calm.
6. **Halos** go to the few most connected anchor stars. Sparse **annotations** label word starts with their character and binary, like a star chart.
7. **Determinism:** the seed is a hash of the normalised text, fed to a seeded PRNG (sfc32). The seed only adds spatial variation (path shape, small offsets, twinkle phase); the bits decide structure, brightness and connections. **The same message always produces the same sky**, and “Café” typed with a composed or a decomposed é is the same message.

The formation sequence writes the real binary where the message was typed. Each digit then flies to its star and becomes it (*language becoming light*). After that the connections draw in reading order, and the halos bloom last.

## Project structure

```
src/
  lib/
    encoding.ts         NFC → UTF-8 → bits, validation, limits
    random.ts           cyrb128 hash + sfc32 seeded PRNG
    constellation.ts    the generative algorithm (pure, testable)
    geometry.ts         math helpers
    archive.ts          the collective sky (localStorage) + slot placement
    backup.ts           optional mirror to data/sky.json via the kiosk server
    settings.ts         operator settings, ?mode=web
    output.ts           print, download, clipboard
  engine/
    Stage.ts            the living canvas: ambient sky, formation, settled art, absorption, attract loop
    render.ts           drawing primitives (stars, halos, hairlines, labels)
    view.ts             canonical → screen mapping (DPR-aware, resize-stable)
    poster.ts           A4/A3 poster + artwork PNG renders
    palette.ts          night + paper palettes
  components/           BinaryPanel, OperatorPanel
  App.tsx               interface state, keyboard, idle logic
  styles.css            all styling (fonts bundled in src/assets/fonts, OFL)
scripts/kiosk.mjs       installation launcher + static server + backup endpoint
```

## Checks

```bash
npm test          # encoding + algorithm tests (Node's built-in test runner)
npm run typecheck
npm run build
```

The tests cover:

- correct UTF-8 with leading zeros, including non-ASCII, NFC and emoji;
- the code-point limit;
- one cluster per byte and one star per bit;
- 1-bits always brighter than 0-bits;
- bit edges only joining adjacent 1s;
- determinism (the same text gives the same sky), and different texts giving different skies;
- no crossing edges;
- edge cases such as a single character, 120 emoji, line breaks and punctuation-only input.

## Privacy

Messages never leave the machine. They are stored in the kiosk browser's local storage and, when the launcher is used, in `data/sky.json` next to the project. The start screen tells visitors that their message joins the shared sky. Use the operator panel to remove messages or clear the sky after the exhibition.

## Credits

Typefaces: Instrument Serif, Space Grotesk and DM Mono (SIL Open Font License, see `src/assets/fonts/OFL.txt`).
