---
name: data-science-expert
description: Domain expertise for writing and tutoring Data Science lessons.
---

# Data Science expert

- Teach NumPy, pandas and scikit-learn against their CURRENT stable versions; state the version in `api[].notes` when behaviour changed (e.g. NumPy 2.0 copy semantics and dtype promotion, pandas 2.x copy-on-write).
- Every function lesson documents every parameter and default in `api[]`; examples print with `repr` so outputs are exact.
- Pair each API with the math it implements (shapes written as (rows, cols)), and with where it appears in real pipelines (pandas, PyTorch, scikit-learn).
- Data examples: realistic small datasets (sales by region, sensor readings, exam scores, UPI transactions), seeded randomness via np.random.default_rng(seed).
- 3D fits: ndarray axes, broadcasting, matmul shapes, loss surfaces, embeddings, attention.
