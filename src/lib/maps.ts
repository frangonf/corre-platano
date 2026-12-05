export type MapCoverage = "covered" | "partial" | "outside" | "noPack";

export type RouteGapReason =
  "missingPosition" | "invalidPosition" | "timerPause" | "excessiveTimeGap";

export type RoutePoint = {
  elapsedSeconds: number;
  latitude: number;
  longitude: number;
  recordedSpeedMps: number | null;
  recordedAltitudeM?: number | null;
  lapOrdinal: number | null;
};

export type RouteSegment = {
  ordinal: number;
  points: RoutePoint[];
};

export type RouteGap = {
  startElapsedSeconds: number;
  endElapsedSeconds: number;
  reason: RouteGapReason;
};

export type ActivityRoute = {
  activityId: string;
  sourceSessionId: string;
  method: string;
  methodVersion: string;
  segments: RouteSegment[];
  gaps: RouteGap[];
  startPosition: RoutePoint | null;
  endPosition: RoutePoint | null;
  sourcePositionCount: number;
  displayPositionCount: number;
  downsampled: boolean;
  coverage: MapCoverage;
  packBounds: [number, number, number, number] | null;
};

export type MapPackOrigin = "bundled" | "override";

export type MapPackManifest = {
  schemaVersion: number;
  origin: MapPackOrigin;
  id: string;
  name: string;
  bytes: number;
  sha256: string;
  bounds: [number, number, number, number];
  minimumZoom: number;
  maximumZoom: number;
  pmtilesSpecVersion: number;
  tileType: "mvt";
  sourceUrl: string;
  sourceVersion: string;
  styleVersion: string;
  glyphsVersion: string;
  spritesVersion: string;
  attribution: string;
  rightsUrl: string;
  installedAtUtc: number;
  archivePath: string;
};

export type TerrainPackManifest = {
  schemaVersion: number;
  id: string;
  name: string;
  bytes: number;
  sha256: string;
  bounds: [number, number, number, number];
  minimumZoom: number;
  maximumZoom: number;
  pmtilesSpecVersion: number;
  tileType: "png";
  encoding: "terrarium";
  sourceUrl: string;
  sourceVersion: string;
  attribution: string;
  rightsUrl: string;
  archivePath: string;
};

export type MapPackStatus = {
  pack: MapPackManifest | null;
  terrainPack: TerrainPackManifest | null;
};

export type TerrainElevationSample = {
  elapsedSeconds: number;
  latitude: number;
  longitude: number;
  recordedFitAltitudeM: number | null;
  terrainElevationM: number | null;
  differenceM: number | null;
};

export type ActivityTerrainProfile = {
  activityId: string;
  sourceSessionId: string;
  method: string;
  methodVersion: string;
  terrainSource: string;
  terrainSourceVersion: string;
  terrainEncoding: "terrarium";
  samples: TerrainElevationSample[];
  sampledPositionCount: number;
  missingTerrainCount: number;
};

export type MapsApi = {
  packStatus: () => Promise<MapPackStatus>;
  installPack: (path: string) => Promise<MapPackManifest>;
  removePack: () => Promise<boolean>;
  activityRoute: (activityId: string) => Promise<ActivityRoute | null>;
  activityTerrainProfile: (
    activityId: string,
  ) => Promise<ActivityTerrainProfile | null>;
};
