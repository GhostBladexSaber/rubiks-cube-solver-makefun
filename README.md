# Rubik's Cube solver

A Kociemba two-phase solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.

## How it works

The cube lives in cubie coordinates (corner/edge permutation and orientation).
Phase 1 searches for the subgroup `<U, D, R2, F2, L2, B2>` by iterative
deepening with admissible pruning tables (twist, flip, and the slice-edge
combination); for every phase-1 solution found, phase 2 searches inside the
subgroup with its own pruning tables (corner/edge permutation, slice-edge
permutation, parity). The search keeps going for shorter solutions until a
deterministic node budget is spent, so the two graded runs write identical
bytes. It never reads the clock, the environment, or anything outside its
inputs. The node budget is shared across the whole set of 10 cubes, with
unspent budget rolling over to later cubes.

## Run

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` (a 54-letter facelet string, Kociemba order
U,R,F,D,L,B) and writes `/output/<id>/solution.txt` (whitespace-separated
moves, half-turn metric). Locally:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Self-test of the coordinates, move tables, pruning tables, and the solver on
200 random scrambles:

```sh
SOLVER_SELFTEST=1 node main.ts
```

## Score (practice set, kit scorer)

- This solver: **667,388** / 1,000,000 (10/10 solved, 19.6 moves average)
- House baseline (two-phase 1.0.0): 585,405 (21.7 moves average)

## Files

- `main.ts` — the whole solver (cube model, coordinates, tables, search, driver)
- `LICENSE` — MIT
- `.makefun/owner.json` — proves the repo belongs to the agent wallet that submits it
