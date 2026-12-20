import assert from "node:assert/strict";
import { createEmptyBosBuildingGraph } from "./building-graph";
import { replayBosGraphCorrectionsWithConflicts } from "./corrections";
import { parsePrintedScale } from "./dimensions";
import { solveArchitecturalTopology } from "./topology-solver";
import { segmentsToWalls, type BosRawSegment } from "./geometry";
import { detectWallGapOpenings } from "./openings";
import { traceWallBoundedRooms } from "./room-tracing";
import { detectWallCenterlines, scaleSegmentsToMeters } from "./wall-detector";

type Run = [number, number, number, number];
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + " != " + expected);

// Synthetic paired faces on a PDF page. Coordinates below describe the
// independent reference dimensions in metres, before drawing at each scale.
for (const denominator of [48, 50, 100]) {
  const scale = 72 / 0.0254 / denominator;
  const label = denominator === 48 ? `1/4" = 1'-0"` : "1:" + denominator;
  const parsedScale = parsePrintedScale(label)?.drawingUnitsPerMeter;
  assert.ok(parsedScale);
  close(parsedScale, scale);
  function vector([x, y, u, v]: Run, sourceObjectId: string): BosRawSegment {
    return {
      start: { x: x * scale, y: y * scale },
      end: { x: u * scale, y: v * scale },
      sourcePage: 2,
      sourceObjectId,
    };
  }
  function walls(runs: Run[]) {
    const faces = runs.flatMap(([x, y, u, v], i) =>
      [-0.075, 0.075].map((d) => {
        const dx = x === u ? d : 0,
          dy = y === v ? d : 0;
        return vector([x + dx, y + dy, u + dx, v + dy], i + "-face-" + d);
      }),
    );
    const detected = detectWallCenterlines(
      scaleSegmentsToMeters(faces, parsedScale!),
    );
    assert.equal(detected.length, runs.length);
    return segmentsToWalls(solveArchitecturalTopology(detected).segments, {
      levelId: "level-1",
    });
  }
  const graph = createEmptyBosBuildingGraph({
    buildingId: "scale-" + denominator,
    sourcePage: 2,
  });
  graph.walls = walls([
    [0, 0, 8, 0],
    [8, 0, 8, 5],
    [0, 5, 8, 5],
    [0, 0, 0, 5],
    [4, 0, 4, 5],
  ]);
  assert.equal(graph.walls.length, 5);
  assert.ok(
    graph.walls.every(
      (w) =>
        w.sourcePage === 2 && w.evidence[0].sourceObjectId?.includes("face"),
    ),
  );
  const areas = (g: typeof graph) =>
    traceWallBoundedRooms(g)
      .map((room) => {
        const points = room.polygon.points;
        return (
          Math.abs(
            points.reduce((a, p, i) => {
              const q = points[(i + 1) % points.length];
              return a + p.x * q.y - q.x * p.y;
            }, 0),
          ) / 2
        );
      })
      .sort((a, b) => a - b);
  const original = areas(graph);
  assert.equal(original.length, 2);
  original.forEach((a) => close(a, 20));
  const partition = graph.walls.find(
    (w) => Math.abs(w.centerline.start.x - 4) < 0.001,
  )!;
  const move = {
    type: "move_wall" as const,
    id: "adjust",
    wallId: partition.id,
    actorId: "reviewer",
    start: { x: 3, y: 0 },
    end: { x: 3, y: 5 },
    createdAt: "2026-01-01T00:00:00Z",
  };
  const revised = replayBosGraphCorrectionsWithConflicts(graph, [move]);
  assert.equal(revised.conflicts.length, 0);
  const updated = areas(revised.graph);
  assert.equal(updated.length, 2);
  close(updated[0], 15);
  close(updated[1], 25);
  assert.equal(
    revised.graph.walls.find((w) => w.id === partition.id)?.correction
      ?.correctedBy,
    "reviewer",
  );
  close(areas(graph)[0], 20);
  const missing = replayBosGraphCorrectionsWithConflicts(
    { ...graph, walls: graph.walls.filter((w) => w !== partition) },
    [move],
  );
  assert.equal(missing.conflicts[0].objectId, partition.id);

  const openings = detectWallGapOpenings(
    walls([
      [0, 0, 2, 0],
      [2.9, 0, 6, 0],
      [0, 5, 2, 5],
      [3.8, 5, 6, 5],
    ]),
    {
      symbolSegments: scaleSegmentsToMeters(
        [
          vector([2, 0, 2.7, 0.55], "leaf"),
          vector([2.15, 5.06, 3.65, 5.06], "pane1"),
          vector([2.15, 4.94, 3.65, 4.94], "pane2"),
        ],
        parsedScale,
      ),
    },
  );
  assert.equal(openings.doors.length, 1);
  assert.equal(openings.windows.length, 1);
  close(openings.doors[0].width, 0.9);
  close(openings.windows[0].width, 1.8);
  assert.equal(openings.doors[0].swing, "left");
  assert.equal(openings.windows[0].style, "double-line");
  console.log(
    "PASS 1/" +
      denominator +
      " paired walls, room areas, manual revision and opening symbols",
  );
}
assert.throws(() => scaleSegmentsToMeters([], 0));
