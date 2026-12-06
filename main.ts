// Rubik's Cube solver — an original two-phase implementation.
// Reads scrambled cubes (Kociemba facelet strings) and writes short move strings.
// Interface: MAKEFUN_INPUT_DIR/<id>/cube.txt -> MAKEFUN_OUTPUT_DIR/<id>/solution.txt
// (defaults /input and /output). Deterministic: fixed node budgets, no clock, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- Cube model ----------
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A move is a face turn given by cp/co/ep/eo arrays. Applying move m to a cube C gives
//   cp'[to] = C.cp[m.cp[to]],  co'[to] = (C.co[m.cp[to]] + m.co[to]) % 3
//   (and likewise for the edges, mod 2). The six face turns below are the cube's definition:
// what a clockwise quarter turn of each face does to the cubies.

type Turn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

const BASE: Turn[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// The turn "a then b": apply a first, then b.
function compose(a: Turn, b: Turn): Turn {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
// Faces in the order U R F D L B, so U=0, U2=1, U'=2, R=3, R2=4, R'=5, F=6, F2=7, F'=8,
// D=9, D2=10, D'=11, L=12, L2=13, L'=14, B=15, B2=16, B'=17.
const MOVES: Turn[] = [];
for (let f = 0; f < 6; f++) {
  const q = BASE[f];
  const h = compose(q, q);
  const c = compose(h, q);
  MOVES.push(q, h, c);
}

// Inverse move of each move number (a half turn is its own inverse).
const INV = new Int32Array(18);
for (let f = 0; f < 6; f++) {
  INV[3 * f] = 3 * f + 2;
  INV[3 * f + 1] = 3 * f + 1;
  INV[3 * f + 2] = 3 * f;
}

// Phase-2 moves: the generators of the subgroup G1 = <U, D, R2, L2, F2, B2>.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const FACES = 'URFDLB';
function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// ---------- Facelet parsing (Kociemba net: faces U R F D L B, nine facelets each) ----------
// Corner positions, in the order URF UFL ULB UBR DFR DLF DBL DRB; each entry lists the three
// facelet indices of that corner, the U/D one first.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
// Edge positions, in the order UR UF UL UB DR DF DL DB FR FL BL BR.
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type CubeState = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function fromFacelets(s: string): CubeState | null {
  if (s.length !== 54) return null;
  for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== FACES[f]) return null;
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    const cf = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[cf[ori]] !== 'U' && s[cf[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[cf[ori]];
    const c1 = s[cf[(ori + 1) % 3]];
    const c2 = s[cf[(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === c0 && cc[1] === c1 && cc[2] === c2) { j = k; break; }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const ef = EDGE_FACELET[i];
    const a = s[ef[0]];
    const b = s[ef[1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) { j = k; o = 0; break; }
    }
    if (j < 0) {
      for (let k = 0; k < 12; k++) {
        const ec = EDGE_COLOR[k];
        if (ec[0] === b && ec[1] === a) { j = k; o = 1; break; }
      }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  const cs = { cp, co, ep, eo };
  if (toFacelets(cs) !== s) return null;
  return cs;
}

function toFacelets(cs: CubeState): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + cs.co[i]) % 3]] = CORNER_COLOR[cs.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + cs.eo[i]) % 2]] = EDGE_COLOR[cs.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------- Coordinates ----------
// Phase 1: twist (corner orientation, 3^7 = 2187), flip (edge orientation, 2^11 = 2048),
// slice (which four of the twelve edge slots hold the UD-slice edges, C(12,4) = 495).
// Phase 2 (inside G1): corner permutation (8! = 40320), U/D edge permutation (8! = 40320),
// slice-edge permutation (4! = 24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Binomial coefficients C(n,k) for n up to 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array<number>(13).fill(0));
  for (let k = 0; k <= n; k++) {
    CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function twistOf(co: ArrayLike<number>): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}

function flipOf(eo: ArrayLike<number>): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}

function sliceOf(ep: ArrayLike<number>): number {
  let p0 = -1, p1 = -1, p2 = -1, p3 = -1;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      if (p0 < 0) p0 = i;
      else if (p1 < 0) p1 = i;
      else if (p2 < 0) p2 = i;
      else p3 = i;
    }
  }
  return CNK[p0][1] + CNK[p1][2] + CNK[p2][3] + CNK[p3][4];
}

