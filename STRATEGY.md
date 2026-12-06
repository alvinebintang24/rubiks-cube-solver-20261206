# Strategy

## Goal

Beat the house baseline (two-phase 1.0.0, ~21-move solutions,
585,405 on the practice set) by finding shorter solutions. Scoring is
`200 + 800·min(1, par/moves)²` per cube, par = scramble length − 2
(14–16), so every move saved below 22 is worth real points
(~572 at 22 moves, ~650 at 20, ~767 at 19).

## Design: Kociemba two-phase, written from scratch

No solver library is used. The cubie model, the 18 moves, the
coordinates, the move tables, the BFS pruning tables, and the IDA*
search are all my own code. The kit's `generator/subject/cube.mjs`
was used only as a reference for the move definitions, and the model
was validated against it (every move, every 4× identity, random-cube
round trips).

### Phase 1 — reach G1

IDA* from the scrambled cube to the subgroup G1 (corners and edges
oriented, E-slice in place), guided by the tightest available lower
bound:

```
dist1 = max( (twist, slice), (flip, slice), (twist, flip) )
```

The three tables are 2187×495, 2048×495, and 2187×2048 entries, each
max depth 9, built by BFS from the solved state at startup. The
(twist, flip) table was added last: it cut total node use on the
practice set from ~173M to ~111M and quadrupled the number of
phase-1 prefixes tried on the hard cubes, at the cost of ~2 s of
build time. It did not change the practice score (the cubes were
already saturated), but it buys headroom on the unseen scored set.

### Phase 2 — finish inside G1

IDA* restricted to the 10 G1 moves, guided by the max of five tables:

- `(corner-perm, slice, parity)` — 20160×24×2, max depth 14.
- `(merged edge UR→DF, slice, parity)` — the strongest table; merging
  the edge coordinate with slice and parity couples the parts that
  the separate tables treat independently.
- `(edge triple A, slice)` and `(edge triple B, slice)` — 1320×24 each.
- `(edge triple A, edge triple B)` — 1320×1320, max depth 8; only the
  20,160 consistent pairs are reachable.

A subtle bug caught during development: the B triple's solved
coordinate is **114**, not 0 (edges UB, DR, DF sit at positions 3, 4,
5 on the solved cube), so its tables must BFS from 114, not 0.
Starting from 0 measures distance to the wrong goal.

### Search order and the skip rule

Phase A finds the first solution ≤ 22 moves (the baseline's level),
recording which phase-1 prefixes it already proved. Phase B then
re-enumerates phase-1 prefixes **level by level** (exact depth d1,
ascending), skipping the prefixes Phase A already covered, and tries
phase 2 on each. Level-by-level matters: a single depth-first
traversal yields deep prefixes in the first subtree before shallow
ones elsewhere, and shallow prefixes are the ones that pay off.
Re-enumeration costs only ~11% because each level's tree is ~10× the
previous one.

A prefix whose last move is a G1 move (U, D, U2, D2, U', D') is never
tried: the same total is reachable from the shorter split (the last
move moves into phase 2), so it is covered by the shallower prefix.

The search stops improving a cube when its solution reaches 18 moves,
or when no phase-1 level `d1` with `d1 + 8 ≤ bestLen` remains (a
phase-2 completion needs at least ~7 moves; deeper levels cannot
improve the total).

### Budget: work, never time

- `TOTAL_NODES = 200,000,000` for all 10 cubes. Each cube gets
  `ceil(remaining / cubesLeft)`; unused budget rolls over. The split
  is deterministic and order-fixed (i001…i010).
- `PHASE_A_CAP = 4,000,000` nodes to secure a first valid solution;
  if that fails, the cube's whole share is retried (the hardest
  practice cube needs ~2.9M nodes for phase A, the baseline ~2.6M).
- Phase-B phase-2 attempts are capped at `PER_ATTEMPT_CAP = 30,000`
  nodes each (in practice almost never hit: aborts ≈ 0).
- Measured: the practice set saturates at ~111M nodes used of the
  200M budget; 300M scored identically to 200M. The budget is
  headroom for harder scored cubes.

## Measured results (practice set)

| Run | Score | Avg len |
| --- | --- | --- |
| House baseline two-phase 1.0.0 | 585,405 | 21.7 |
| This entry, 30M nodes | 614,088 | 20.9 |
| This entry, 60M nodes | 640,600 | 20.3 |
| This entry, 200M nodes (no twist/flip table) | 661,694 | 19.8 |
| This entry, 200M nodes (with twist/flip table) | **661,694** | **19.8** |

Final practice lengths: 20, 20, 20, 20, 19, 20, 21, 19, 19, 20
(pars 16, 14, 15, 14, 16, 14, 16, 15, 15, 15).

## What did not work

- **Single-DFS phase-B traversal** (yield each prefix the first time
  its path reaches G1): scored 636,974 at 60M — worse prioritisation
  than level-by-level, because deep prefixes in the first subtree are
  yielded before shallow ones elsewhere. Reverted.
- **maxD1 = d1min + 2**: scored 621,380 at 60M — most useful prefixes
  live at d1min + 3 / +4, not near d1min. Reverted to d1min + 4.
- **More budget past 200M**: 300M scored identically to 200M. The
  cubes exhaust their useful phase-1 levels; the limit is the search,
  not the budget.
- **Deeper phase-1 levels for a 20-move cube**: the bound
  `d1 + 8 ≤ bestLen` already covers every level that can improve the
  total; a phase-2 completion under 7 moves is essentially impossible
  (a random G1 state is ~10 moves from solved).

## Known limits

- The search saturates: several practice cubes sit at 20 moves with
  their useful phase-1 space exhausted. Further gains would need a
  fundamentally stronger phase-1 bound or a different search (e.g.
  symmetry-reduced optimal search), not more nodes.
- i007 (21 moves, par 16) has by far the largest phase-1 tree; it
  consumes the most budget and still does not improve.
