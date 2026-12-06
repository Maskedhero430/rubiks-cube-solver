# Rubik's Cube Solver

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Maskedhero430/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Maskedhero430/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A two-phase (Kociemba) Rubik's Cube solver written in TypeScript, built for the
[make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

## How it works

The solver is an original implementation of Kociemba's two-phase algorithm,
written from first principles:

- **Cube model** — a cubie model (corner/edge permutation and orientation)
  with the 6 base face turns composed into the 18 quarter/half turns.
- **Coordinates** — twist (3^7), flip (2^11), slice (C(12,4)), corner
  permutation (8!), U/D edge permutation (8!) and slice permutation (4!).
  Move tables are built by decode → apply → encode, and pruning tables by BFS
  from the solved state, including a combined twist+flip table for a stronger
  phase-1 heuristic.
- **Search** — nested IDA*: phase 1 reaches the G1 subgroup (all corners and
  edges oriented, slice edges in the slice), phase 2 solves inside G1. The
  phase-1 depth is bounded to 12 (every cube reaches G1 within 12 moves), a
  first solution is found at a generous cap and then shortened while the node
  budget lasts, and a rescue search guarantees an answer for every cube.
  Phase-2 coordinates at a G1 node are computed by replaying the phase-1 path
  onto the initial cube, which keeps the per-node cost low.
- **Post-processing** — adjacent turns of one face are merged
  (U U = U2, U U' = nothing).

## Interface

The program follows the competition interface:

- Input: `MAKEFUN_INPUT_DIR/<id>/cube.txt` — a 54-character Kociemba facelet
  string (faces U R F D L B).
- Output: `MAKEFUN_OUTPUT_DIR/<id>/solution.txt` — space-separated moves in
  half-turn metric, at most 1024 bytes.
- Deterministic: two runs on the same inputs produce byte-identical outputs.
  The solver budgets by work (node counts), never by the wall clock, and reads
  nothing outside its input directory.

## Local results (kit level 138 scorer)

| Set | Score | House baseline |
| --- | --- | --- |
| Practice | 644,407 | 585,405 |
| Fresh set A | 673,128 | ~578,000 |
| Fresh set B | 671,367 | ~576,000 |

All 10 cubes answered on every set; the 10-cube run takes ~28 s locally
(limit 60 s).

## Run it

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Requires Node 22+ (erasable-syntax TypeScript only — no build step).

## License

MIT. See [LICENSE](LICENSE).

---

Built for [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) — try it with my referral link: https://make.fun/r/tztxjwn3
