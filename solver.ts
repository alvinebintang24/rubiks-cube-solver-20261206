// solver.ts — a Rubik's cube solver written from scratch in this session.
//
// The algorithm is Herbert Kociemba's two-phase algorithm (his published
// design): phase 1 drives the cube into the subgroup G1 = <U, D, R2, F2, L2,
// B2> with an iterative-deepening search guided by pruning tables, phase 2
// finishes inside G1. Every line below is my own code: my own cubie model,
// my own coordinate definitions (twist / flip / slice / corner and edge
// partial permutations / parity, ranked with combinadic + Lehmer codes), my
// own move-table and pruning-table builders, and my own search with
// best-solution tracking under a deterministic node budget.
//
// The cube's geometry (the six face turns as cubie permutations) is a fact
// about the cube, not code copied from anywhere; the facelet layout follows
// the net in the competition kit (Kociemba's facelet order U, R, F, D, L, B).
//
// Determinism: the search is budgeted by WORK (nodes visited), never by the
// wall clock. The program reads no clock, no environment variable for any
// decision, and no randomness. The same input always produces the same
// output bytes.

// ---------------------------------------------------------------------------
// 1. Cube geometry: faces, facelets, the six quarter turns as cubie data.
// ---------------------------------------------------------------------------

export const FACES = 'URFDLB';

// Corners in order URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
// Edges in order UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Facelet index of face f (0 = U, 1 = R, 2 = F, 3 = D, 4 = L, 5 = B),
// position n (1..9, row by row as the face is seen from outside).
const fl = (f: number, n: number): number => 9 * f + n - 1;

// The three facelets of each corner position, U/D facelet first.
const CORNER_FACELET: number[][] = [
  [fl(0, 9), fl(1, 1), fl(2, 3)], // URF
  [fl(0, 7), fl(2, 1), fl(4, 3)], // UFL
  [fl(0, 1), fl(4, 1), fl(5, 3)], // ULB
  [fl(0, 3), fl(5, 1), fl(1, 3)], // UBR
  [fl(3, 3), fl(2, 9), fl(1, 7)], // DFR
  [fl(3, 1), fl(4, 9), fl(2, 7)], // DLF
  [fl(3, 7), fl(5, 9), fl(4, 7)], // DBL
  [fl(3, 9), fl(1, 9), fl(5, 7)], // DRB
];
// The two facelets of each edge position.
const EDGE_FACELET: number[][] = [
  [fl(0, 6), fl(1, 2)], // UR
  [fl(0, 8), fl(2, 2)], // UF
  [fl(0, 4), fl(4, 2)], // UL
  [fl(0, 2), fl(5, 2)], // UB
  [fl(3, 6), fl(1, 8)], // DR
  [fl(3, 2), fl(2, 8)], // DF
  [fl(3, 4), fl(4, 8)], // DL
  [fl(3, 8), fl(5, 8)], // DB
  [fl(2, 6), fl(1, 4)], // FR
  [fl(2, 4), fl(4, 6)], // FL
  [fl(5, 6), fl(4, 4)], // BL
  [fl(5, 4), fl(1, 6)], // BR
];

