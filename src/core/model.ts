import type { Marker } from "./detect";
import type { Vec2, Vec3 } from "./linalg";
import type { ScaleCheck, TargetKind } from "./target";

export interface Photo {
  id: string;
  name: string;
  w: number;
  h: number;
  /** 35 mm equivalent focal length from EXIF, if the file had one */
  f35?: number;
  markers: Marker[];
  /** hand-tapped corners when the reference is a plain rectangle */
  rect?: Vec2[];
}

/** "face" is a rectangle parallel to the sheet, corners rounded or not: the front of a thing, its screen, a port, an opening. */
export type FeatureKind = "pole" | "edge" | "hole" | "point" | "block" | "face";

/** What a person marked in one photo, after snapping. Full-resolution pixels. */
export interface Obs {
  /** edge samples; for a point, a single entry */
  pts: Vec2[];
  /** second silhouette of a pole */
  pts2?: Vec2[];
  /** 1 sigma of one entry, px */
  sigma: number;
  /** face: samples along each side and at the rounded corners, each with its own 1 sigma. `pts` then holds the four corners. */
  lines?: { pts: Vec2[]; sigma: number }[];
  /** placed by reprojection rather than by hand */
  auto?: boolean;
}

export interface Reading {
  value: number;
  sigma: number;
  by: "caliper" | "gauge";
}

/** The sizes a face has: across, up, out from the sheet's surface. */
export type Side = "w" | "h" | "z";

export interface Feature {
  id: string;
  kind: FeatureKind;
  name: string;
  /** palette slot for its pin */
  hue: number;
  obs: Record<string, Obs>;
  /** lies on the same flat surface as the sheet */
  flush?: boolean;
  /** sits on the front of this face, and is measured from it */
  on?: string;
  /** face: the edges are rounded over, so the outline is less certain */
  soft?: boolean;
  /** face: direct readings of its own sizes */
  readings?: Partial<Record<Side, Reading>>;
  /** block only: how far it stands out from the surface, typed by hand */
  depth?: number;
  /** direct reading of the feature's own size (diameter) */
  reading?: Reading;
}

/** A distance between two features. */
export interface Dimension {
  id: string;
  a: string;
  b: string;
  name: string;
  reading?: Reading;
}

export interface Project {
  name: string;
  target: TargetKind;
  check?: ScaleCheck;
  photos: Photo[];
  features: Feature[];
  dims: Dimension[];
  /** the surface the sheet is taped to is solid and things must not pass through it */
  wall: boolean;
}

export type Geometry =
  | { kind: "pole"; p: Vec3; d: Vec3; r: number; span: [number, number] }
  | { kind: "edge"; p: Vec3; d: Vec3; span: [number, number] }
  | { kind: "hole"; p: Vec3; r: number }
  | { kind: "point"; p: Vec3 }
  /** p is the middle; `a` turns width away from the sheet's x axis, radians */
  | { kind: "face"; p: Vec3; w: number; h: number; a: number; r: number }
  | { kind: "block"; min: Vec3; max: Vec3 };
