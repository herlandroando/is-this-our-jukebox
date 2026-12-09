"""
Process Gemini Flow raw Juke-chan chroma-key assets into clean transparent WebP layers
and sprite-sliced parts for the WebGL2 2.5D Live2D rig.

Usage:
  python scripts/process_jukechan_assets.py
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "jukechan-raw"
OUT_DIR = ROOT / "frontend" / "public" / "assets" / "jukechan"
SCRATCH_PREVIEW = ROOT / "assets" / "jukechan-raw" / "_composite_preview.png"

LOGICAL_W = 600
LOGICAL_H = 800


def resolve_raw_file(stem: str) -> Path:
  """Prefer PNG over JPG when both exist for the same numbered raw asset."""
  for ext in (".png", ".jpg", ".jpeg", ".webp"):
    candidate = RAW_DIR / f"{stem}{ext}"
    if candidate.exists():
      return candidate
  raise FileNotFoundError(f"Missing raw asset for stem '{stem}' in {RAW_DIR}")


def chroma_key_rgba(img: Image.Image) -> Image.Image:
  """
  Remove pure chroma-key green (#00FF00) background using HSV + greenness matting,
  preserve cyan/blue highlights untouched, and apply green spill decontamination.
  """
  arr = np.asarray(img.convert("RGBA"), dtype=np.float32) / 255.0
  r = arr[..., 0]
  g = arr[..., 1]
  b = arr[..., 2]
  orig_a = arr[..., 3]

  cmax = np.maximum(np.maximum(r, g), b)
  cmin = np.minimum(np.minimum(r, g), b)
  delta = cmax - cmin

  # Vectorized Hue in degrees [0, 360)
  hue = np.zeros_like(cmax)
  nz = delta > 1e-5
  mask_r = nz & (cmax == r)
  mask_g = nz & (cmax == g)
  mask_b = nz & (cmax == b)

  hue[mask_r] = (60.0 * (((g[mask_r] - b[mask_r]) / delta[mask_r]) % 6.0))
  hue[mask_g] = (60.0 * (((b[mask_g] - r[mask_g]) / delta[mask_g]) + 2.0))
  hue[mask_b] = (60.0 * (((r[mask_b] - g[mask_b]) / delta[mask_b]) + 4.0))

  sat = np.where(cmax > 1e-5, delta / cmax, 0.0)
  val = cmax
  max_rb = np.maximum(r, b)
  min_rb = np.minimum(r, b)
  greenness = g - max_rb

  # Green hue range [72°, 162°] excludes cyan (~180°) and warm yellow (<65°)
  # Lower sat threshold (0.12) also cleans pale green fringes against white sclera
  in_green_hue = (hue >= 72.0) & (hue <= 162.0)
  is_bg_candidate = in_green_hue & (sat > 0.12) & (val > 0.14) & (greenness > 0.032)

  # Smooth alpha matte ramp over greenness [0.032 .. 0.14]
  key_alpha = np.ones_like(orig_a)
  ramp = np.clip(1.0 - (greenness - 0.032) / 0.108, 0.0, 1.0)
  key_alpha = np.where(is_bg_candidate, ramp, key_alpha)

  # Kill ultra-faint JPEG green noise completely
  key_alpha = np.where(key_alpha < 0.05, 0.0, key_alpha)
  final_a = orig_a * key_alpha

  # Green spill decontamination on surviving edge pixels (pull G below max_rb to prevent olive cast)
  spill_mask = (final_a > 0.0) & (g > max_rb) & (hue >= 62.0) & (hue <= 168.0)
  target_g = 0.58 * max_rb + 0.42 * min_rb
  clean_g = np.where(spill_mask, np.minimum(g, target_g), g)

  # Slightly tighten semi-transparent dark-green fringe edges
  partial_edge = spill_mask & (final_a < 0.90)
  clean_r = np.where(partial_edge, r * 0.88, r)
  clean_b = np.where(partial_edge, b * 0.88, b)

  out = np.stack([clean_r, clean_g, clean_b, final_a], axis=-1)
  out_u8 = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
  return Image.fromarray(out_u8, mode="RGBA")


def trim_rgba(img: Image.Image, pad: int = 4, alpha_thresh: int = 10) -> Image.Image:
  """Crop to non-transparent bounding box with safety padding."""
  arr = np.asarray(img)
  alpha = arr[..., 3]
  ys, xs = np.where(alpha > alpha_thresh)
  if len(xs) == 0 or len(ys) == 0:
    return img
  h, w = alpha.shape
  x0 = max(0, int(xs.min()) - pad)
  y0 = max(0, int(ys.min()) - pad)
  x1 = min(w, int(xs.max()) + 1 + pad)
  y1 = min(h, int(ys.max()) + 1 + pad)
  return img.crop((x0, y0, x1, y1))


def find_valley_split(img: Image.Image, axis: int, target_frac: float, window_frac: float = 0.14) -> int:
  """Find the column (axis=1) or row (axis=0) with minimal total alpha near target_frac."""
  alpha = np.asarray(img)[..., 3].astype(np.int64)
  size = alpha.shape[1] if axis == 1 else alpha.shape[0]
  center = int(size * target_frac)
  half_w = max(8, int(size * window_frac))
  lo = max(1, center - half_w)
  hi = min(size - 1, center + half_w)

  profile = alpha[:, lo:hi].sum(axis=0) if axis == 1 else alpha[lo:hi, :].sum(axis=1)
  zero_indices = np.where(profile == 0)[0]
  if len(zero_indices) > 0:
    # Pick midpoint of the widest transparent gap near target
    best_mid = int(zero_indices[len(zero_indices) // 2])
    return lo + best_mid
  return lo + int(np.argmin(profile))


def split_horizontal_pair(img: Image.Image, pad: int = 4) -> Tuple[Image.Image, Image.Image]:
  """Split a side-by-side 2-part sheet cleanly along the central valley."""
  sx = find_valley_split(img, axis=1, target_frac=0.5, window_frac=0.18)
  w, h = img.size
  left = trim_rgba(img.crop((0, 0, sx, h)), pad=pad)
  right = trim_rgba(img.crop((sx, 0, w, h)), pad=pad)
  return left, right


def slice_2x3_grid(img: Image.Image) -> List[List[Image.Image]]:
  """Slice a 2-row by 3-column sprite sheet using transparent valley splits."""
  w, h = img.size
  y_mid = find_valley_split(img, axis=0, target_frac=0.5, window_frac=0.15)
  x_1 = find_valley_split(img, axis=1, target_frac=1.0 / 3.0, window_frac=0.10)
  x_2 = find_valley_split(img, axis=1, target_frac=2.0 / 3.0, window_frac=0.10)

  xs = [0, x_1, x_2, w]
  ys = [0, y_mid, h]

  grid: List[List[Image.Image]] = []
  for r in range(2):
    row_imgs: List[Image.Image] = []
    for c in range(3):
      cell = img.crop((xs[c], ys[r], xs[c + 1], ys[r + 1]))
      row_imgs.append(trim_rgba(cell, pad=4))
    grid.append(row_imgs)
  return grid


def strip_top_eyebrows(eye_cell: Image.Image, label: str) -> Image.Image:
  """
  Some cells in 08_eyes_sheet include floating eyebrows above the eyes.
  Detect a small separated horizontal band in the upper half and remove it.
  """
  arr = np.asarray(eye_cell)
  alpha = arr[..., 3]
  row_active = (alpha > 14).any(axis=1)
  h = len(row_active)

  bands: List[Tuple[int, int]] = []
  in_band = False
  start = 0
  for y, active in enumerate(row_active):
    if active and not in_band:
      start = y
      in_band = True
    elif not active and in_band:
      bands.append((start, y))
      in_band = False
  if in_band:
    bands.append((start, h))

  if len(bands) >= 2:
    b0_start, b0_end = bands[0]
    b1_start, _ = bands[1]
    b0_height = b0_end - b0_start
    gap = b1_start - b0_end
    if b0_end < int(h * 0.48) and b0_height < int(h * 0.28) and gap >= 4:
      cropped = eye_cell.crop((0, max(0, b1_start - 3), eye_cell.width, eye_cell.height))
      print(f"  [eye-brow-strip] {label}: stripped top band y={b0_start}..{b0_end} (gap={gap}px)")
      return trim_rgba(cropped, pad=4)
  return eye_cell


def split_three_horizontal_icons(cell: Image.Image) -> Tuple[Image.Image, Image.Image, Image.Image]:
  """Split a cell containing 3 horizontal icons (heart, star, spiral) by X-spans."""
  arr = np.asarray(cell)
  col_active = (arr[..., 3] > 16).any(axis=0)
  w = len(col_active)

  spans: List[Tuple[int, int]] = []
  in_span = False
  start = 0
  for x, active in enumerate(col_active):
    if active and not in_span:
      start = x
      in_span = True
    elif not active and in_span:
      if x - start >= 8:
        spans.append((start, x))
      in_span = False
  if in_span and (w - start >= 8):
    spans.append((start, w))

  if len(spans) == 3:
    icons = [
      trim_rgba(cell.crop((max(0, s[0] - 3), 0, min(w, s[1] + 3), cell.height)), pad=3)
      for s in spans
    ]
    return icons[0], icons[1], icons[2]

  # Fallback to valley thirds
  x1 = find_valley_split(cell, axis=1, target_frac=1.0 / 3.0, window_frac=0.14)
  x2 = find_valley_split(cell, axis=1, target_frac=2.0 / 3.0, window_frac=0.14)
  return (
    trim_rgba(cell.crop((0, 0, x1, cell.height)), pad=3),
    trim_rgba(cell.crop((x1, 0, x2, cell.height)), pad=3),
    trim_rgba(cell.crop((x2, 0, w, cell.height)), pad=3),
  )


def make_mini_avatar(master_trimmed: Image.Image) -> Image.Image:
  """Create a crisp 256x256 portrait crop centered on Juke-chan's head & headphones."""
  w, h = master_trimmed.size
  # Character head & headphones sit in upper ~54% of bust-up image
  crop_size = int(min(w * 0.92, h * 0.54))
  cx = w // 2
  cy = int(h * 0.30)
  x0 = max(0, cx - crop_size // 2)
  y0 = max(0, cy - crop_size // 2)
  x1 = min(w, x0 + crop_size)
  y1 = min(h, y0 + crop_size)

  square = master_trimmed.crop((x0, y0, x1, y1))
  # Paste onto subtle dark studio backdrop so semi-transparent rim looks clean in circular avatar
  bg = Image.new("RGBA", square.size, (15, 18, 30, 255))
  bg.alpha_composite(square)
  return bg.resize((256, 256), Image.Resampling.LANCZOS)


def save_asset(
  manifest: Dict[str, dict],
  key: str,
  img: Image.Image,
  max_dim: Optional[int] = None,
) -> Image.Image:
  """Resize cleanly if oversized, save as lossless/high-quality RGBA WebP, and register in manifest."""
  out = img
  if max_dim and max(out.width, out.height) > max_dim:
    scale = max_dim / max(out.width, out.height)
    out = out.resize(
      (max(1, int(round(out.width * scale))), max(1, int(round(out.height * scale)))),
      Image.Resampling.LANCZOS,
    )
  filename = f"{key}.webp"
  out_path = OUT_DIR / filename
  out.save(out_path, format="WEBP", quality=92, method=6)
  manifest[key] = {
    "file": f"/assets/jukechan/{filename}",
    "width": out.width,
    "height": out.height,
  }
  print(f"  saved {filename:28s} ({out.width}x{out.height})")
  return out


def main() -> None:
  OUT_DIR.mkdir(parents=True, exist_ok=True)
  manifest: Dict[str, dict] = {}
  saved_images: Dict[str, Image.Image] = {}

  def load_keyed(stem: str, pad: int = 4) -> Image.Image:
    path = resolve_raw_file(stem)
    print(f"Processing {path.name} ...")
    with Image.open(path) as im:
      keyed = chroma_key_rgba(im)
      return trim_rgba(keyed, pad=pad)

  # 1. Master reference & Mini avatar
  master = load_keyed("01_master_ref")
  saved_images["master_ref"] = save_asset(manifest, "master_ref", master, max_dim=900)
  mini = make_mini_avatar(master)
  saved_images["mini_avatar"] = save_asset(manifest, "mini_avatar", mini)

  # 2. Core Live2D structural parts
  saved_images["torso_hoodie"] = save_asset(manifest, "torso_hoodie", load_keyed("02_torso_hoodie"), max_dim=850)
  saved_images["head_neck_blank"] = save_asset(manifest, "head_neck_blank", load_keyed("03_head_neck_blank"), max_dim=800)
  saved_images["back_hair"] = save_asset(manifest, "back_hair", load_keyed("04_back_hair"), max_dim=900)
  saved_images["front_bangs_gear"] = save_asset(manifest, "front_bangs_gear", load_keyed("05_front_bangs_gear"), max_dim=800)

  side_l, side_r = split_horizontal_pair(load_keyed("06_side_locks"))
  saved_images["side_lock_L"] = save_asset(manifest, "side_lock_L", side_l, max_dim=650)
  saved_images["side_lock_R"] = save_asset(manifest, "side_lock_R", side_r, max_dim=650)

  saved_images["ahoge"] = save_asset(manifest, "ahoge", load_keyed("07_ahoge"), max_dim=350)

  # 3. Eyes sprite sheet (2x3)
  eyes_raw = Image.open(resolve_raw_file("08_eyes_sheet"))
  print("Processing 08_eyes_sheet ...")
  eyes_keyed = chroma_key_rgba(eyes_raw)
  eyes_grid = slice_2x3_grid(eyes_keyed)

  sclera_pair = strip_top_eyebrows(eyes_grid[0][0], "eye_sclera_pair")
  sclera_l, sclera_r = split_horizontal_pair(sclera_pair, pad=2)
  saved_images["eye_sclera_L"] = save_asset(manifest, "eye_sclera_L", sclera_l, max_dim=260)
  saved_images["eye_sclera_R"] = save_asset(manifest, "eye_sclera_R", sclera_r, max_dim=260)

  iris_l, iris_r = split_horizontal_pair(eyes_grid[0][1], pad=2)
  saved_images["eye_iris_L"] = save_asset(manifest, "eye_iris_L", iris_l, max_dim=200)
  saved_images["eye_iris_R"] = save_asset(manifest, "eye_iris_R", iris_r, max_dim=200)

  saved_images["eyes_happy"] = save_asset(manifest, "eyes_happy", strip_top_eyebrows(eyes_grid[0][2], "eyes_happy"), max_dim=460)
  saved_images["eyes_closed"] = save_asset(manifest, "eyes_closed", strip_top_eyebrows(eyes_grid[1][0], "eyes_closed"), max_dim=460)
  saved_images["eyes_half"] = save_asset(manifest, "eyes_half", strip_top_eyebrows(eyes_grid[1][1], "eyes_half"), max_dim=460)
  saved_images["eyes_teary"] = save_asset(manifest, "eyes_teary", strip_top_eyebrows(eyes_grid[1][2], "eyes_teary"), max_dim=460)

  # 4. Brows & Specials sprite sheet (2x3)
  brows_raw = Image.open(resolve_raw_file("09_brows_specials_sheet"))
  print("Processing 09_brows_specials_sheet ...")
  brows_grid = slice_2x3_grid(chroma_key_rgba(brows_raw))

  saved_images["brows_neutral"] = save_asset(manifest, "brows_neutral", brows_grid[0][0], max_dim=460)
  saved_images["brows_happy"] = save_asset(manifest, "brows_happy", brows_grid[0][1], max_dim=460)
  saved_images["brows_angry"] = save_asset(manifest, "brows_angry", brows_grid[0][2], max_dim=460)
  saved_images["brows_sad"] = save_asset(manifest, "brows_sad", brows_grid[1][0], max_dim=460)
  saved_images["cheek_pout"] = save_asset(manifest, "cheek_pout", brows_grid[1][1], max_dim=460)

  fx_heart, fx_star, fx_spiral = split_three_horizontal_icons(brows_grid[1][2])
  saved_images["eye_fx_heart"] = save_asset(manifest, "eye_fx_heart", fx_heart, max_dim=160)
  saved_images["eye_fx_star"] = save_asset(manifest, "eye_fx_star", fx_star, max_dim=160)
  saved_images["eye_fx_spiral"] = save_asset(manifest, "eye_fx_spiral", fx_spiral, max_dim=160)

  # 5. Mouths sprite sheet (2x3)
  mouths_raw = Image.open(resolve_raw_file("10_mouths_sheet"))
  print("Processing 10_mouths_sheet ...")
  mouths_grid = slice_2x3_grid(chroma_key_rgba(mouths_raw))

  saved_images["mouth_smile"] = save_asset(manifest, "mouth_smile", mouths_grid[0][0], max_dim=260)
  saved_images["mouth_cat"] = save_asset(manifest, "mouth_cat", mouths_grid[0][1], max_dim=260)
  saved_images["mouth_open_a"] = save_asset(manifest, "mouth_open_a", mouths_grid[0][2], max_dim=260)
  saved_images["mouth_open_i"] = save_asset(manifest, "mouth_open_i", mouths_grid[1][0], max_dim=260)
  saved_images["mouth_open_o"] = save_asset(manifest, "mouth_open_o", mouths_grid[1][1], max_dim=260)
  saved_images["mouth_pout"] = save_asset(manifest, "mouth_pout", mouths_grid[1][2], max_dim=260)

  # 6. Full Deluxe Arm & Hand Poses (all 13 poses)
  arm_relaxed_l, arm_relaxed_r = split_horizontal_pair(load_keyed("11_arm_relaxed"))
  saved_images["arm_relaxed_L"] = save_asset(manifest, "arm_relaxed_L", arm_relaxed_l, max_dim=700)
  saved_images["arm_relaxed_R"] = save_asset(manifest, "arm_relaxed_R", arm_relaxed_r, max_dim=700)

  saved_images["arm_hold_earcup"] = save_asset(manifest, "arm_hold_earcup", load_keyed("12_arm_hold_earcup"), max_dim=700)
  saved_images["arm_peace"] = save_asset(manifest, "arm_peace", load_keyed("13_arm_peace"), max_dim=700)

  arm_wave, arm_thumbs = split_horizontal_pair(load_keyed("14_arm_wave_thumbs"))
  saved_images["arm_wave"] = save_asset(manifest, "arm_wave", arm_wave, max_dim=700)
  saved_images["arm_thumbs_up"] = save_asset(manifest, "arm_thumbs_up", arm_thumbs, max_dim=700)

  saved_images["arm_crossed_pout"] = save_asset(manifest, "arm_crossed_pout", load_keyed("15_arm_crossed_pout"), max_dim=750)

  arm_clasped, arm_heart = split_horizontal_pair(load_keyed("16_arm_clasped_heart"))
  saved_images["arm_clasped_sad"] = save_asset(manifest, "arm_clasped_sad", arm_clasped, max_dim=750)
  saved_images["arm_heart_hands"] = save_asset(manifest, "arm_heart_hands", arm_heart, max_dim=750)

  saved_images["arm_hold_mic"] = save_asset(manifest, "arm_hold_mic", load_keyed("17_arm_hold_mic"), max_dim=700)

  arm_clap, arm_surprised = split_horizontal_pair(load_keyed("18_arm_clap_surprised"))
  saved_images["arm_clap"] = save_asset(manifest, "arm_clap", arm_clap, max_dim=750)
  saved_images["arm_surprised_up"] = save_asset(manifest, "arm_surprised_up", arm_surprised, max_dim=750)

  arm_guitar, arm_fan = split_horizontal_pair(load_keyed("19_arm_guitar_fan"))
  saved_images["arm_air_guitar"] = save_asset(manifest, "arm_air_guitar", arm_guitar, max_dim=750)
  saved_images["arm_fan_hot"] = save_asset(manifest, "arm_fan_hot", arm_fan, max_dim=750)

  # Save manifest.json
  manifest_path = OUT_DIR / "manifest.json"
  manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
  print(f"\nWrote {len(manifest)} assets & manifest -> {manifest_path}")


if __name__ == "__main__":
  main()
