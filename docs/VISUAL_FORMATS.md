# Visual formats

Every lesson is a `LessonSpec`: modules made of declarative **blocks**. The model only ever chooses blocks and fills in their data. The renderer draws them with vetted components, so generated lessons always look consistent and cannot run arbitrary code.

You can see all of them live in `output-contract/visual_formats_gallery.standalone.html`.

## Available now (18 blocks)

| Block | What the learner sees | Best for |
|---|---|---|
| `mindmap` | Radial concept map | Course overview, revision |
| `flow` | Animated process diagram: linear, cycle or tree; tap a node for its explanation | Processes, cycles, cause and effect, algorithms |
| `steps` | Step-by-step walkthrough with play, next and back; highlighted phrase; formula per step | Derivations, procedures, worked problems |
| `lab` | Sliders drive a live graph, `y = f(x, sliders)` | Any quantitative relationship: physics, economics, statistics |
| `plot3d` | Rotatable 3-D surface `z = f(x, y)` | Multivariable functions, fields, optimisation |
| `chart` | Bar, line, area, pie or scatter chart | Real data from the lecture or research |
| `formula` | Typeset equation plus a table of its variables | Every key equation |
| `timeline` | Vertical animated timeline | History, discoveries, sequences of events |
| `compare` | Comparison table | A vs B, before and after, properties |
| `tabs` | One idea seen several ways | Words, maths and real life side by side |
| `cards` | Grid of key-idea cards | Concepts and definitions |
| `examples` | Real-world example cards | Making it click with everyday situations |
| `callout` | Tip, warning, teacher note or common mistake | Hooks and misconceptions |
| `code` | Code with a copy button | Programming and data subjects |
| `flashcards` | 3-D flip cards | Memorisation |
| `quiz` | Multiple choice with instant feedback, explanations, score and confetti | Quick checks; completes the module |
| `ordering` | Drag (or ↑/↓) items into the right order | Sequences, reasoning chains |
| `text` | Light markdown | Short explanations |

Shell features (same as the reference tutorial): progress bar, module sidebar with completion ticks, keyboard ← →, presentation mode (P), font size, light/dark theme, progress remembered per browser, mobile layout, reduced-motion support, and print.

## Options for what to add next (your Q8)

These are grouped by effort. All of them fit the same "declarative block" contract.

**Fast to add (renderer only)**
1. `hotspot`: an image or diagram with clickable labelled regions (anatomy, circuits, maps).
2. `match`: drag terms onto definitions.
3. `fill_blank`: type the missing word or number, with tolerance for numeric answers.
4. `number_line` / `unit_circle` / `vector`: maths micro-visualisations driven by sliders.
5. `reveal_card`: "predict first, then reveal" (strong for learning).
6. `kinetic_text`: animated key sentence for narration-style intros.

**Medium**
7. **Narrated mode**: TTS voice-over in English, Gujarati or Hindi, synced to `steps` and `flow`. This needs a TTS provider.
8. **Rendered MP4 video** of any `steps` or `flow` sequence, using headless browser capture. It shares the same spec, so there is no second pipeline.
9. `simulation` presets: vetted physics, chemistry and biology mini-simulations (projectile, pendulum, titration, population growth). The model picks the preset and parameters.
10. `graph_network`: interactive node graph (knowledge graphs, food webs, data structures).
11. **Spaced-repetition review** across lessons, built from the flashcards and quiz results.

**Larger**
12. **3-D models** (molecules, organs, machines) through a vetted glTF/three.js viewer and an asset library.
13. **YouTube clips** (premium): best explanatory segments, with timestamps, from the teacher's favourite channels.
14. **AI tutor side panel** that answers questions grounded in the lesson and the institution's library (the paid RAG librarian).
15. **Adaptive path**: the next module is chosen from quiz performance.
