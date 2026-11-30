import { describe, expect, it } from "vitest";
import { acpcFrame, fitSimilarity, fromAcpc, smallestEigenvector, toAcpc } from "./acpc";
import type { V3 } from "./geometry";

const close = (a: number[], b: number[], d = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], d));

describe("AC-PC frame", () => {
  it("is the RAS frame for an aligned head, origin at the MCP", () => {
    // AC 25 mm in front of PC, midline at x = 0
    const f = acpcFrame([0, 12.5, 0], [0, -12.5, 0], [[0, -30, -10], [0, 30, 15]]);
    close(f.axes[0], [1, 0, 0]);
    close(f.axes[1], [0, 1, 0]);
    close(f.axes[2], [0, 0, 1]);
    close(f.mcp, [0, 0, 0]);
    expect(f.acpcMm).toBeCloseTo(25);
  });
  it("undoes a rotation and translation of the head", () => {
    const a = (20 * Math.PI) / 180;
    const b = (-10 * Math.PI) / 180;
    // rotate about S by a, then about A by b (roll), then shift
    const rot = (p: V3): V3 => {
      const q: V3 = [Math.cos(a) * p[0] - Math.sin(a) * p[1], Math.sin(a) * p[0] + Math.cos(a) * p[1], p[2]];
      return [Math.cos(b) * q[0] + Math.sin(b) * q[2] + 5, q[1] - 3, -Math.sin(b) * q[0] + Math.cos(b) * q[2] + 40];
    };
    const pts: V3[] = [[0, 12.5, 0], [0, -12.5, 0], [0, -30, -10], [0, 30, 15]];
    const f = acpcFrame(rot(pts[0]), rot(pts[1]), [rot(pts[2]), rot(pts[3])]);
    // a lateral point comes back to its AC-PC coordinates
    close(toAcpc(f, rot([20, 5, 7])), [20, 5, 7]);
    close(fromAcpc(f, [20, 5, 7]), rot([20, 5, 7]));
  });
  it("finds the plane normal", () => {
    close(smallestEigenvector([[4, 0, 0], [0, 1, 0], [0, 0, 9]]).map(Math.abs), [0, 1, 0]);
  });
});

describe("similarity fit", () => {
  it("recovers rotation, scale and translation", () => {
    const a = 0.3;
    const T = (p: V3): V3 => [1.1 * (Math.cos(a) * p[0] - Math.sin(a) * p[2]) + 2, 1.1 * p[1] - 1, 1.1 * (Math.sin(a) * p[0] + Math.cos(a) * p[2]) + 4];
    const src: V3[] = [[0, 0, 0], [10, 0, 0], [0, 20, 0], [0, 0, 15], [5, 5, 5]];
    const fit = fitSimilarity(src, src.map(T));
    close(fit([3, -7, 11]), T([3, -7, 11]), 5);
  });
});