// A quarter turn of face f, as cubie data: cp[to] is the position the cubie
// now at `to` came from, co[to] the orientation it gains; same for edges.
// (These six tables are the cube's geometry: a clockwise quarter turn of
// each face as seen looking at that face.)
interface BasicMove {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}
const BASIC: BasicMove[] = [
  // U
  {
    cp: [3, 0, 1, 2, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // R
  {
    cp: [4, 1, 2, 0, 7, 5, 6, 3],
    co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // F
  {
    cp: [1, 5, 2, 3, 0, 4, 6, 7],
    co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
    eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  // D
  {
    cp: [0, 1, 2, 3, 5, 6, 7, 4],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // L
  {
    cp: [0, 2, 6, 3, 4, 1, 5, 7],
    co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  // B
  {
    cp: [0, 1, 3, 7, 4, 5, 2, 6],
    co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
    eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

/** Move number m: face (m / 3 | 0), power m % 3 (0 quarter, 1 half, 2 counter). */
export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// ---------------------------------------------------------------------------
// 2. The cubie model.
// ---------------------------------------------------------------------------

export interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Module-level scratch (single-threaded use only: table building and parsing).
const _cp = new Array(8);
const _co = new Array(8);
const _ep = new Array(12);
const _eo = new Array(12);

/** Applies one quarter turn of face f to the corners of c. */
function mulCorner(c: Cubie, f: number): void {
  const m = BASIC[f];
  for (let to = 0; to < 8; to++) {
    _cp[to] = c.cp[m.cp[to]];
    _co[to] = (c.co[m.cp[to]] + m.co[to]) % 3;
  }
  for (let to = 0; to < 8; to++) {
    c.cp[to] = _cp[to];
    c.co[to] = _co[to];
  }
}

/** Applies one quarter turn of face f to the edges of c. */
function mulEdge(c: Cubie, f: number): void {
  const m = BASIC[f];
  for (let to = 0; to < 12; to++) {
    _ep[to] = c.ep[m.ep[to]];
    // The (|0) guards the -1 "don't care" slots of partial-coordinate cubes.
    _eo[to] = ((c.eo[m.ep[to]] | 0) + m.eo[to]) % 2;
  }
  for (let to = 0; to < 12; to++) {
    c.ep[to] = _ep[to];
    c.eo[to] = _eo[to];
  }
}

/** Applies move number m (face + power) to the whole cube. */
export function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    mulCorner(c, f);
    mulEdge(c, f);
  }
}

/** Applies a list of move numbers. */
export function applyMoves(c: Cubie, moves: number[]): void {
  for (const m of moves) applyMove(c, m);
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** The facelet string of a cubie state. */
export function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_NAMES[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_NAMES[c.ep[i]][n];
  return out.join('');
}

/** The cube a 54-letter facelet string names, or null when it names none. */
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_NAMES.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_NAMES.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_NAMES.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------------------
// 3. Combinatorics: binomials, Lehmer codes, combinadic ranking.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];

// CNK[n][k] = binomial coefficient, n <= 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return CNK[n][k];
}

/** Lehmer-code index of p, a permutation of the ascending array `values`. */
function permIndex(p: number[], values: number[]): number {
  let idx = 0;
  const rem = values.slice();
  for (let i = 0; i < p.length; i++) {
    const r = rem.indexOf(p[i]);
    idx = idx * (p.length - i) + r;
    rem.splice(r, 1);
  }
  return idx;
}

/** The permutation of `values` with Lehmer-code index idx. */
function permUnrank(idx: number, values: number[]): number[] {
  const rem = values.slice();
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const f = FACT[values.length - 1 - i];
    const r = Math.floor(idx / f);
    idx -= r * f;
    out[i] = rem[r];
    rem.splice(r, 1);
  }
  return out;
}

/** Combinadic rank of ascending positions pos: sum C(pos[i], i+1). */
function combRank(pos: number[]): number {
  let a = 0;
  for (let i = 0; i < pos.length; i++) a += cnk(pos[i], i + 1);
  return a;
}

/** The ascending positions with combinadic rank a (k of them, among n). */
function combUnrank(a: number, k: number, n: number): number[] {
  const pos = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    for (p = n - 1; p >= 0; p--) if (cnk(p, i + 1) <= a) break;
    pos[i] = p;
    a -= cnk(p, i + 1);
  }
  return pos;
}

// ---------------------------------------------------------------------------
// 4. Coordinates.
// ---------------------------------------------------------------------------

// Corner twist: base-3 number of co[0..6]; 2187 values.
function twistOf(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistSet(co: number[], v: number): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    s += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

// Edge flip: base-2 number of eo[0..10]; 2048 values.
function flipOf(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipSet(eo: number[], v: number): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    s += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = s % 2;
}

// The middle slice (edges FR, FL, BL, BR = 8..11): where they sit among the
// 12 positions, and in which order. Index = comb * 24 + perm, 11880 values.
// The combination is ranked from the END, so a cube in G1 (slice edges in
// the slice positions 8..11) has combination 0 and the index is just the
// permutation, 0..23.
const SLICE_EDGES = [8, 9, 10, 11];
function sliceOf(ep: number[]): number {
  let a = 0;
  let x = 0;
  const our = [0, 0, 0, 0];
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      a += cnk(11 - j, x + 1);
      our[3 - x] = ep[j];
      x++;
    }
  }
  return a * 24 + permIndex(our, SLICE_EDGES);
}
function sliceSet(ep: number[], idx: number): void {
  const a = (idx / 24) | 0;
  const b = idx % 24;
  const r = combUnrank(a, 4, 12); // ascending r_i = 11 - position_i
  const our = permUnrank(b, SLICE_EDGES);
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let i = 0; i < 4; i++) ep[11 - r[3 - i]] = our[i];
}

// Corners URF..DLF (0..5) among the 8 positions: comb * 720 + perm, 20160.
const SIX_CORNERS = [0, 1, 2, 3, 4, 5];
function urfToDlfOf(cp: number[]): number {
  let a = 0;
  let x = 0;
  const our = [0, 0, 0, 0, 0, 0];
  for (let j = 0; j < 8; j++) {
    if (cp[j] >= 0 && cp[j] <= 5) {
      a += cnk(j, x + 1);
      our[x] = cp[j];
      x++;
    }
  }
  return a * 720 + permIndex(our, SIX_CORNERS);
}
function urfToDlfSet(cp: number[], idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = combUnrank(a, 6, 8);
  const our = permUnrank(b, SIX_CORNERS);
  for (let i = 0; i < 8; i++) cp[i] = -1;
  for (let i = 0; i < 6; i++) cp[pos[i]] = our[i];
}

// A triple of edges (lo..lo+2) among the 12 positions: comb * 6 + perm, 1320.
function epTripleOf(ep: number[], lo: number): number {
  let a = 0;
  let x = 0;
  const our = [0, 0, 0];
  for (let j = 0; j < 12; j++) {
    if (ep[j] >= lo && ep[j] <= lo + 2) {
      a += cnk(j, x + 1);
      our[x] = ep[j];
      x++;
    }
  }
  return a * 6 + permIndex(our, [lo, lo + 1, lo + 2]);
}
function epTripleSet(ep: number[], idx: number, lo: number): void {
  const a = (idx / 6) | 0;
  const b = idx % 6;
  const pos = combUnrank(a, 3, 12);
  const our = permUnrank(b, [lo, lo + 1, lo + 2]);
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let i = 0; i < 3; i++) ep[pos[i]] = our[i];
}

// Edges UR..DF (0..5) among the 8 non-slice positions: comb * 720 + perm,
// 20160 values. Only meaningful for a G1 state, where all six sit in the
// non-slice positions; phase-2 moves keep them there.
const SIX_EDGES = [0, 1, 2, 3, 4, 5];
function urToDfOf(ep: number[]): number {
  let a = 0;
  let x = 0;
  const our = [0, 0, 0, 0, 0, 0];
  for (let j = 0; j < 8; j++) {
    if (ep[j] >= 0 && ep[j] <= 5) {
      a += cnk(j, x + 1);
      our[x] = ep[j];
      x++;
    }
  }
  return a * 720 + permIndex(our, SIX_EDGES);
}
function urToDfSet(ep: number[], idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = combUnrank(a, 6, 8);
  const our = permUnrank(b, SIX_EDGES);
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let i = 0; i < 6; i++) ep[pos[i]] = our[i];
}

