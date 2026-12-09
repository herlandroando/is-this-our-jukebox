import type { ArmPoseKey } from "./params.ts";

export const RIG_LOGICAL_W = 600;
export const RIG_LOGICAL_H = 800;

export interface LayerAnchor {
  /** Center X in logical 600x800 rig space */
  cx: number;
  /** Center Y in logical 600x800 rig space */
  cy: number;
  /** Target width in logical 600x800 rig space (height preserves asset aspect ratio unless specified) */
  w: number;
  /** Optional explicit height override */
  h?: number;
  /** Normalized pivot inside this layer's bounding box (0..1, 0..1) */
  pivotX: number;
  pivotY: number;
  /** 2.5D head parallax depth (-1..+1): negative sits behind head, positive shifts forward */
  parallaxZ: number;
}

export type RigAnchorKey =
  | "back_hair"
  | "torso_hoodie"
  | "head_neck_blank"
  | "cheek_pout"
  | "eye_sclera_L"
  | "eye_sclera_R"
  | "eye_iris_L"
  | "eye_iris_R"
  | "eyes_happy"
  | "eyes_closed"
  | "eyes_half"
  | "eyes_teary"
  | "brows"
  | "mouth_smile"
  | "mouth_cat"
  | "mouth_open_a"
  | "mouth_open_i"
  | "mouth_open_o"
  | "mouth_pout"
  | "side_lock_L"
  | "side_lock_R"
  | "front_bangs_gear"
  | "ahoge"
  | "arm_relaxed_L"
  | "arm_relaxed_R"
  | "arm_hold_earcup"
  | "arm_peace"
  | "arm_wave"
  | "arm_thumbs_up"
  | "arm_crossed_pout"
  | "arm_clasped_sad"
  | "arm_heart_hands"
  | "arm_hold_mic"
  | "arm_clap"
  | "arm_surprised_up"
  | "arm_air_guitar"
  | "arm_fan_hot";

export const DEFAULT_RIG_ANCHORS: Record<RigAnchorKey, LayerAnchor> = {
  back_hair: {
    cx: 300,
    cy: 428,
    w: 332,
    pivotX: 0.5,
    pivotY: 0.16,
    parallaxZ: -0.65,
  },
  torso_hoodie: {
    cx: 300,
    cy: 602,
    w: 264,
    pivotX: 0.5,
    pivotY: 0.55,
    parallaxZ: 0,
  },
  head_neck_blank: {
    cx: 300,
    cy: 312,
    w: 254,
    h: 342,
    pivotX: 0.5,
    pivotY: 0.82,
    parallaxZ: 0,
  },
  cheek_pout: {
    cx: 300,
    cy: 346,
    w: 216,
    h: 138,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.25,
  },
  eye_sclera_L: {
    cx: 251,
    cy: 304,
    w: 68,
    pivotX: 0.5,
    pivotY: 0.55,
    parallaxZ: 0.36,
  },
  eye_sclera_R: {
    cx: 349,
    cy: 304,
    w: 68,
    pivotX: 0.5,
    pivotY: 0.55,
    parallaxZ: 0.36,
  },
  eye_iris_L: {
    cx: 254,
    cy: 307,
    w: 35,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.34,
  },
  eye_iris_R: {
    cx: 346,
    cy: 307,
    w: 35,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.34,
  },
  eyes_happy: {
    cx: 300,
    cy: 306,
    w: 166,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.36,
  },
  eyes_closed: {
    cx: 300,
    cy: 310,
    w: 164,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.36,
  },
  eyes_half: {
    cx: 300,
    cy: 304,
    w: 166,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.36,
  },
  eyes_teary: {
    cx: 300,
    cy: 306,
    w: 168,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.36,
  },
  brows: {
    cx: 300,
    cy: 264,
    w: 140,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.42,
  },
  mouth_smile: {
    cx: 300,
    cy: 360,
    w: 42,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.38,
  },
  mouth_cat: {
    cx: 300,
    cy: 360,
    w: 54,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.38,
  },
  mouth_open_a: {
    cx: 300,
    cy: 362,
    w: 54,
    pivotX: 0.5,
    pivotY: 0.3,
    parallaxZ: 0.38,
  },
  mouth_open_i: {
    cx: 300,
    cy: 362,
    w: 52,
    pivotX: 0.5,
    pivotY: 0.35,
    parallaxZ: 0.38,
  },
  mouth_open_o: {
    cx: 300,
    cy: 362,
    w: 32,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.38,
  },
  mouth_pout: {
    cx: 300,
    cy: 360,
    w: 42,
    pivotX: 0.5,
    pivotY: 0.5,
    parallaxZ: 0.38,
  },
  side_lock_L: {
    cx: 192,
    cy: 404,
    w: 64,
    pivotX: 0.65,
    pivotY: 0.08,
    parallaxZ: 0.48,
  },
  side_lock_R: {
    cx: 408,
    cy: 404,
    w: 64,
    pivotX: 0.35,
    pivotY: 0.08,
    parallaxZ: 0.48,
  },
  front_bangs_gear: {
    cx: 300,
    cy: 236,
    w: 306,
    pivotX: 0.5,
    pivotY: 0.45,
    parallaxZ: 0.68,
  },
  ahoge: {
    cx: 315,
    cy: 110,
    w: 74,
    pivotX: 0.28,
    pivotY: 0.88,
    parallaxZ: 0.55,
  },
  arm_relaxed_L: {
    cx: 184,
    cy: 654,
    w: 108,
    pivotX: 0.6,
    pivotY: 0.14,
    parallaxZ: 0,
  },
  arm_relaxed_R: {
    cx: 416,
    cy: 654,
    w: 108,
    pivotX: 0.4,
    pivotY: 0.14,
    parallaxZ: 0,
  },
  arm_hold_earcup: {
    cx: 152,
    cy: 458,
    w: 182,
    pivotX: 0.68,
    pivotY: 0.78,
    parallaxZ: 0.18,
  },
  arm_peace: {
    cx: 458,
    cy: 508,
    w: 204,
    pivotX: 0.25,
    pivotY: 0.78,
    parallaxZ: 0.18,
  },
  arm_wave: {
    cx: 170,
    cy: 518,
    w: 172,
    pivotX: 0.7,
    pivotY: 0.82,
    parallaxZ: 0.15,
  },
  arm_thumbs_up: {
    cx: 432,
    cy: 518,
    w: 172,
    pivotX: 0.3,
    pivotY: 0.82,
    parallaxZ: 0.15,
  },
  arm_crossed_pout: {
    cx: 300,
    cy: 600,
    w: 332,
    pivotX: 0.5,
    pivotY: 0.45,
    parallaxZ: 0.15,
  },
  arm_clasped_sad: {
    cx: 300,
    cy: 562,
    w: 322,
    pivotX: 0.5,
    pivotY: 0.4,
    parallaxZ: 0.15,
  },
  arm_heart_hands: {
    cx: 300,
    cy: 560,
    w: 340,
    pivotX: 0.5,
    pivotY: 0.4,
    parallaxZ: 0.15,
  },
  arm_hold_mic: {
    cx: 206,
    cy: 534,
    w: 224,
    pivotX: 0.55,
    pivotY: 0.75,
    parallaxZ: 0.2,
  },
  arm_clap: {
    cx: 300,
    cy: 568,
    w: 334,
    pivotX: 0.5,
    pivotY: 0.45,
    parallaxZ: 0.15,
  },
  arm_surprised_up: {
    cx: 300,
    cy: 562,
    w: 368,
    pivotX: 0.5,
    pivotY: 0.65,
    parallaxZ: 0.15,
  },
  arm_air_guitar: {
    cx: 300,
    cy: 588,
    w: 368,
    pivotX: 0.5,
    pivotY: 0.55,
    parallaxZ: 0.15,
  },
  arm_fan_hot: {
    cx: 300,
    cy: 558,
    w: 342,
    pivotX: 0.5,
    pivotY: 0.65,
    parallaxZ: 0.15,
  },
};

