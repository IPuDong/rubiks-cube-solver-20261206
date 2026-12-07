// A Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented here
// from the published algorithm (coordinates, move tables, pruning tables, IDA*).
// The cube model (cube.mjs) is the competition kit's shared model (MIT).
//
// What makes this solver stronger than the house baseline (two-phase 1.0.0):
//   - it does not stop at its first solution: it keeps searching for shorter
//     ones until a deterministic node budget is spent;
//   - it solves six views of each cube: three choices of the U/D axis, each
//     on the cube and on its inverse, and keeps the shortest solution;
//   - it budgets by search nodes only, never by the clock, so two runs of
//     the program on the same set write identical bytes.
//
// Determinism note: every budget below is a count of search nodes. The
// program never reads the wall clock, the environment, or any file outside
// /bot, /input, /output and /tmp.

import { BASIC, Cube, FACES, moveName } from './cube.mjs';

// ------------------------------------------------------------ coordinates

const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

/**
 * A permutation coordinate over a run of cubies: `corners` selects the corner
 * or edge permutation, `start..end` the cubies it tracks, `fromEnd` the
 * mirrored variant used for the FR..BR edges. get() reads the coordinate of
 * a cube, set() writes a coordinate into a fresh cube.
 */
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face f (no face twice running, opposite faces only in U D, R L, F B order). */
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)))
);

const T = {};

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

/** Builds every table once (about a second). */
export function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            v = -1;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ------------------------------------------------------------ the search

/**
 * The shortest solution of `cube` found within `nodes` search nodes and
 * `maxLength` moves: phase 1 by iterative deepening to the subgroup
 * <U, D, R2, F2, L2, B2>, then for each phase-1 solution phase 2 inside the
 * moves left. It keeps searching for shorter ones until the node budget is
 * spent (with `first`, it stops at its first solution). {moves, nodes};
 * moves is null when no solution fits maxLength within the budget.
 */
export function solve(cube, { maxLength = 22, nodes = Infinity, first = false } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.URtoDF[urtodf * 18 + m],
          T.URFtoDLF[urftodlf * 18 + m],
          T.FRtoBR[frtobr * 18 + m],
          PARITY_MOVE[parity][m],
          (m / 3) | 0
        )
      )
        return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T.flip[flip * 18 + m],
        T.twist[twist * 18 + m],
        (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ------------------------------------------------------------ cube views

/** The inverse of a move list: reverse order, invert each move. */
export function invertMoves(moves) {
  return moves
    .slice()
    .reverse()
    .map((m) => {
      const f = (m / 3) | 0;
      const p = m % 3;
      return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
    });
}

/** The inverse cube: solving it and inverting the solution solves the cube. */
export function invertCube(cube) {
  const c = new Cube();
  for (let i = 0; i < 8; i++) {
    c.cp[cube.cp[i]] = i;
    c.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    c.ep[cube.ep[i]] = i;
    c.eo[cube.ep[i]] = cube.eo[i];
  }
  return c;
}

// Facelet coordinates (position) and normals, for whole-cube rotations.
// Facelet index = face*9 + r*3 + c, faces in U R F D L B order.
function faceletCoords(face, r, c) {
  switch (face) {
    case 0:
      return [c - 1, 1, r - 1]; // U
    case 1:
      return [1, 1 - r, 1 - c]; // R
    case 2:
      return [c - 1, 1 - r, 1]; // F
    case 3:
      return [c - 1, -1, 1 - r]; // D
    case 4:
      return [-1, 1 - r, c - 1]; // L
    case 5:
      return [1 - c, 1 - r, -1]; // B
    default:
      throw new Error('bad face');
  }
}
const FACE_NORMALS = [
  [0, 1, 0],
  [1, 0, 0],
  [0, 0, 1],
  [0, -1, 0],
  [-1, 0, 0],
  [0, 0, -1],
];

function faceletAt(x, y, z, nx, ny, nz) {
  for (let f = 0; f < 6; f++)
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        const q = faceletCoords(f, r, c);
        const n = FACE_NORMALS[f];
        if (q[0] === x && q[1] === y && q[2] === z && n[0] === nx && n[1] === ny && n[2] === nz) return f * 9 + r * 3 + c;
      }
  throw new Error('no facelet');
}