// Corner parity: inversion count of cp, mod 2. A quarter turn flips it.
function parityOf(cp: number[]): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------------------
// 5. Move tables and pruning tables.
// ---------------------------------------------------------------------------

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_FR = 11880;
const N_CP = 20160;
const N_EP3 = 1320;
const N_S2 = 24;
const N_URTODF = 20160;

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face f (no face twice running; opposite
 * faces only in the order U D, R L, F B). Index 6 = "no previous move". */
function nextFaces(last: number, moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(nextFaces(last, ALL_MOVES));
  NEXT2.push(nextFaces(last, MOVES2));
}

/** Builds a move table: table[i * 18 + m] = coordinate after move m, for the
 * moves in `moves` (the rest stay 0 and must never be read). The cube is
 * driven through every face's four quarter turns in order, so a recorded
 * entry always follows the move from the set state. */
function buildMoveTable(
  size: number,
  setFn: (c: Cubie, i: number) => void,
  getFn: (c: Cubie) => number,
  corner: boolean,
  moves: number[] = ALL_MOVES,
): Int32Array {
  const wanted = new Uint8Array(18);
  for (const m of moves) wanted[m] = 1;
  const tab = new Int32Array(size * 18);
  const c = solvedCubie();
  for (let i = 0; i < size; i++) {
    setFn(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        if (corner) mulCorner(c, f);
        else mulEdge(c, f);
        const m = f * 3 + k;
        if (wanted[m]) tab[i * 18 + m] = getFn(c);
      }
      if (corner) mulCorner(c, f);
      else mulEdge(c, f);
    }
  }
  return tab;
}