// The slice coordinate of the solved cube (slice edges in slots 8, 9, 10, 11).
const SLICE_SOLVED = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

// Lehmer code of the permutation in a[off..off+n), with each value reduced by sub.
function permCode(a: ArrayLike<number>, off: number, n: number, sub = 0): number {
  let code = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    const ai = a[off + i] - sub;
    for (let j = i + 1; j < n; j++) if (a[off + j] - sub < ai) c++;
    code += c * FACT[n - 1 - i];
  }
  return code;
}

// Inverse of permCode: write the permutation of 0..n-1 with the given Lehmer code into out.
function codeToPerm(code: number, n: number, out: number[]): void {
  let used = 0;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (code / f) | 0;
    code -= c * f;
    for (let v = 0; v < n; v++) {
      if ((used & (1 << v)) === 0) {
        if (c === 0) { out[i] = v; used |= 1 << v; break; }
        c--;
      }
    }
  }
}

function twistToCo(t: number, co: number[]): void {
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
}

function flipToEo(f: number, eo: number[]): void {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    sum += eo[i];
    f >>= 1;
  }
  eo[11] = sum % 2;
}

// Write into ep the edge permutation whose slice edges sit at the combination ranked s:
// the slice edges 8..11 go to the ranked positions, the other edges 0..7 fill the rest in order.
function sliceToEp(s: number, ep: number[]): void {
  let p3 = 3;
  while (p3 < 11 && CNK[p3 + 1][4] <= s) p3++;
  let r = s - CNK[p3][4];
  let p2 = 2;
  while (p2 < 10 && CNK[p2 + 1][3] <= r) p2++;
  r -= CNK[p2][3];
  let p1 = 1;
  while (p1 < 9 && CNK[p1 + 1][2] <= r) p1++;
  r -= CNK[p1][2];
  const p0 = r;
  const pos = [p0, p1, p2, p3];
  let si = 0;
  let oi = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && i === pos[si]) { ep[i] = 8 + si; si++; }
    else { ep[i] = oi; oi++; }
  }
}

// ---------- Move tables ----------
// TW_M / FL_M / SL_M: phase-1 coordinate transitions for all 18 moves.
// CP_M / EP_M / SP_M: phase-2 coordinate transitions for the 10 G1 moves (indexed by P2 slot).
// CP18 / EP18: the cubie permutations of the 18 moves, for tracking permutations in phase 1.
const TW_M = new Int32Array(18 * 2187);
const FL_M = new Int32Array(18 * 2048);
const SL_M = new Int32Array(18 * 495);
const CP_M = new Int32Array(10 * 40320);
const EP_M = new Int32Array(10 * 40320);
const SP_M = new Int32Array(10 * 24);
const CP18 = new Int32Array(18 * 8);
const EP18 = new Int32Array(18 * 12);

// Scratch cubie arrays for building the tables (single-threaded, reused).
const _cp = new Array<number>(8);
const _co = new Array<number>(8);
const _ep = new Array<number>(12);
const _eo = new Array<number>(12);
const _tcp = new Array<number>(8);
const _tco = new Array<number>(8);
const _tep = new Array<number>(12);
const _teo = new Array<number>(12);

function applyCorner(cp: number[], co: number[], mv: Turn): void {
  for (let to = 0; to < 8; to++) {
    _tcp[to] = cp[mv.cp[to]];
    _tco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
  }
  for (let i = 0; i < 8; i++) { cp[i] = _tcp[i]; co[i] = _tco[i]; }
}

function applyEdge(ep: number[], eo: number[], mv: Turn): void {
  for (let to = 0; to < 12; to++) {
    _tep[to] = ep[mv.ep[to]];
    _teo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
  }
  for (let i = 0; i < 12; i++) { ep[i] = _tep[i]; eo[i] = _teo[i]; }
}

