export type RealityCaptureType =
  "roomplan" | "arkit_mesh" | "webxr" | "photogrammetry";
export type RealitySourcePlatform = "ios" | "ipados" | "web";

export type RealityVector3 = { x: number; y: number; z: number };
export type RealityDimension = {
  width?: number;
  height?: number;
  length?: number;
  area?: number;
  volume?: number;
};

export type RoomPlanElement = {
  id: string;
  category: string;
  dimensions: RealityDimension;
  transform?: number[];
};

export type RoomPlanCapturePayload = {
  schemaVersion: 1;
  capturedAt: string;
  roomIdentifier?: string;
  dimensions?: RealityDimension;
  walls: RoomPlanElement[];
  doors: RoomPlanElement[];
  windows: RoomPlanElement[];
  openings: RoomPlanElement[];
  objects: RoomPlanElement[];
};

export type RealityCaptureCreateInput = {
  projectId: string;
  blueprintVersionId?: string | null;
  captureType: RealityCaptureType;
  sourcePlatform: RealitySourcePlatform;
  deviceModel?: string | null;
  osVersion?: string | null;
  appBuild?: string | null;
  roomPlan?: RoomPlanCapturePayload | null;
  spatialSummary?: Record<string, unknown>;
  capturedAt?: string;
};

export function validateRealityCaptureInput(
  input: RealityCaptureCreateInput,
): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== "object") return ["Invalid capture"];
  if (typeof input.projectId !== "string" || !input.projectId.trim())
    errors.push("projectId is required");
  if (
    !["roomplan", "arkit_mesh", "webxr", "photogrammetry"].includes(
      input.captureType,
    )
  )
    errors.push("captureType is invalid");
  if (!["ios", "ipados", "web"].includes(input.sourcePlatform))
    errors.push("sourcePlatform is invalid");
  if (input.captureType === "roomplan" && !input.roomPlan)
    errors.push("roomPlan payload is required for RoomPlan captures");
  if (input.roomPlan && input.roomPlan.schemaVersion !== 1)
    errors.push("Unsupported RoomPlan schema version");
  if (input.roomPlan) {
    const room = input.roomPlan;
    if (!Number.isFinite(Date.parse(room.capturedAt)))
      errors.push("Missing capture date");
    for (const parts of [
      room.walls,
      room.doors,
      room.windows,
      room.openings,
      room.objects,
    ]) {
      if (
        !Array.isArray(parts) ||
        parts.some(
          (item) =>
            typeof item?.id !== "string" || !item.id.trim() || !item.dimensions,
        )
      ) {
        errors.push("Incomplete RoomPlan elements");
        break;
      }
    }
  }
  return errors;
}

export function summarizeRoomPlan(
  payload: RoomPlanCapturePayload,
): Record<string, unknown> {
  return {
    schemaVersion: payload.schemaVersion,
    dimensions: payload.dimensions ?? {},
    wallCount: payload.walls.length,
    doorCount: payload.doors.length,
    windowCount: payload.windows.length,
    openingCount: payload.openings.length,
    objectCount: payload.objects.length,
  };
}

export const countKeys = [
  "wallCount",
  "doorCount",
  "windowCount",
  "openingCount",
] as const;
export type ReadyScan = {
  id: string;
  captured_at: string;
  blueprint_version_id: string | null;
  spatial_summary: Partial<Record<(typeof countKeys)[number], number>>;
};

export function compareScans(before: ReadyScan, after: ReadyScan) {
  if (
    before.id === after.id ||
    before.blueprint_version_id !== after.blueprint_version_id ||
    !(Date.parse(before.captured_at) < Date.parse(after.captured_at))
  )
    return null;
  const changes = [];
  for (const key of countKeys) {
    const a = before.spatial_summary?.[key],
      b = after.spatial_summary?.[key];
    if (
      a === undefined ||
      b === undefined ||
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(b) ||
      a < 0 ||
      b < 0
    )
      return null;
    changes.push({ key, before: a, after: b, delta: b - a });
  }
  return changes;
}