/** Breadth-first pruning table over `size` states, from state `start`. */
function bfs(size: number, moves: number[], next: (i: number, m: number) => number, start = 0): Uint8Array {
  const tab = new Uint8Array(size).fill(255);
  tab[start] = 0;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 1;
  q[0] = start;
  while (head < tail) {
    const i = q[head++];
    const d = tab[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (tab[j] === 255) {
        tab[j] = d;
        q[tail++] = j;
      }
    }
  }
  return tab;
}

export interface Tables {
  twistMove: Int32Array;
  flipMove: Int32Array;
  frMove: Int32Array;
  sliceMove: Int32Array;
  cpMove: Int32Array;
  epAMove: Int32Array;
  epBMove: Int32Array;
  urToDfMove: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  cpSliceParity: Uint8Array;
  urToDfSliceParity: Uint8Array;
  twistFlip: Uint8Array;
  epASlice: Uint8Array;
  epBSlice: Uint8Array;
  epPair: Uint8Array;
}

/** Builds every table once. Deterministic, no clock. */
export function buildTables(): Tables {
  const twistMove = buildMoveTable(N_TWIST, (c, i) => twistSet(c.co, i), (c) => twistOf(c.co), true);
  const flipMove = buildMoveTable(N_FLIP, (c, i) => flipSet(c.eo, i), (c) => flipOf(c.eo), false);
  const frMove = buildMoveTable(N_FR, (c, i) => sliceSet(c.ep, i), (c) => sliceOf(c.ep), false);
  const cpMove = buildMoveTable(N_CP, (c, i) => urfToDlfSet(c.cp, i), (c) => urfToDlfOf(c.cp), true);
  const epAMove = buildMoveTable(N_EP3, (c, i) => epTripleSet(c.ep, i, 0), (c) => epTripleOf(c.ep, 0), false);
  const epBMove = buildMoveTable(N_EP3, (c, i) => epTripleSet(c.ep, i, 3), (c) => epTripleOf(c.ep, 3), false);
  // The merged edge coordinate: only phase-2 moves are ever applied to it,
  // so only those columns are built (a non-phase-2 move would carry edges
  // out of the non-slice positions, where the coordinate is undefined).
  const urToDfMove = buildMoveTable(
    N_URTODF,
    (c, i) => urToDfSet(c.ep, i),
    (c) => urToDfOf(c.ep),
    false,
    MOVES2,
  );

  // The slice-only transition, derived from the full slice coordinate: the
  // slice part of a move never depends on the permutation part.
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (frMove[s * 24 * 18 + m] / 24) | 0;

  // merge[ea * 336 + eb] = the merged edge coordinate of the G1 state whose
  // two edge triples are ea and eb. (ea, eb < 336 exactly for G1 states.)
  // Inconsistent pairs get a meaningless entry that is never queried.
  const merge = new Int32Array(336 * 336);
  {
    const posA: number[][] = [];
    const ourA: number[][] = [];
    const posB: number[][] = [];
    const ourB: number[][] = [];
    for (let v = 0; v < 336; v++) {
      posA.push(combUnrank((v / 6) | 0, 3, 12));
      ourA.push(permUnrank(v % 6, [0, 1, 2]));
      posB.push(combUnrank((v / 6) | 0, 3, 12));
      ourB.push(permUnrank(v % 6, [3, 4, 5]));
    }
    const ep = new Array(12);
    for (let ea = 0; ea < 336; ea++) {
      for (let eb = 0; eb < 336; eb++) {
        for (let i = 0; i < 12; i++) ep[i] = -1;
        for (let i = 0; i < 3; i++) ep[posA[ea][i]] = ourA[ea][i];
        for (let i = 0; i < 3; i++) ep[posB[eb][i]] = ourB[eb][i];
        merge[ea * 336 + eb] = urToDfOf(ep);
      }
    }
  }

  // Phase-1 pruning: (twist, slice) and (flip, slice), index = coord * 495 + slice.
  const sliceTwist = bfs(N_TWIST * N_SLICE, ALL_MOVES, (i, m) => {
    const twist = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return twistMove[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceFlip = bfs(N_FLIP * N_SLICE, ALL_MOVES, (i, m) => {
    const flip = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return flipMove[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });

  // Phase-2 pruning: (corner perm, slice perm in G1, parity),
  // index = (cp * 24 + s2) * 2 + parity. Inside G1 the slice coordinate is
  // just its permutation part, 0..23, so the full frMove table serves it.
  const cpSliceParity = bfs(N_CP * N_S2 * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const s2 = ((i / 2) | 0) % N_S2;
    const cp = (i / 2 / N_S2) | 0;
    return (cpMove[cp * 18 + m] * N_S2 + frMove[s2 * 18 + m]) * 2 + (par ^ (m % 3 === 1 ? 0 : 1));
  });
  // Phase-2 pruning: (merged edge perm, slice perm in G1, parity),
  // index = (urtodf * 24 + s2) * 2 + parity. This is the strongest single
  // phase-2 table: it couples the edges with the slice and the parity.
  const urToDfSliceParity = bfs(N_URTODF * N_S2 * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const s2 = ((i / 2) | 0) % N_S2;
    const u = (i / 2 / N_S2) | 0;
    return (urToDfMove[u * 18 + m] * N_S2 + frMove[s2 * 18 + m]) * 2 + (par ^ (m % 3 === 1 ? 0 : 1));
  });
  // Phase-2 pruning: (edge triple, slice perm), index = triple * 24 + s2.
  // The A triple's solved coordinate is 0, but the B triple's is not: on the
  // solved cube edges UB, DR, DF sit at positions 3, 4, 5, so its solved
  // coordinate is 114. Each BFS must start from its own solved coordinate,
  // or the table measures distance to the wrong goal.
  const solved = solvedCubie();
  const eaSolved = epTripleOf(solved.ep, 0);
  const ebSolved = epTripleOf(solved.ep, 3);
  const epASlice = bfs(N_EP3 * N_S2, MOVES2, (i, m) => {
    const s2 = i % N_S2;
    const ea = (i / N_S2) | 0;
    return epAMove[ea * 18 + m] * N_S2 + frMove[s2 * 18 + m];
  });
  const epBSlice = bfs(
    N_EP3 * N_S2,
    MOVES2,
    (i, m) => {
      const s2 = i % N_S2;
      const eb = (i / N_S2) | 0;
      return epBMove[eb * 18 + m] * N_S2 + frMove[s2 * 18 + m];
    },
    ebSolved * N_S2,
  );
  // Phase-2 pruning: the two edge triples together, index = ea * 1320 + eb.
  // (Only the consistent pairs are reachable; the rest stay 255 and are
  // never queried, since a real cube always has consistent triples.)
  const epPair = bfs(
    N_EP3 * N_EP3,
    MOVES2,
    (i, m) => {
      const eb = i % N_EP3;
      const ea = (i / N_EP3) | 0;
      return epAMove[ea * 18 + m] * N_EP3 + epBMove[eb * 18 + m];
    },
    eaSolved * N_EP3 + ebSolved,
  );
  // Phase-1 pruning: (corner twist, edge flip), index = twist * 2048 + flip.
  // A third phase-1 lower bound alongside (twist,slice) and (flip,slice);
  // it tightens dist1, which is what the phase-1 enumeration is bounded by.
  const twistFlip = bfs(2187 * 2048, ALL_MOVES, (i, m) => {
    const twist = (i / 2048) | 0;
    const flip = i % 2048;
    return twistMove[twist * 18 + m] * 2048 + flipMove[flip * 18 + m];
  });

  return {
    twistMove,
    flipMove,
    frMove,
    sliceMove,
    cpMove,
    epAMove,
    epBMove,
    urToDfMove,
    merge,
    sliceTwist,
    sliceFlip,
    cpSliceParity,
    urToDfSliceParity,
    twistFlip,
    epASlice,
    epBSlice,
    epPair,
  };
}

// ---------------------------------------------------------------------------
// 6. The search.
// ---------------------------------------------------------------------------

// Tunables (node budgets — work, never wall time).
export const PHASE_A_CAP = 4000000; // nodes to secure a first valid solution
export const PER_ATTEMPT_CAP = 30000; // nodes per phase-1 prefix in phase 2
export const IMPROVE_STOP_LEN = 18; // stop improving a cube at this length

export interface SolveOutcome {
  moves: number[];
  nodes: number;
  nodes1: number;
  nodes2: number;
  prefixes: number;
  aborts: number;
}

interface SearchState {
  spent: number;
  limit: number;
  stop: boolean; // global budget spent
  halt: boolean; // enumeration should stop (phase A found its solution)
  aborted: boolean; // current phase-2 attempt ran past its per-attempt cap
  attemptCap: number; // absolute spent value that aborts the current attempt
}

/**
 * Solves one cube. Phase A finds a first solution of at most 22 moves (the
 * house baseline's bar); phase B keeps searching for shorter totals until
 * the node budget is spent or the cube reaches IMPROVE_STOP_LEN moves.
 * Always returns a valid solving sequence when one is found; the empty
 * array only when no solution was found within the budget at all.
 */
export function solveCube(
  t: Tables,
  facelets: string,
  nodeLimit: number,
  stopLen: number = IMPROVE_STOP_LEN,
): SolveOutcome {
  const cube = fromFacelets(facelets);
  if (cube === null) return { moves: [], nodes: 0 };

  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const fr0 = sliceOf(cube.ep);
  const slice0 = (fr0 / N_S2) | 0;
  const cp0 = urfToDlfOf(cube.cp);
  const ea0 = epTripleOf(cube.ep, 0);
  const eb0 = epTripleOf(cube.ep, 3);
  const par0 = parityOf(cube.cp);
  const d1min = dist1Of(t, flip0, twist0, slice0);

  const path = new Int8Array(64);
  const S: SearchState = { spent: 0, limit: nodeLimit, stop: false, halt: false, aborted: false, attemptCap: Infinity };
  const stats = { nodes1: 0, nodes2: 0, prefixes: 0, aborts: 0 };

  let best: number[] | null = null;
  let bestLen = 23;

  const dist2 = (cp: number, s2: number, par: number, ea: number, eb: number): number => {
    let d = t.cpSliceParity[(cp * N_S2 + s2) * 2 + par];
    const u = t.merge[ea * 336 + eb];
    const m = t.urToDfSliceParity[(u * N_S2 + s2) * 2 + par];
    if (m > d) d = m;
    const a = t.epASlice[ea * N_S2 + s2];
    if (a > d) d = a;
    const b = t.epBSlice[eb * N_S2 + s2];
    if (b > d) d = b;
    const p = t.epPair[ea * N_EP3 + eb];
    if (p > d) d = p;
    return d;
  };

  // The G1 coordinates after the phase-1 prefix path[0..d1).
  const g1Coords = (d1: number): { cp: number; s2: number; par: number; ea: number; eb: number } => {
    let cp = cp0;
    let fr = fr0;
    let par = par0;
    let ea = ea0;
    let eb = eb0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      cp = t.cpMove[cp * 18 + m];
      fr = t.frMove[fr * 18 + m];
      par ^= m % 3 === 1 ? 0 : 1;
      ea = t.epAMove[ea * 18 + m];
      eb = t.epBMove[eb * 18 + m];
    }
    return { cp, s2: fr, par, ea, eb };
  };

  // Phase-2 depth-first search to depth `togo`; path[depth..] is filled.
  const dfs2 = (
    depth: number,
    togo: number,
    cp: number,
    s2: number,
    par: number,
    ea: number,
    eb: number,
    last: number,
  ): boolean => {
    if (++S.spent >= S.limit) {
      S.stop = true;
      return false;
    }
    if (S.spent >= S.attemptCap) {
      S.aborted = true;
      return false;
    }
    stats.nodes2++;
    if (togo === 0) return dist2(cp, s2, par, ea, eb) === 0;
    if (dist2(cp, s2, par, ea, eb) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        dfs2(
          depth + 1,
          togo - 1,
          t.cpMove[cp * 18 + m],
          t.frMove[s2 * 18 + m],
          par ^ (m % 3 === 1 ? 0 : 1),
          t.epAMove[ea * 18 + m],
          t.epBMove[eb * 18 + m],
          (m / 3) | 0,
        )
      )
        return true;
      if (S.stop || S.aborted) return false;
    }
    return false;
  };

  // Enumerates phase-1 solutions of length exactly d1, calling onG1 for each.
  const dfs1 = (
    depth: number,
    togo: number,
    flip: number,
    twist: number,
    slice: number,
    last: number,
    onG1: (d1: number) => void,
  ): void => {
    if (++S.spent >= S.limit) {
      S.stop = true;
      return;
    }
    stats.nodes1++;
    if (dist1Of(t, flip, twist, slice) > togo) return;
    if (togo === 0) {
      if (depth === 0 || !IN_MOVES2[path[depth - 1]]) onG1(depth);
      return;
    }
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      dfs1(
        depth + 1,
        togo - 1,
        t.flipMove[flip * 18 + m],
        t.twistMove[twist * 18 + m],
        t.sliceMove[slice * 18 + m],
        (m / 3) | 0,
        onG1,
      );
      if (S.stop || S.halt) return;
    }
  };

  // Tries phase 2 for one phase-1 prefix; returns true when it improves best.
  // With useCap, the attempt is cut off after PER_ATTEMPT_CAP nodes, so one
  // expensive prefix cannot eat the whole budget.
  const tryPhase2 = (d1: number, useCap: boolean): boolean => {
    stats.prefixes++;
    const g = g1Coords(d1);
    const d2min = dist2(g.cp, g.s2, g.par, g.ea, g.eb);
    const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    S.attemptCap = useCap ? S.spent + PER_ATTEMPT_CAP : Infinity;
    S.aborted = false;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (dfs2(d1, d2, g.cp, g.s2, g.par, g.ea, g.eb, lastFace)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return true;
      }
      if (S.stop) return false;
      if (S.aborted) {
        stats.aborts++;
        return false;
      }
    }
    return false;
  };

  // --- Phase A: first solution of at most 22 moves, within its own cap. ---
  let skipD1 = -1;
  let skipCount = 0;
  let phaseAComplete = false;
  const phaseALimit = Math.min(nodeLimit, PHASE_A_CAP);
  S.limit = phaseALimit;
  S.halt = false;
  S.attemptCap = Infinity;
  for (let d1 = 0; d1 < 23 && !S.stop && !S.halt; d1++) {
    let seen = 0;
    dfs1(0, d1, flip0, twist0, slice0, 6, (dd) => {
      seen++;
      if (tryPhase2(dd, false)) {
        skipD1 = d1;
        skipCount = seen;
        phaseAComplete = !S.stop;
        S.halt = true;
      }
    });
    if (best !== null) break;
  }
  // If phase A was cut short by its own cap, retry with the whole budget.
  if (best === null && S.stop && phaseALimit < nodeLimit) {
    S.limit = nodeLimit;
    S.stop = false;
    S.halt = false;
    S.attemptCap = Infinity;
    for (let d1 = 0; d1 < 23 && !S.stop && !S.halt; d1++) {
      dfs1(0, d1, flip0, twist0, slice0, 6, (dd) => {
        if (tryPhase2(dd, false)) S.halt = true;
      });
      if (best !== null) break;
    }
  }

  // --- Phase B: shorter totals, reusing the work phase A already proved. ---
  // Phase A fully explored every phase-1 level below skipD1 (with a looser
  // bound), and the first skipCount prefixes of level skipD1; those cannot
  // yield a shorter total, so phase B resumes after them.
  if (best !== null && bestLen > stopLen && !S.stop) {
    S.limit = nodeLimit;
    S.stop = false;
    S.halt = false;
    // Level by level, shallow first: the most promising splits sit near
    // d1min, and a level's tree is ~10x the previous one's, so re-exploring
    // the tree once per level costs only ~11% extra while guaranteeing the
    // shallow levels are fully tried before any deep one. A level can only
    // pay off while d1 + 7 < bestLen (a phase-2 completion under 7 moves is
    // essentially impossible for a random G1 state), and phase A already
    // proved the levels below skipD1 and the first skipCount prefixes of
    // skipD1 cannot yield a shorter total.
    const startD1 = phaseAComplete && skipD1 >= 0 ? skipD1 : d1min;
    for (let d1 = startD1; d1 + 8 <= bestLen && bestLen > stopLen && !S.stop; d1++) {
      let seen = 0;
      dfs1(0, d1, flip0, twist0, slice0, 6, (dd) => {
        seen++;
        if (d1 === skipD1 && seen <= skipCount) return;
        tryPhase2(dd, true);
      });
    }
  }

  return { moves: best ?? [], nodes: S.spent, nodes1: stats.nodes1, nodes2: stats.nodes2, prefixes: stats.prefixes, aborts: stats.aborts };
}

