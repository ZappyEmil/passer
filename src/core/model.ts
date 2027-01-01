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

export type FeatureKind = "pole" | "edge" | "hole" | "point" | "block";

/** What a person marked in one photo, after snapping. Full-resolution pixels. */
export interface Obs {
  /** edge samples; for a point, a single entry */
  pts: Vec2[];
  /** second silhouette of a pole */
  pts2?: Vec2[];
  /** 1 sigma of one entry, px */
  sigma: number;
  /** placed by reprojection rather than by hand */
  auto?: boolean;
}

export interface Reading {
  value: number;
  sigma: number;
  by: "caliper" | "gauge";
}

export interface Feature {
  id: string;
  kind: FeatureKind;
  name: string;
  /** palette slot for its pin */
  hue: number;
  obs: Record<string, Obs>;
  /** lies on the same flat surface as the sheet */
  flush?: boolean;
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
  | { kind: "block"; min: Vec3; max: Vec3 };