export interface ArmPieceSpec {
  assetKey: RigAnchorKey;
  anchorKey: RigAnchorKey;
  layer: "behind" | "front";
  side: "L" | "R" | "both";
}

export const ARM_POSE_CONFIGS: Record<ArmPoseKey, ArmPieceSpec[]> = {
  relaxed: [
    { assetKey: "arm_relaxed_L", anchorKey: "arm_relaxed_L", layer: "behind", side: "L" },
    { assetKey: "arm_relaxed_R", anchorKey: "arm_relaxed_R", layer: "behind", side: "R" },
  ],
  holdEarcup: [
    { assetKey: "arm_relaxed_R", anchorKey: "arm_relaxed_R", layer: "behind", side: "R" },
    { assetKey: "arm_hold_earcup", anchorKey: "arm_hold_earcup", layer: "front", side: "L" },
  ],
  peace: [
    { assetKey: "arm_relaxed_L", anchorKey: "arm_relaxed_L", layer: "behind", side: "L" },
    { assetKey: "arm_peace", anchorKey: "arm_peace", layer: "behind", side: "R" },
  ],
  wave: [
    { assetKey: "arm_relaxed_R", anchorKey: "arm_relaxed_R", layer: "behind", side: "R" },
    { assetKey: "arm_wave", anchorKey: "arm_wave", layer: "front", side: "L" },
  ],
  thumbsUp: [
    { assetKey: "arm_relaxed_L", anchorKey: "arm_relaxed_L", layer: "behind", side: "L" },
    { assetKey: "arm_thumbs_up", anchorKey: "arm_thumbs_up", layer: "front", side: "R" },
  ],
  holdMic: [
    { assetKey: "arm_relaxed_R", anchorKey: "arm_relaxed_R", layer: "behind", side: "R" },
    { assetKey: "arm_hold_mic", anchorKey: "arm_hold_mic", layer: "front", side: "L" },
  ],
  crossedPout: [
    { assetKey: "arm_crossed_pout", anchorKey: "arm_crossed_pout", layer: "front", side: "both" },
  ],
  claspedSad: [
    { assetKey: "arm_clasped_sad", anchorKey: "arm_clasped_sad", layer: "front", side: "both" },
  ],
  heartHands: [
    { assetKey: "arm_heart_hands", anchorKey: "arm_heart_hands", layer: "front", side: "both" },
  ],
  clap: [
    { assetKey: "arm_clap", anchorKey: "arm_clap", layer: "front", side: "both" },
  ],
  surprisedUp: [
    { assetKey: "arm_surprised_up", anchorKey: "arm_surprised_up", layer: "front", side: "both" },
  ],
  airGuitar: [
    { assetKey: "arm_air_guitar", anchorKey: "arm_air_guitar", layer: "front", side: "both" },
  ],
  fanHot: [
    { assetKey: "arm_fan_hot", anchorKey: "arm_fan_hot", layer: "front", side: "both" },
  ],
};

export function cloneAnchors(
  overrides?: Partial<Record<RigAnchorKey, Partial<LayerAnchor>>>
): Record<RigAnchorKey, LayerAnchor> {
  const out = {} as Record<RigAnchorKey, LayerAnchor>;
  for (const key of Object.keys(DEFAULT_RIG_ANCHORS) as RigAnchorKey[]) {
    out[key] = { ...DEFAULT_RIG_ANCHORS[key], ...(overrides?.[key] ?? {}) };
  }
  return out;
}
