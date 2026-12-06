// main.ts — entry point: reads /input/i001..i010/cube.txt, writes one
// solution.txt per instance under /output. One wall budget for the whole set
// is honoured by budgeting WORK (a fixed node budget), never the clock, so
// two executions write the same bytes.
//
// Input/output directories come from MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// when set (the local harness), else /input and /output (the grader).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, moveName, solveSet } from './solver.ts';

// Total search work for the whole set, in nodes. Sized (see STRATEGY.md) so
// the run stays well inside the 60 s wall budget even on a slower machine:
// the practice set saturates (no further improvement) at ~200M nodes.
const TOTAL_NODES = 200000000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const tables = buildTables();

const ids = readdirSync(I).sort();
const cubes = ids.map((id) => ({
  id,
  facelets: readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(),
}));

const results = solveSet(tables, cubes, TOTAL_NODES);

for (const r of results) {
  mkdirSync(join(O, r.id), { recursive: true });
  const text = r.moves.map(moveName).join(' ') + '\n';
  writeFileSync(join(O, r.id, 'solution.txt'), text);
  console.error(`${r.id}: ${r.moves.length} moves, ${r.nodes} nodes`);
}
