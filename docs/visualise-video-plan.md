# Plan: Visualise, a short explainer video inside the classroom

Status: draft for your suggestions (8 Dec 2026). Rewritten after the HyperFrames
study and the first DeepSeek test. Nothing here is built yet except the test script.

## 1. The idea

A student is in a classroom Studyzi generated. A concept on a slide is hard to
picture. They tap **Visualise this slide** (or ask in the chat: "show me this
visually"). A few minutes later a new scene appears right after that slide:
a short explainer video, **up to about 90 seconds**, where one diagram builds up
as the teacher's voice explains it. The style is like the photosynthesis video
you showed me.

- It is an **add-on to the lecture**, for understanding one concept. It is not a
  new lesson.
- It is **one more scene type** in the classroom pipeline, next to slides,
  quizzes, interactives and 3D. The outline can also plan one when a concept
  clearly needs a picture.
- It uses **the model the app is set up with** (Claude, Gemini or OpenAI in
  production; DeepSeek while we develop). Nothing is tied to one provider.
- **HyperFrames does the heavy lifting.** Its rules guide the model, its
  checker measures every mistake, its snapshots show the frames, and its
  renderer makes the MP4.
- Watching in the classroom is free for every student. **Downloading the MP4
  needs the subscription that includes downloads.**

The step-by-step tutor board (Next button) stays as it is. It is the right tool
for worked maths problems, and Visualise can reuse it for maths (section 5).

## 2. What the first test taught us (8 Dec)

DeepSeek wrote two topics through the whole pipeline in the codespace:
script → HyperFrames page → `hyperframes check` → fixes → snapshots.

| | Result |
|---|---|
| Builds step by step | Yes: each part appears when it is named |
| Facts and maths | Correct (A = 2, B = 3; light-dependent stage in the right order) |
| Early frames | Clean, Studyzi colours |
| Last frames | Crowded: labels on labels, lines over lines |
| Checker | Found every overlap with the element and the second it happens |
| Fixes | DeepSeek went 25 → 10 → 11 problems; it could not finish the job |
| Time / cost | About 1.5–2 min per topic; a few US cents |

Why the ending got crowded:
1. **One scene for 90 seconds.** Everything stayed on screen and the board never cleared.
2. **No eyes.** DeepSeek cannot see the snapshots, so it fixed blind.
3. **Maths drawn as plain text** instead of typeset.

Your video avoided all three: it changes scene (chloroplast → membrane close-up →
Calvin cycle), and the model looked at its own frames. The plan copies that.

## 3. How one Visualise video is made

```
"Visualise this slide" / chat / planned by the outline
   │
   ▼
1. Script      model writes 2–3 scenes, 6–10 steps in all; each step = what the
   │           teacher says + what appears on the diagram. Facts checked like
   │           the tutor lesson (schema, plain spoken words, correct science).
   ▼
2. Voice       one voice clip per step (the TTS the app already uses);
   │           each clip's length sets that step's timing: the voice is the clock
   ▼
3. Draw        model writes each scene as HyperFrames HTML + animation, inside
   │           our Studyzi skeleton (colours, fonts, step times, maths typesetting)
   ▼
4. Check       render service runs `hyperframes check` → findings go back to the
   │           model as "label X overlaps label Y at 42.8 s" → fix (up to 3 rounds)
   ▼
5. Look        render service takes a snapshot at the end of every step;
   │           if the model can see images, it reviews them and fixes ugly
   │           frames (up to 2 rounds). Text-only models skip this step.
   ▼
6. Scene       the finished page is saved as a new classroom scene and plays live
               in the classroom: no rendering, no waiting for an MP4
```

### While it is being made (a few minutes): never in the student's way

Making a video takes 2–5 minutes, so it runs in the background and never
interrupts the lecture:

1. **Tap and carry on.** After "Visualise this slide" the lecture keeps playing.
   A small pill on that slide shows progress ("Making your visual… about 2 min").
   The student can leave the page or close the app; the job keeps going.
2. **A gentle "ready".** When it's done, a quiet notice says "Your visual for
   *Light-dependent reaction* is ready" with **Watch now** and **Later**. Nothing
   jumps or plays by itself.
3. **Placed, not pushed.** The video is added as its own scene right after the
   slide, marked "Visual", so it's there when the lecture reaches it or when the
   student comes back. It never changes or replaces the existing slides, and the
   student can remove it.
4. **Instant when possible.** If that slide was visualised before (same
   classroom), the saved one opens at once. The planner can also make videos for
   the few hardest concepts while the classroom itself is generated, so those
   are ready from the start.
5. **Fails quietly.** If a job fails, the pill says so with **Try again**; any
   credit used is given back. The lecture is never affected.

## 4. Rules the model is given (the HyperFrames "help")

Taken from the HyperFrames explainer rules and the test:

- One diagram that grows: start simple, **one new part per step, when it is said**.
- **A new scene clears or zooms**, at most about 4 steps per scene.
- Every part has its label on it or beside it; no legends, no bullet slides.
- One thing in focus per step (coral); earlier parts dim instead of disappearing.
- Nothing moves while it is read; text big enough for a phone.
- Studyzi look: navy ink, teal subject, coral focus, yellow for light/highlights.
- Our skeleton handles the fixed parts so the model can't get them wrong:
  canvas size, fonts, step timings, the paused timeline, maths typesetting.

### The Studyzi "visualise" skill

These rules live in our own app skill, in the same format as the existing ones
(for example `skills/agent-runtime/deep-interactive`), so they can be improved
without changing code. It is written in our own words from what the HyperFrames
rules and our tests taught us. The HyperFrames skill itself is not copied: it is
written for an AI that runs commands, it is long (every word costs money on
every call), and its licence would need checking.

The skill has three jobs:

1. **Planning**: tells the classroom planner when a concept deserves a Visualise
   scene (a process, a mechanism, a structure that changes over time) and what
   to put in its outline, so the outline can choose Visualise by itself.
2. **Drawing**: the rules above (one diagram that grows, scenes, labels, focus,
   Studyzi look), read by the generator when it writes the script and draws.
3. **Chat**: lets the app's agent add a Visualise scene when a student asks for
   one in the chat.

Kept short on purpose: only rules the model can act on, with one small example.

## 5. Maths topics

For a maths concept, the scene uses the tutor board look (equations typeset,
written line by line, notes beside them) as a HyperFrames scene, with graphs from
our existing graph code. The model chooses the working; our code draws it.
That fixes the "plain text fractions" problem from the test.

## 6. Where things run

| Part | Where |
|---|---|
| Script, drawing, fixes (model calls) | App server, through the app's normal model call (any provider) |
| Voice | App server, existing TTS route |
| `check` and snapshots | **Render service** (it already has Chromium); two new endpoints |
| Live playback | Student's browser, in the same locked-down iframe as interactive scenes (no access to the app or the student's data) |
| MP4 download | Render service, only when a subscriber taps Download |

