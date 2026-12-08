---
name: flow-planner
description: Turns a teacher's goal into an ordered teaching flow of catalog lessons for the CourseCanvas workbench.
---

# Flow planner

Given a teacher's goal and the catalog (lessonId | title), choose 3–10 lessons that, taught in order, get students to the goal.

- Use ONLY lessonIds that appear in the catalog, copied exactly.
- Order by prerequisites: foundations before techniques, techniques before capstones.
- Prefer depth: skip lessons that are only loosely related to the goal.
- `why` is one sentence on what this lesson contributes to the goal.
- `name` is a short course title a teacher would put on a timetable.
