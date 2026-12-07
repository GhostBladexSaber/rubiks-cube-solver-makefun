// A Kociemba two-phase Rubik's Cube solver, written from scratch for make.fun's
// "Build the best Rubik's Cube solver, 6 December 2026" bounty.
//
// How it works: the cube lives in cubie coordinates (corner/edge permutation and
// orientation). Phase 1 searches for the subgroup <U, D, R2, F2, L2, B2> by
// iterative deepening with admissible pruning tables; for every phase-1 solution
// found, phase 2 searches inside the subgroup. The search keeps going for
// shorter solutions until a deterministic node budget is spent, so the two graded
// runs write identical bytes. It never reads the clock, the environment, or
// anything outside its inputs. The program budgets one node budget across the
// whole set of 10 cubes, unspent budget rolling over to later cubes.
//
// Run as the bounty runs it: node main.ts, reading /input/<id>/cube.txt and
// writing /output/<id>/solution.txt. Locally:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
// Self-test of the coordinates and move tables:
//   SOLVER_SELFTEST=1 node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube model

const FACES = 'URFDLB';
// Corner ids: URF UFL ULB UBR DFR DLF DBL DRB. Edge ids: UR UF UL UB DR DF DL DB FR FL BL BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

type FaceTurn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

// The six face turns as cubie permutations and orientation deltas. cp[to] is the
// corner that moves into position `to`; co[to] the twist it gains there, and the
// same for the edges. These are the cube's definition, shared by the task's
// generator and checker.
const BASIC: FaceTurn[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
// Facelets of each corner position, primary (U/D) facelet first.
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this); }
  cornerMultiply(m: FaceTurn): Cube {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeMultiply(m: FaceTurn): Cube {
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Move number m: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}
function rotateLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotateRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// Coordinate of the cubies lo..hi within a permutation of length n:
// index = combination * count! + permutation, where the combination ranks the
// set of positions holding those cubies (colex order) and the permutation is
// the Lehmer code of their order of appearance.
function permGet(perm: number[], n: number, lo: number, hi: number): number {
  const count = hi - lo + 1;
  const our: number[] = [];
  let a = 0;
  let x = 0;
  for (let j = 0; j < n; j++) {
    const v = perm[j];
    if (v >= lo && v <= hi) {
      a += cnk(j, x + 1);
      our.push(v);
      x++;
    }
  }
  let b = 0;
  for (let j = count - 1; j >= 0; j--) {
    let k = 0;
    while (our[j] !== lo + j) {
      rotateLeft(our, 0, j);
      k++;
    }
    b = (j + 1) * b + k;
  }
  return a * FACT[count] + b;
}
function permSet(perm: number[], n: number, lo: number, hi: number, index: number): void {
  const count = hi - lo + 1;
  let b = index % FACT[count];
  let a = Math.floor(index / FACT[count]);
  const our: number[] = [];
  for (let i = 0; i < count; i++) our.push(lo + i);
  for (let j = 1; j < count; j++) {
    const k = b % (j + 1);
    b = Math.floor(b / (j + 1));
    for (let t = 0; t < k; t++) rotateRight(our, 0, j);
  }
  for (let j = 0; j < n; j++) perm[j] = -1;
  let x = count - 1;
  for (let j = n - 1; j >= 0; j--) {
    const c = cnk(j, x + 1);
    if (a - c >= 0) {
      perm[j] = our[x];
      a -= c;
      x--;
    }
  }
}

const COORD = {
  twist: {
    get(c: Cube): number { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
    set(c: Cube, v: number): void {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
      c.co[7] = (3 - (parity % 3)) % 3;
    },
  },
  flip: {
    get(c: Cube): number { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
    set(c: Cube, v: number): void {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
      c.eo[11] = (2 - (parity % 2)) % 2;
    },
  },
  frToBr: {
    get: (c: Cube): number => permGet(c.ep, 12, 8, 11),
    set: (c: Cube, v: number): void => permSet(c.ep, 12, 8, 11, v),
  },
  urfToDlf: {
    get: (c: Cube): number => permGet(c.cp, 8, 0, 5),
    set: (c: Cube, v: number): void => permSet(c.cp, 8, 0, 5, v),
  },
  urToDf: {
    // Phase-2 coordinate: the 6 UR..DF edges among the 8 non-slice positions
    // (UR, UF, UL, UB, DR, DF, DL, DB): C(8,6) * 6! = 20160. It is only
    // defined while the slice edges stay in the slice, which phase-2 moves
    // guarantee; get() returns 0 for a non-G1 state, which the search never
    // queries. (An earlier version scanned all 12 positions, which needs
    // C(12,6) * 6! = 665280 values and silently broke this table.)
    get: (c: Cube): number => {
      let count = 0;
      for (let j = 0; j < 8; j++) if (c.ep[j] >= 0 && c.ep[j] <= 5) count++;
      if (count !== 6) return 0;
      return permGet(c.ep, 8, 0, 5);
    },
    set: (c: Cube, v: number): void => {
      permSet(c.ep, 8, 0, 5, v);
      let next = 6;
      for (let j = 0; j < 8; j++) if (c.ep[j] === -1) c.ep[j] = next++;
      for (let j = 8; j < 12; j++) c.ep[j] = j;
    },
  },
};

function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_SLICE2 = 24;
const N_URFTODLF = 20160;
const N_URTODF = 20160;

// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face f (no face twice running; opposite faces
// only in the order U D, R L, F B).
function nextMoves(last: number, phase2: boolean): Int8Array {
  const out: number[] = [];
  if (!phase2) {
    for (let face = 0; face < 6; face++) {
      if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  } else {
    for (const m of MOVES2) {
      const face = (m / 3) | 0;
      if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
    }
  }
  return Int8Array.from(out);
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, false));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, true));

const T: Record<string, Int32Array | Uint8Array> = {};

function buildMoveTable(size: number, corners: boolean, coord: { get(c: Cube): number; set(c: Cube, v: number): void }): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        if (corners) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
        table[i * 18 + j * 3 + k] = coord.get(cube);
      }
      if (corners) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
    }
  }
  return table;
}