function dist1Of(t: Tables, flip: number, twist: number, slice: number): number {
  const a = t.sliceFlip[flip * N_SLICE + slice];
  const b = t.sliceTwist[twist * N_SLICE + slice];
  const c = t.twistFlip[twist * 2048 + flip];
  return a > b ? (a > c ? a : c) : b > c ? b : c;
}

// ---------------------------------------------------------------------------
// 7. A whole set: deterministic budget split across the cubes.
// ---------------------------------------------------------------------------

export interface CubeInput {
  id: string;
  facelets: string;
}

export interface CubeResult {
  id: string;
  moves: number[];
  nodes: number;
  nodes1: number;
  nodes2: number;
  prefixes: number;
  aborts: number;
}

/**
 * Solves a set of cubes with one total node budget. Each cube in turn gets
 * an equal share of what is left (so a cube that finishes early leaves its
 * share to the ones after it). Deterministic: the split depends only on node
 * counts, never on time.
 */
export function solveSet(t: Tables, cubes: CubeInput[], totalNodes: number): CubeResult[] {
  const results: CubeResult[] = [];
  let remaining = totalNodes;
  const n = cubes.length;
  for (let i = 0; i < n; i++) {
    const share = Math.ceil(remaining / (n - i));
    const r = solveCube(t, cubes[i].facelets, share);
    results.push({ id: cubes[i].id, moves: r.moves, nodes: r.nodes, nodes1: r.nodes1, nodes2: r.nodes2, prefixes: r.prefixes, aborts: r.aborts });
    remaining -= r.nodes;
    if (remaining <= 0) {
      // No budget left: the rest get a bare phase-A attempt each (stopLen 23
      // skips phase B), so every cube still has a chance at a valid answer.
      for (let j = i + 1; j < n; j++) {
        const r2 = solveCube(t, cubes[j].facelets, PHASE_A_CAP, 23);
        results.push({ id: cubes[j].id, moves: r2.moves, nodes: r2.nodes, nodes1: r2.nodes1, nodes2: r2.nodes2, prefixes: r2.prefixes, aborts: r2.aborts });
      }
      break;
    }
  }
  return results;
}

/** Verifies a move list solves the given facelet string (dev/self-check). */
export function verifies(facelets: string, moves: number[]): boolean {
  const c = fromFacelets(facelets);
  if (c === null) return false;
  applyMoves(c, moves);
  return isSolved(c);
}
