# Design System — Urban Anime Rhythm & Broadcast HUD

## Visual World

An **Urban Anime Rhythm & Broadcast HUD** inspired by *Zenless Zone Zero*, *Arknights: Endfield*, *Project Sekai*, and *Muse Dash*. Clean tactical carbon-ink consoles paired with high-voltage broadcast accents, crisp 0° un-skewed typography, hard offset shadows, subtle halftone dot textures, and spring-physics responsiveness.

## Color System

| Token | Hex / Value | Role |
|---|---|---|
| `--bg-base` | `#090b10` | Deep Carbon Ink canvas background |
| `--bg-surface` | `#11141d` | Primary tactical card / console panel background |
| `--bg-surface-hover` | `#171b26` | Interactive surface hover |
| `--bg-elevated` | `#161a25` | Nested controls, inputs, channel tabs |
| `--accent-lime` (`--accent-primary`) | `#d4ff00` | Signal Acid-Lime — primary CTAs, active tabs, upvote active, stage beacon |
| `--accent-cyan` | `#00f0ff` | Electric Cyan — live audio telemetry, DJ badges, synced Romaji, active seeker tail |
| `--accent-coral` | `#ff3366` | On-Air Coral — live broadcast status, Vocal Cut DSP, bomb/alert states |
| `--accent-amber` | `#ffb800` | Starlight Amber — Host/VIP crown badges, Rank #1, Favorites |
| `--color-success` | `#10b981` | Headphone sync & active status |
| `--text-primary` | `#f4f6fb` | Primary crisp text |
| `--text-secondary` | `#9ba3b8` | Artist names, descriptions |
| `--text-muted` | `#6c748a` | Telemetry timestamps, subtle captions (WCAG-readable on `#11141d`) |

## Typography

- **Display / Tactical Headers (`--font-display`):** `Chakra Petch`, 600–700 weight, uppercase tracking (`0.03em`–`0.06em`) for broadcast headers, channel tabs, game cartridges, and numeric counters.
- **UI Body & Lyrics (`--font-sans`):** `Outfit`, 400–800 weight for song titles, queue cards, chat bubbles, and synced karaoke lyrics.
- **Telemetry & Shortcuts (`--font-mono`):** `JetBrains Mono`, `font-variant-numeric: tabular-nums` for timestamps, room stats, BPM/DSP telemetry, and `[1]`–`[6]` / `[ESC]` badges.

## Geometry & Elevation

- **Zero Skew Rule:** All text containers, cards, tabs, and modals sit strictly at `0°` (`transform: none`) for effortless legibility and crisp alignment.
- **Tactical Borders & Hard Offset Shadows:** Panels use `1.5px`–`2px` crisp borders (`rgba(255, 255, 255, 0.16)`) with solid offset drop shadows (`4px 4px 0px #000000` / `6px 6px 0px #000000`) and consistent `8px`–`12px` corner radii.
- **High-Contrast Button Discipline:** Primary Acid-Lime (`#d4ff00`) and Electric Cyan (`#00f0ff`) buttons always pair with `#090b10` dark ink text (> 12:1 contrast). Coral (`#ff3366`) pairs with `#ffffff` text.

## Surface Architecture

- **Desktop & Host (Persistent Broadcast Console):** 12-column live layout keeping Juke-chan Stage + Now Playing Telemetry Deck persistently visible alongside the active Workspace Channel (`Queue`, `Catalog`, `Lyrics`, `Arcade`, `Studio DSP`, `Chat`), with a 1-click **Stage Focus [TV]** mode toggle.
- **Mobile (App-Native Tabbed Workspace):** Fixed header, persistent compact Now-Playing + Headphone Tune-In bar, in-place tabbed viewport (`Queue`, `Catalog`, `Stage`, `Lyrics`, `Chat`, `Arcade`), and a thumb-friendly docked bottom navigation bar—no blocking popup overlay sheets for core navigation.