// The slice edges FR, FL, BL, BR sit at positions 8..11 when the cube is
// solved. Under the combination ranking above that set has index
// C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494, not 0, so the phase-1 goal for the
// slice coordinate is 494 and the full FRtoBR coordinate of a cube in the
// phase-2 subgroup is 494*24 + (slice permutation). The phase-1 pruning
// tables are therefore built outward from the slice-home state, and phase-2
// move lookups use the full coordinate 11856 + perm.
const SLICE_HOME = 494;
const FRTOBR_HOME = SLICE_HOME * 24; // 11856

function buildPruning(size: number, moves: number[] | Int8Array, next: (i: number, m: number) => number, start = 0): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

function initTables(): void {
  if ((T as Record<string, unknown>).ready) return;
  const twist = buildMoveTable(N_TWIST, true, COORD.twist);
  const flip = buildMoveTable(N_FLIP, false, COORD.flip);
  const frtobr = buildMoveTable(N_FRTOBR, false, COORD.frToBr);
  const urftodlf = buildMoveTable(N_URFTODLF, true, COORD.urfToDlf);
  const urtodf = buildMoveTable(N_URTODF, false, COORD.urToDf);
  // Slice-only move table: the combination part of FRtoBR after a move depends
  // only on the combination before it.
  const slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) slice[s * 18 + m] = (frtobr[s * 24 * 18 + m] / 24) | 0;
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  const sliceTwist = buildPruning(N_SLICE * N_TWIST, all, (i, m) => {
    const s = i % N_SLICE;
    const t = (i / N_SLICE) | 0;
    return twist[t * 18 + m] * N_SLICE + slice[s * 18 + m];
  }, SLICE_HOME);
  const sliceFlip = buildPruning(N_SLICE * N_FLIP, all, (i, m) => {
    const s = i % N_SLICE;
    const f2 = (i / N_SLICE) | 0;
    return flip[f2 * 18 + m] * N_SLICE + slice[s * 18 + m];
  }, SLICE_HOME);
  // Phase-2 pruning: (corner perm, slice perm, parity) and (edge perm, slice
  // perm, parity). A phase-2 move never moves a slice edge out of the slice, so
  // the FRtoBR table on inputs 0..23 stays inside 0..23. Parity flips on every
  // quarter turn and holds on half turns.
  const sliceUrf = buildPruning(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const p = i % 2;
    const s = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urftodlf[c * 18 + m] * N_SLICE2 + (frtobr[(FRTOBR_HOME + s) * 18 + m] % N_SLICE2)) * 2 + (p ^ (m % 3 === 1 ? 0 : 1));
  });
  const sliceUr = buildPruning(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const p = i % 2;
    const s = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urtodf[c * 18 + m] * N_SLICE2 + (frtobr[(FRTOBR_HOME + s) * 18 + m] % N_SLICE2)) * 2 + (p ^ (m % 3 === 1 ? 0 : 1));
  });
  T.twist = twist;
  T.flip = flip;
  T.frtobr = frtobr;
  T.urftodlf = urftodlf;
  T.urtodf = urtodf;
  T.slice = slice;
  T.sliceTwist = sliceTwist;
  T.sliceFlip = sliceFlip;
  T.sliceUrf = sliceUrf;
  T.sliceUr = sliceUr;
  (T as Record<string, unknown>).ready = true;
}