GSAP and KaTeX are served from our own assets, not a CDN, so scenes work offline
and the render is repeatable.

## 7. Building it, in stages

Progress (11 Dec 2026): stages 0–5 are built. Stage 2's pages run without a
page CSP for now (refused instead if they could reach the network; see the
render service README). Stage 3 is off unless `OPENMAIC_VISUALISE_ENABLED` is
set and a render service is configured; with it off, a planned Visualise scene
becomes a diagram. Stage 4 plays the video a step at a time with the
teacher's voice. Stage 5: "Visualise this slide" (classroom header) and the
teacher's "Show me visually" chip make the video as a background job on the
app server; the classroom places it after the slide when it is ready, also
after the student comes back. Jobs live in the app server's memory (one
server today); a restart loses those in flight. Credits come in stage 6.

| Stage | What | Done when |
|---|---|---|
| 0. Test round 2 | Test script gets scenes, the maths board, clearer fix messages and (for image models) snapshot review. Rerun photosynthesis + partial fractions with DeepSeek | Clean last frames, or a clear list of what still fails |
| 1. Skill + generator | The Studyzi `visualise` skill (section 4), then the `lib/visualise/` video generator that reads it: script → voice timings → draw → check → look; limits on rounds, tokens and time | 5 topics come out clean in the codespace |
| 2. Check service | `check` and `snapshot` endpoints on the render service, private, with time limits | The generator uses them instead of the local CLI |
| 3. Pipeline | New `visualise` widget type in the classroom packages (dsl + generation, with version bumps); outline can plan it | A generated classroom can contain a Visualise scene |
| 4. Player | Plays the scene with the voice: play/pause, replay, jump to a scene, captions | Smooth on a phone |
| 5. Entry points | "Visualise this slide" button (inserts the scene after the slide); chat request and teacher's offer | A student can get one without typing |
| 6. Download + plans | Admin settings: each subscription plan gets switches and limits (download MP4 yes/no, Visualise videos per day, and so on), editable without code. "Download MP4" shows only when the student's plan allows it; the student picks landscape (computer, TV) or portrait (phone); the render service renders on demand | MP4 with voice downloads in the chosen shape and plays on WhatsApp |
| 7. Before launch | Run the 5 topics once with the production model; set daily limits per student | Quality and cost confirmed |

## 8. Limits and safety

- Video length capped at about 90 seconds; 2–3 scenes; 6–10 steps.
- Each job has hard limits on rounds, tokens and time; a stuck job stops cleanly.
- Per-student daily limit and a queue cap on the render service.
- Model-written HTML only runs in the locked-down iframe or the render service's
  private Chromium.
- API keys stay on the server.

## 9. Decisions for you

Made:
- ✅ An add-on in the classroom pipeline, for understanding one concept.
- ✅ Up to about 90 seconds; plays like a short video with the teacher's voice.
- ✅ Works with any configured model; production on Claude, Gemini or OpenAI.
- ✅ MP4 download only for the subscription that includes it.
- ✅ The rules live in our own Studyzi `visualise` app skill (planning, drawing, chat).

- ✅ Made in the background without interrupting the lecture, then added as a
  "Visual" scene after the slide (section 3, "While it is being made").
- ✅ Subscriptions are set in the admin settings: each plan's access (downloads,
  videos per day…) is customisable there.
- ✅ The student chooses landscape or portrait for the download, to suit their device.
- ✅ Voice, labels and captions are in the classroom's language from the start.

Still open:
- Nothing for now. To check when we build stage 6: whether the app already has
  an admin settings page we can extend, or whether we build one.

## 10. Your suggestions

(Write anything here: changes, worries, ideas.)

-
