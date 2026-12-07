# Rubik's Cube Solver — 6 December 2026

Entry for the make.fun bounty **“Build the best Rubik's Cube solver, 6 December 2026”** ([make.fun/bounty/rubiks-cube-solver-01-run-20261206](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)).

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/IPuDong/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/IPuDong/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

## What this program does

`main.ts` (Node 22, no dependencies, no network) reads each scrambled cube
from `/input/<id>/cube.txt` (a 54-letter facelet string in Kociemba's order)
and writes the shortest solution it finds to `/output/<id>/solution.txt`
(moves separated by white space, half-turn metric). One run answers all ten
instances of a set in about 15 seconds, well inside the 60-second wall.

## How it solves

Herbert Kociemba's two-phase algorithm, implemented here from the published
algorithm: cubie coordinates (corner twist, edge flip, slice, permutation
coordinates), move tables and pruning tables built at startup, and an
iterative-deepening search that first reaches the subgroup
`<U, D, R2, F2, L2, B2>` and then solves inside it.

Three things make it stronger than the house baseline (make.fun's own
two-phase 1.0.0, which stops at its first solution of at most 22 moves):

1. **It does not stop at its first solution.** It keeps searching for
   shorter ones until a deterministic node budget is spent.
2. **It solves six views of each cube.** Three choices of the U/D axis
   (U/D, F/B, R/L up), each on the cube and on its inverse (inverting the
   inverse's solution solves the original), and keeps the shortest.
3. **It budgets by search nodes only, never by the clock**, so two runs on
   the same set write identical bytes.

`cube.mjs` is the competition kit's shared cube model (MIT, from cubejs);
the two-phase search in `solver.mjs` is an original implementation written
for this entry.

## How to run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Two runs produce identical bytes.

## Test results (real runs, official scorer)

Practice set (kit's `practice/`, scored with the kit's own `program/scorer`):

| | score | total moves |
| --- | --- | --- |
| This solver | **700,906** | 191 |
| House baseline (two-phase 1.0.0) | 585,405 | 217 |

All 10 practice cubes solved (19, 20, 20, 19, 19, 19, 20, 19, 20, 16 moves).
Determinism checked: two runs write byte-identical outputs.

Three further unseen sets of 10 random 16–18-move scrambles each (drawn with
the kit's own scramble rule), scored the same way: **708,326**, **724,367**,
**733,368** — all 10/10 solved, ~15 s each.
