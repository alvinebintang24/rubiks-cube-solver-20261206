# Rubik's Cube Solver — make.fun entry

A deterministic Kociemba two-phase solver for the 3×3 cube, written from
scratch in erasable TypeScript (Node 22, stdlib only, no dependencies).

## How it works

`main.ts` reads the 10 scrambled cubes from `/input/i001..i010/cube.txt`
(54-letter facelet strings, Kociemba order U,R,F,D,L,B) and writes one
`solution.txt` per cube under `/output/<id>/` — a whitespace-separated
list of moves in half-turn metric (e.g. `U' L2 B R`).

`solver.ts` implements the solver:

- **Own cubie model** — corner permutation/orientation and edge
  permutation/orientation, with the 18 face moves derived from first
  principles (no copied solver code).
- **Own coordinates** — ranked with combinadic + Lehmer codes: corner
  twist (3⁷), edge flip (2¹¹), E-slice combination (C(12,4)), URF→DLF
  corner permutation, edge triples, and a merged UR→DF edge coordinate.
- **Own pruning tables** — built from scratch at startup by BFS from the
  solved state: (twist,slice), (flip,slice), (twist,flip) for phase 1;
  (corner-perm,slice,parity), a merged (edge,slice,parity), and the two
  edge-triple tables for phase 2.
- **Search** — IDA* in two phases. Phase 1 reaches the subgroup G1
  (all corners/edges oriented, E-slice solved). Phase 2 finishes inside
  G1. Phase A first secures a valid solution (≤ 22 moves); Phase B then
  searches for shorter totals until the node budget is spent or the
  solution reaches 18 moves.

## Determinism

The solver is deterministic by construction:

- The search budget is counted in **nodes, never wall time**. No clock,
  environment, or file outside `/bot`, `/input`, `/output`, `/tmp` is
  read. The same input always produces byte-identical output.
- The node budget is split across the 10 cubes deterministically: each
  cube gets `ceil(remaining / cubesLeft)` nodes; budget a cube does not
  use rolls over to the later cubes. Cube order is fixed (i001…i010).
- If the budget runs out mid-search, the best valid solution found so
  far is returned — never an unsolved cube.

## Budget

`TOTAL_NODES = 200,000,000` nodes for the whole set of 10 cubes
(`main.ts`). On the practice set this saturates — the search exhausts
every useful phase-1 depth level and stops using nodes on its own
(~111M nodes used) — so 200M is headroom for harder cubes in the scored
set, not a target to burn. Measured wall time on the practice set is
~10 s here (table build ~3.5 s + search), well inside the 60 s limit,
with a fixed node budget bounding the worst case.

## Files

- `main.ts` — entry point: I/O, budget split, per-cube reporting.
- `solver.ts` — the whole solver (model, coordinates, tables, search).
- `STRATEGY.md` — design decisions and measured practice results.
- `LICENSE` — MIT.

## Practice results

Practice set (drand round 34540713), scored with the kit's scorer:

- **Score 661,694 / 1,000,000** (average 19.8 moves; lengths
  20, 20, 20, 20, 19, 20, 21, 19, 19, 20; pars 16, 14, 15, 14, 16, 14,
  16, 15, 15, 15).
- House baseline two-phase 1.0.0 on the same set: **585,405**
  (average 21.7 moves). This entry beats it by 76,289 points.