// ------------------------------------------------------------------ the search

type SolveResult = { moves: number[] | null; nodes: number; firstNodes: number };

function solveCube(cube: Cube, maxLength: number, nodeBudget: number): SolveResult {
  initTables();
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.frtobr as Int32Array;
  const urftodlf = T.urftodlf as Int32Array;
  const urtodf = T.urtodf as Int32Array;
  const slice = T.slice as Int32Array;
  const sliceTwist = T.sliceTwist as Uint8Array;
  const sliceFlip = T.sliceFlip as Uint8Array;
  const sliceUrf = T.sliceUrf as Uint8Array;
  const sliceUr = T.sliceUr as Uint8Array;

  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.frToBr.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.urfToDlf.get(cube);
  const urtoul0 = permGet(cube.ep, 12, 0, 2);
  const ubtodf0 = permGet(cube.ep, 12, 3, 5);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let firstNodes = -1;
  let spent = 0;
  let stop = false;

  const dist1 = (fl: number, tw: number, sl: number): number => {
    const a = sliceFlip[fl * N_SLICE + sl];
    const b = sliceTwist[tw * N_SLICE + sl];
    return a > b ? a : b;
  };
  const dist2 = (ud: number, uf: number, fb: number, par: number): number => {
    const a = sliceUr[(ud * N_SLICE2 + fb) * 2 + par];
    const b = sliceUrf[(uf * N_SLICE2 + fb) * 2 + par];
    return a > b ? a : b;
  };

  function phase2(depth: number, togo: number, ud: number, uf: number, fb: number, par: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(ud, uf, fb, par) === 0;
    if (dist2(ud, uf, fb, par) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, urtodf[ud * 18 + m], urftodlf[uf * 18 + m], frtobr[(FRTOBR_HOME + fb) * 18 + m] % N_SLICE2, par ^ (m % 3 === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    // Replay the phase-1 moves on a fresh cube and read the phase-2 coordinates
    // off it directly (no merge table needed).
    const c = cube.clone();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const uf = COORD.urfToDlf.get(c);
    const ud = COORD.urToDf.get(c);
    const fb = COORD.frToBr.get(c) % 24;
    const par = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(ud, uf, fb, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ud, uf, fb, par, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstNodes < 0) firstNodes = spent;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, sl: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flip[fl * 18 + m], twist[tw * 18 + m], slice[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  // urtoul0 / ubtodf0 are read for completeness of the phase-1 state; the
  // phase-2 start coordinates come from replaying the moves (see startPhase2).
  void urtoul0;
  void ubtodf0;
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget), firstNodes };
}

// ------------------------------------------------------------------ driver

// Total node budget for the whole set of 10 cubes, tuned after measuring the
// node rate on one CPU (see progress notes). The budget is counted in search
// nodes only, never wall time, so the two graded runs agree byte for byte.
// Measured here: ~23M nodes/s on one core, so 300M nodes is ~13s of search
// plus ~2s of table building, well inside the 60s wall budget, with room even
// if the grading CPU is several times slower.
const TOTAL_NODES = 300_000_000;

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  const ids = readdirSync(I).sort();
  let remaining = TOTAL_NODES;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = Cube.fromFacelets(facelets);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const budget = Math.floor(remaining / (ids.length - i));
    let { moves, nodes } = solveCube(cube, 22, budget);
    remaining -= nodes;
    if (moves === null) {
      // Fallback: a plain first solution, so the instance is at least answered.
      const retry = solveCube(cube, 22, 2_000_000);
      if (retry.moves !== null) moves = retry.moves;
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

// ------------------------------------------------------------------ self-test

function selfTest(): void {
  let failures = 0;
  const check = (name: string, ok: boolean): void => {
    if (!ok) {
      failures++;
      console.log(`FAIL: ${name}`);
    }
  };
  // Coordinate round-trips (sampled exhaustively where small).
  const cube = new Cube();
  for (let i = 0; i < 2187; i++) {
    COORD.twist.set(cube, i);
    check(`twist ${i}`, COORD.twist.get(cube) === i);
  }
  for (let i = 0; i < 2048; i++) {
    COORD.flip.set(cube, i);
    check(`flip ${i}`, COORD.flip.get(cube) === i);
  }
  for (let i = 0; i < 11880; i += 7) {
    COORD.frToBr.set(cube, i);
    check(`frtobr ${i}`, COORD.frToBr.get(cube) === i);
  }
  for (let i = 0; i < 20160; i += 13) {
    COORD.urfToDlf.set(cube, i);
    check(`urftodlf ${i}`, COORD.urfToDlf.get(cube) === i);
    COORD.urToDf.set(cube, i);
    check(`urtodf ${i}`, COORD.urToDf.get(cube) === i);
  }
  // Facelet round-trip on random scrambles, and move-table consistency.
  initTables();
  const countUnfilled = (t: Uint8Array): number => { let n = 0; for (const v of t) if (v === 255) n++; return n; };
  console.log('pruning unfilled:', {
    sliceTwist: countUnfilled(T.sliceTwist as Uint8Array),
    sliceFlip: countUnfilled(T.sliceFlip as Uint8Array),
    sliceUrf: countUnfilled(T.sliceUrf as Uint8Array),
    sliceUr: countUnfilled(T.sliceUr as Uint8Array),
  });
  console.log('twist row0:', Array.from((T.twist as Int32Array).subarray(0, 18)).join(','));
  console.log('flip row0:', Array.from((T.flip as Int32Array).subarray(0, 18)).join(','));
  // Move-table consistency: table[get(c)*18+m] must equal get(c.turn(m)).
  let seed = 123456789;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  // urToDf is only defined in the phase-2 subgroup, so test its move table on
  // G1 states (set(i), then a phase-2 move) rather than on random cubes.
  for (let t = 0; t < 100; t++) {
    const idx = Math.floor(rnd() * 20160);
    for (const m of MOVES2) {
      const c = new Cube();
      COORD.urToDf.set(c, idx);
      c.turn(m);
      check(`urMove ${t} ${m}`, (T.urtodf as Int32Array)[idx * 18 + m] === COORD.urToDf.get(c));
    }
  }
  for (let t = 0; t < 100; t++) {
    const c = new Cube();
    const n = 5 + Math.floor(rnd() * 10);
    for (let k = 0; k < n; k++) c.turn(Math.floor(rnd() * 18));
    for (let m = 0; m < 18; m++) {
      const d = c.clone().turn(m);
      check(`twistMove ${t} ${m}`, (T.twist as Int32Array)[COORD.twist.get(c) * 18 + m] === COORD.twist.get(d));
      check(`flipMove ${t} ${m}`, (T.flip as Int32Array)[COORD.flip.get(c) * 18 + m] === COORD.flip.get(d));
      check(`frtobrMove ${t} ${m}`, (T.frtobr as Int32Array)[COORD.frToBr.get(c) * 18 + m] === COORD.frToBr.get(d));
      check(`urfMove ${t} ${m}`, (T.urftodlf as Int32Array)[COORD.urfToDlf.get(c) * 18 + m] === COORD.urfToDlf.get(d));
    }
  }
  for (let t = 0; t < 200; t++) {
    const c = new Cube();
    const n = 16 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) c.turn(Math.floor(rnd() * 18));
    const s = c.toFacelets();
    const back = Cube.fromFacelets(s);
    check(`facelets ${t}`, back !== null && back.toFacelets() === s);
    // A solved cube needs 0 moves; a scramble needs a solving search.
    const r = solveCube(c, 22, 2_000_000);
    if (t < 3) console.log(`solve ${t}: moves=${r.moves === null ? 'null' : r.moves.length} nodes=${r.nodes}`);
    check(`solves ${t}`, r.moves !== null && c.clone().apply(r.moves).isSolved());
    if (r.moves !== null) check(`length ${t}`, r.moves.length <= 22);
  }
  console.log(failures === 0 ? 'SELFTEST OK' : `SELFTEST ${failures} FAILURES`);
  if (failures > 0) process.exit(1);
}

if (process.env.SOLVER_SELFTEST === '1') {
  selfTest();
} else if (process.env.SOLVER_DEBUG === '1') {
  initTables();
  // Phase-2 distance of a U scramble (should be 1: U' solves it).
  {
    const c = new Cube().apply([0]);
    const ud = COORD.urToDf.get(c);
    const uf = COORD.urfToDlf.get(c);
    const fb = COORD.frToBr.get(c) % 24;
    const par = cornerParity(c);
    const sliceUr = T.sliceUr as Uint8Array;
    const sliceUrf = T.sliceUrf as Uint8Array;
    console.log('U state:', { ud, uf, fb, par, dUr: sliceUr[(ud * 24 + fb) * 2 + par], dUrf: sliceUrf[(uf * 24 + fb) * 2 + par] });
    const d = c.clone().turn(2);
    console.log('U then Uprime:', { ud: COORD.urToDf.get(d), uf: COORD.urfToDlf.get(d), fb: COORD.frToBr.get(d) % 24, par: cornerParity(d) });
    const urtodf = T.urtodf as Int32Array;
    const urftodlf = T.urftodlf as Int32Array;
    const frtobr = T.frtobr as Int32Array;
    console.log('table after Uprime:', { ud: urtodf[ud * 18 + 2], uf: urftodlf[uf * 18 + 2], fb: frtobr[fb * 18 + 2] });
    console.log('table after U (from solved):', { ud: urtodf[0 * 18 + 0], uf: urftodlf[0 * 18 + 0], fb: frtobr[0 * 18 + 0] });
  }
  const tests: [string, number[]][] = [
    ['U', [0]],
    ['U R2', [0, 4]],
    ['U R2 D F2', [0, 4, 9, 7]],
    ['R', [3]],
    ['R U', [3, 0]],
    ['F R U', [6, 3, 0]],
  ];
  // Node cost to a first solution, for budget calibration.
  {
    let seed2 = 987654321;
    const rnd2 = (): number => {
      seed2 = (seed2 * 1103515245 + 12345) & 0x7fffffff;
      return seed2 / 0x7fffffff;
    };
    const firsts: number[] = [];
    const lens: number[] = [];
    for (let t = 0; t < 20; t++) {
      const c = new Cube();
      const n = 16 + Math.floor(rnd2() * 3);
      for (let k = 0; k < n; k++) c.turn(Math.floor(rnd2() * 18));
      const r = solveCube(c, 22, 10_000_000);
      firsts.push(r.firstNodes);
      lens.push(r.moves === null ? -1 : r.moves.length);
    }
    firsts.sort((a, b) => a - b);
    console.log('firstNodes sorted:', firsts.join(','));
    console.log('final lengths:', lens.join(','));
  }
  for (const [name, moves] of tests) {
    const c = new Cube().apply(moves);
    const r = solveCube(c, 22, 5_000_000);
    console.log(`${name}: moves=${r.moves === null ? 'null' : r.moves.map(moveName).join(' ')} nodes=${r.nodes}`);
    if (r.moves !== null) console.log('  verified:', c.clone().apply(r.moves).isSolved());
  }
} else {
  main();
}