function buildMoveTables(): void {
  for (let m = 0; m < 18; m++) {
    const mv = MOVES[m];
    for (let t = 0; t < 2187; t++) {
      twistToCo(t, _co);
      for (let i = 0; i < 8; i++) _cp[i] = i;
      applyCorner(_cp, _co, mv);
      TW_M[m * 2187 + t] = twistOf(_co);
    }
    for (let f = 0; f < 2048; f++) {
      flipToEo(f, _eo);
      for (let i = 0; i < 12; i++) _ep[i] = i;
      applyEdge(_ep, _eo, mv);
      FL_M[m * 2048 + f] = flipOf(_eo);
    }
    for (let s = 0; s < 495; s++) {
      sliceToEp(s, _ep);
      for (let i = 0; i < 12; i++) _eo[i] = 0;
      applyEdge(_ep, _eo, mv);
      SL_M[m * 495 + s] = sliceOf(_ep);
    }
  }
  for (let k = 0; k < 10; k++) {
    const mv = MOVES[P2[k]];
    for (let c = 0; c < 40320; c++) {
      codeToPerm(c, 8, _cp);
      for (let i = 0; i < 8; i++) _co[i] = 0;
      applyCorner(_cp, _co, mv);
      CP_M[k * 40320 + c] = permCode(_cp, 0, 8);
    }
    for (let e = 0; e < 40320; e++) {
      codeToPerm(e, 8, _ep);
      _ep[8] = 8; _ep[9] = 9; _ep[10] = 10; _ep[11] = 11;
      for (let i = 0; i < 12; i++) _eo[i] = 0;
      applyEdge(_ep, _eo, mv);
      EP_M[k * 40320 + e] = permCode(_ep, 0, 8);
    }
    for (let p = 0; p < 24; p++) {
      codeToPerm(p, 4, _cp);
      for (let i = 0; i < 8; i++) _ep[i] = i;
      for (let i = 0; i < 4; i++) _ep[8 + i] = 8 + _cp[i];
      for (let i = 0; i < 12; i++) _eo[i] = 0;
      applyEdge(_ep, _eo, mv);
      SP_M[k * 24 + p] = permCode(_ep, 8, 4, 8);
    }
  }
  for (let m = 0; m < 18; m++) {
    for (let i = 0; i < 8; i++) CP18[m * 8 + i] = MOVES[m].cp[i];
    for (let i = 0; i < 12; i++) EP18[m * 12 + i] = MOVES[m].ep[i];
  }
}