/**
 * Whole-cube rotations, each as: fwd/inv on 3D coordinates, facePerm (old
 * face index -> new face index, the letter renaming that keeps centres
 * home), faceMap (new face index -> old face index, for mapping a solution
 * back to the original frame).
 *   id: the cube as it is (U/D axis).
 *   Rx: F becomes U (F/B axis up).
 *   Rz: R becomes U (R/L axis up).
 */
const ROTATIONS = [
  {
    name: 'id',
    fwd: ([x, y, z]) => [x, y, z],
    inv: ([x, y, z]) => [x, y, z],
    facePerm: [0, 1, 2, 3, 4, 5],
    faceMap: [0, 1, 2, 3, 4, 5],
  },
  {
    name: 'Rx',
    fwd: ([x, y, z]) => [x, z, -y],
    inv: ([x, y, z]) => [x, -z, y],
    facePerm: [5, 1, 0, 2, 4, 3],
    faceMap: [2, 1, 3, 5, 4, 0],
  },
  {
    name: 'Rz',
    fwd: ([x, y, z]) => [-y, x, z],
    inv: ([x, y, z]) => [y, -x, z],
    facePerm: [4, 0, 2, 1, 3, 5],
    faceMap: [1, 3, 2, 4, 0, 5],
  },
];

/** The facelet string of the cube seen under rotation `rot` (a valid cube). */
export function rotateCubeString(facelets, rot) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++)
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        const np = faceletCoords(f, r, c);
        const nn = FACE_NORMALS[f];
        const op = rot.inv(np);
        const on = rot.inv(nn);
        out[f * 9 + r * 3 + c] = facelets[faceletAt(op[0], op[1], op[2], on[0], on[1], on[2])];
      }
  const moved = out.join('');
  return [...moved].map((ch) => FACES[rot.facePerm[FACES.indexOf(ch)]]).join('');
}

/** A move list in a rotated frame, mapped back to the original frame. */
export function mapMovesBack(moves, rot) {
  return moves.map((m) => {
    const f = (m / 3) | 0;
    const p = m % 3;
    return rot.faceMap[f] * 3 + p;
  });
}

// ------------------------------------------------------------ best of views

/**
 * The shortest solution of one cube found across six views (three U/D axes,
 * each on the cube and on its inverse), within a deterministic node budget.
 * Round 1 gives every view the same per-view budget; round 2, only when the
 * best is still far from par, spends the same again on every view with the
 * tightened cap. Returns {moves, bestLen, nodes}.
 */
export function solveBest(facelets, { perView = 5_000_000, extraPerView = 0 } = {}) {
  initTables();
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error('cube.txt names no cube');
  let best = null;
  let bestLen = 23;
  let spent = 0;

  const runRound = (budget) => {
    for (const rot of ROTATIONS) {
      const rface = rotateCubeString(facelets, rot);
      const rcube = Cube.fromFacelets(rface);
      const tryView = (target, inv) => {
        const r = solve(target, { maxLength: Math.min(bestLen - 1, 22), nodes: budget });
        spent += r.nodes;
        if (!r.moves) return;
        let sol = inv ? invertMoves(r.moves) : r.moves;
        sol = mapMovesBack(sol, rot);
        if (sol.length < bestLen) {
          bestLen = sol.length;
          best = sol;
        }
      };
      tryView(rcube, false);
      tryView(invertCube(rcube), true);
    }
  };

  runRound(perView);
  // Safety net: if no view found anything (budget too small to reach a
  // first solution), take the baseline's first solution on the original cube.
  if (best === null) {
    const r = solve(cube, { maxLength: 22, first: true });
    spent += r.nodes;
    if (r.moves) {
      best = r.moves;
      bestLen = best.length;
    }
  }
  // Round 2: only when the best is still well above par (par is at most 16,
  // so 18+ means at least two moves of headroom), spend again on all views.
  if (best !== null && extraPerView > 0 && bestLen > 17) runRound(extraPerView);
  return { moves: best, bestLen, nodes: spent };
}

export { moveName };
