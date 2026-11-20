# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Office Coworkers (Members / VIPs / Remote DJs):** Joining via QR code or LAN/tunnel URL on smartphones or desktop browsers during workdays to search songs, vote on the democratic queue, listen on personal headphones, send live reactions/chat, and play multiplayer music minigames.
- **Office Host DJ:** Running the host console on the computer physically connected to the room speakers (`/#/host?token=...`), managing playback, DSP audio settings (Auto-DJ, Karaoke Vocal Cut, Crossfade, Browser/Native output), room roles, YouTube session cookies, and party game lobbies.

## Product Purpose

IsThisOurJukebox V2 is a zero-friction, standalone collaborative office radio & LAN jukebox that turns a shared workspace sound system into an interactive communal music broadcast booth, synchronized silent-disco headphone stream, live mascot stage, and multiplayer party arcade without requiring coworker accounts or native app installs.

## Positioning

A self-contained single-binary LAN broadcast jukebox combining direct in-memory audio streaming (bypassing fragile YouTube iframe embeds), a real-time 60fps reactive mascot DJ (Juke-chan), 5-tier synced lyrics with Japanese Hepburn Romaji transcription, and 4 real-time multiplayer music minigames.

## Operating Context

- **Shared Speaker Environment:** Used on an office desktop/laptop connected to physical speakers alongside coworkers interacting primarily on mobile phones or secondary browser tabs.
- **Multi-Mode Usage:** Balances *Operate* efficiency (fast song search, queue voting, audio transport, DSP toggles, member management) with *Experience* delight (Juke-chan's beat-synced stage, synchronized karaoke lyrics, and party arcade games).

## Capabilities and Constraints

- **Core Capabilities:** Real-time WebSocket state sync, democratic weighted upvoting, YouTube/YouTube Music/SoundCloud search & stream proxy, Silent Disco Web Audio headphone sync, Karaoke Vocal Reducer DSP, Auto-DJ, 5-tier synced lyrics + Kuroshiro Romaji, Room Chat & Activity Log, YouTube CDP cookie auth, and 4 minigames (Song Guess Trivia, Lyric Bomb, Beat Sprinter, osu!mania 4K).
- **Technical Constraints:** Vue 3 + Vite + Tailwind CSS v4 frontend compiled into a standalone Bun + Hono binary (`backend` + `frontend` monorepo). All existing WebSocket contracts, audio engine hooks, keyboard shortcuts, and accessibility focus traps must remain intact. Zero audio files are stored on disk.

## Brand Commitments

- **Mascot:** Juke-chan is the resident headphone-wearing anime DJ mascot whose mood (`hype`, `lofi`, `romance`, `galau`), bounce speed, and dialogue respond dynamically to music metadata, FFT bass energy, and room events.
- **Tone:** Energetic, approachable, playful office-arcade broadcast vibe in natural, conversational English.

## Product Principles

1. **Instant Action Over Modal Friction:** Everyday queue voting, song requests, and playback telemetry should be immediately accessible without dismissing blocking overlays.
2. **Mobile-First QR Ergonomics:** Coworkers scanning the QR code on phones get a native-feeling tabbed experience with a persistent mini-deck and thumb-friendly controls.
3. **Zero-Stutter Broadcast Reliability:** Visual polish and animations must never interfere with audio playback continuity, WebSocket updates, or game timing accuracy.
4. **Legibility First:** High-energy anime styling lives in crisp geometry, tactical telemetry badges, and vivid contrast accents—never skewed text blocks that hinder reading track titles or lyrics.