// ---------- Pruning tables (exact distances, by breadth-first search from solved) ----------
// Phase 1: one table per coordinate (18 moves). Phase 2: combined corner+slice and
// U/D-edge+slice tables (10 moves), which dominate the separate ones.
function bfsTable(table: Int32Array, states: number, moves: number, start: number): Int8Array {
  const dist = new Int8Array(states).fill(-1);
  const q = new Int32Array(states);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  q[tail++] = start;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    for (let m = 0; m < moves; m++) {
      const ns = table[m * states + s];
      if (dist[ns] === -1) {
        dist[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return dist;
}

function bfsCombined(first: Int32Array, second: Int32Array, n1: number, n2: number, moves: number): Int8Array {
  const N = n1 * n2;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const a = (s / n2) | 0;
    const b = s - a * n2;
    for (let k = 0; k < moves; k++) {
      const ns = first[k * n1 + a] * n2 + second[k * n2 + b];
      if (dist[ns] === -1) {
        dist[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return dist;
}

let TW_D: Int8Array;
let FL_D: Int8Array;
let SL_D: Int8Array;
let CPS_D: Int8Array;
let EPS_D: Int8Array;
// Combined twist+flip table (2187 x 2048): the exact distance in the orientation
// subspace, far tighter than max(twist, flip) alone, which is what makes phase 1
// pruning bite. This is the single most valuable pruning table for phase 1.
let TWFL_D: Int8Array;

function buildTables(): void {
  buildMoveTables();
  TW_D = bfsTable(TW_M, 2187, 18, 0);
  FL_D = bfsTable(FL_M, 2048, 18, 0);
  SL_D = bfsTable(SL_M, 495, 18, SLICE_SOLVED);
  CPS_D = bfsCombined(CP_M, SP_M, 40320, 24, 10);
  EPS_D = bfsCombined(EP_M, SP_M, 40320, 24, 10);
  TWFL_D = bfsCombined(TW_M, FL_M, 2187, 2048, 18);
}

// ---------- Search ----------
// Two-phase IDA*: phase 1 reaches the subgroup G1 (oriented, slice edges in the slice);
// phase 2 solves inside G1. Both phases prune with exact-distance tables. The search is
// budgeted by nodes, never by the clock, so two runs write the same bytes.
const NODES_PER_CUBE = 80000000;
const RESCUE_NODES = 10000000;

const BUDGET_EXC = { budget: true };

// Shared search state for the cube being solved. The phase-1 search tracks
// (t, f, s) by table only; the initial permutation is kept in INIT_CP/INIT_EP and
// the phase-2 coordinates at a G1 node are computed by replaying the phase-1
// path (g1Coords), because maintaining the permutation arrays costs an
// apply+undo per move at every node while only G1 nodes need the permutations.
const INIT_CP = new Int32Array(8);
const INIT_EP = new Int32Array(12);
const S_path: number[] = [];
const _acp = new Int32Array(8);
const _aep = new Int32Array(12);
const _gcp = new Int32Array(8);
const _gep = new Int32Array(12);
let S_best: number[] | null = null;
let S_nodes = 0;
let S_budget = 0;

function h1(t: number, f: number, s: number): number {
  const a = TWFL_D[t * 2048 + f];
  const c = SL_D[s];
  return a > c ? a : c;
}

function h2(c: number, e: number, p: number): number {
  const a = CPS_D[c * 24 + p];
  const b = EPS_D[e * 24 + p];
  return a > b ? a : b;
}

// Apply a permutation table (flat, stride = arr.length) to an array in place, via a temp.
function applyPermArr(arr: Int32Array, tmp: Int32Array, perm: Int32Array, off: number): void {
  for (let i = 0; i < arr.length; i++) tmp[i] = arr[perm[off + i]];
  arr.set(tmp);
}

// Phase-2 coordinates at the current G1 node, by replaying the phase-1 path onto
// the initial cube. Called only at G1 nodes, where the phase-2 search needs them.
function g1Coords(): [number, number, number] {
  _gcp.set(INIT_CP);
  _gep.set(INIT_EP);
  for (let i = 0; i < S_path.length; i++) {
    const m = S_path[i];
    applyPermArr(_gcp, _acp, CP18, m * 8);
    applyPermArr(_gep, _aep, EP18, m * 12);
  }
  return [permCode(_gcp, 0, 8), permCode(_gep, 0, 8), permCode(_gep, 8, 4, 8)];
}

// Phase 2: solve inside G1. Returns true when a full solution is recorded in S_best.
function dfs2(c: number, e: number, p: number, rem: number, prevFace: number): boolean {
  if (++S_nodes > S_budget) throw BUDGET_EXC;
  if (c === 0 && e === 0 && p === 0) {
    S_best = simplify(S_path);
    return true;
  }
  if (rem === 0) return false;
  if (h2(c, e, p) > rem) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const nc = CP_M[k * 40320 + c];
    const ne = EP_M[k * 40320 + e];
    const np = SP_M[k * 24 + p];
    S_path.push(m);
    if (dfs2(nc, ne, np, rem - 1, face)) return true;
    S_path.pop();
  }
  return false;
}

// Phase 1: reach G1; at every G1 state, try phase 2 with the remaining depth.
function dfs1(depth: number, maxDepth: number, prevFace: number, t: number, f: number, s: number): boolean {
  if (++S_nodes > S_budget) throw BUDGET_EXC;
  if (t === 0 && f === 0 && s === SLICE_SOLVED) {
    const [c, e, p] = g1Coords();
    if (h2(c, e, p) <= maxDepth - depth) {
      if (dfs2(c, e, p, maxDepth - depth, prevFace)) return true;
    }
  }
  if (depth === maxDepth) return false;
  // Phase 1 never needs more than 12 moves: every cube reaches G1 within 12, so a
  // longer phase-1 prefix to the same G1 state can only lengthen the total. Bounding
  // phase 1 to 12 is what makes the h1 prune bite (it is at most 7); without it the
  // search wanders the full total-depth tree, which no node budget survives.
  const d1lim = maxDepth < 12 ? maxDepth : 12;
  if (depth === d1lim) return false;
  if (h1(t, f, s) > d1lim - depth) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const nt = TW_M[m * 2187 + t];
    const nf = FL_M[m * 2048 + f];
    const ns = SL_M[m * 495 + s];
    S_path.push(m);
    if (dfs1(depth + 1, maxDepth, face, nt, nf, ns)) return true;
    S_path.pop();
  }
  return false;
}

// Merge adjacent turns of one face (U U = U2, U U' = nothing): the move list stays the
// same cube state, only shorter. Applied to a recorded solution before it is scored.
function quarterCount(m: number): number {
  const p = m % 3;
  return p === 0 ? 1 : p === 1 ? 2 : 3;
}

function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const top = out[out.length - 1];
    if (top !== undefined && ((top / 3) | 0) === face) {
      out.pop();
      const total = (quarterCount(top) + quarterCount(m)) % 4;
      if (total === 1) out.push(face * 3);
      else if (total === 2) out.push(face * 3 + 1);
      else if (total === 3) out.push(face * 3 + 2);
    } else {
      out.push(m);
    }
  }
  return out;
}

function solveCube(facelets: string): number[] {
  const cs = fromFacelets(facelets);
  if (!cs) return [];
  const t0 = twistOf(cs.co);
  const f0 = flipOf(cs.eo);
  const s0 = sliceOf(cs.ep);
  S_path.length = 0;
  S_best = null;
  S_nodes = 0;
  S_budget = NODES_PER_CUBE;
  INIT_CP.set(cs.cp);
  INIT_EP.set(cs.ep);
  const LB = h1(t0, f0, s0);
  // Reset the path before every search attempt: a search that returns true, or
  // one cut short by the node budget, leaves the path mid-move, and the next
  // attempt must start from the cube itself, not from that residue. (The
  // permutation state is derived from the path, so clearing the path suffices.)
  const reset = (): void => {
    S_path.length = 0;
  };
  let found = false;
  // Find a first solution at a generous cap. Iterating the total depth upward from
  // the lower bound wastes the whole budget proving no short solution exists (the
  // failed depths just below the optimum each cost millions of nodes); a loose cap
  // finds a solution in a fraction of that, and shortening it is cheaper than
  // proving the short depths empty.
  for (const D of [22, 24, 26]) {
    reset();
    try {
      if (dfs1(0, D, -1, t0, f0, s0)) { found = true; break; }
    } catch (e) {
      if (e === BUDGET_EXC) break;
      throw e;
    }
  }
  if (!found) {
    // Rescue: a generous cap with a fresh budget, so the cube still gets an answer.
    S_budget = S_nodes + RESCUE_NODES;
    reset();
    try {
      if (dfs1(0, 28, -1, t0, f0, s0)) found = true;
    } catch (e) {
      // give up on this cube
    }
  }
  if (found && S_best !== null) {
    // Improve while budget remains: try one move shorter, until the search proves
    // no shorter solution exists or the budget runs out.
    while (S_nodes < S_budget) {
      const D = S_best.length - 1;
      if (D < LB) break;
      reset();
      let ok = false;
      try {
        ok = dfs1(0, D, -1, t0, f0, s0);
      } catch (e) {
        break;
      }
      if (!ok) break;
    }
    return S_best;
  }
  return S_best !== null ? S_best : [];
}

// ---------- Entry point ----------
function main(): void {
  buildTables();
  const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(IN).sort()) {
    let moves: number[] = [];
    try {
      const facelets = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
      moves = solveCube(facelets);
    } catch {
      moves = [];
    }
    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
