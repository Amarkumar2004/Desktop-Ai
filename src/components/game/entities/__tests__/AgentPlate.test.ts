import { describe, expect, it } from "vitest";
import { spreadPlates, type PlateBox } from "../AgentPlate";

const plate = (x: number, y: number, width = 100, height = 40): PlateBox => ({ x, y, width, height });

const moved = (boxes: PlateBox[]) => {
  const shifts = spreadPlates(boxes);
  return boxes.map((box, index) => ({ ...box, y: box.y + shifts[index] }));
};

const covered = (boxes: PlateBox[]) =>
  boxes.some((a, i) =>
    boxes.some(
      (b, j) =>
        i < j && Math.abs(a.x - b.x) < (a.width + b.width) / 2 && a.y < b.y + b.height && b.y < a.y + a.height,
    ),
  );

describe("plates of characters that stand close together", () => {
  it("leaves plates alone that do not touch", () => {
    expect(spreadPlates([])).toEqual([]);
    expect(spreadPlates([plate(0, 0), plate(100, 0), plate(0, 40)])).toEqual([0, 0, 0]);
  });

  it("moves the lower one below the upper one, whatever the order", () => {
    expect(spreadPlates([plate(0, 0), plate(20, 25)])).toEqual([0, 18]);
    expect(spreadPlates([plate(20, 25), plate(0, 0)])).toEqual([18, 0]);
  });

  it("stacks several plates without covering any", () => {
    const boxes = [plate(0, 0), plate(10, 10), plate(-30, 20, 60, 20), plate(90, 5)];
    expect(covered(boxes)).toBe(true);
    expect(covered(moved(boxes))).toBe(false);
  });

  it("keeps a plate at its character when there is no room nearby", () => {
    const crowd = [plate(0, 0, 100, 60), plate(0, 1, 100, 60), plate(0, 2, 100, 60)];
    expect(spreadPlates(crowd)).toEqual([0, 62, 0]);
  });
});
