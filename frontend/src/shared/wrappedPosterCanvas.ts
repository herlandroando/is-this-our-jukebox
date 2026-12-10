import type { TrackMood, WrappedStoryPayload } from "./types.ts";

const MOOD_COLORS: Record<TrackMood, string> = {
  hype: "#d4ff00",
  lofi: "#00f0ff",
  romance: "#ffb800",
  galau: "#ff3366",
};

const MOOD_LABELS: Record<TrackMood, string> = {
  hype: "HYPE",
  lofi: "LO-FI",
  romance: "ROMANCE",
  galau: "GALAU",
};

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawTacticalCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  borderColor: string = "rgba(255,255,255,0.18)",
  fillColor: string = "#11141d"
) {
  // Hard offset shadow
  ctx.fillStyle = "#000000";
  roundRectPath(ctx, x + 8, y + 8, w, h, 16);
  ctx.fill();

  // Main surface
  ctx.fillStyle = fillColor;
  roundRectPath(ctx, x, y, w, h, 16);
  ctx.fill();

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = borderColor;
  ctx.stroke();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = (text || "").trim();
  if (!clean) return "";
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let end = clean.length;
  while (end > 1 && ctx.measureText(clean.slice(0, end) + "…").width > maxWidth) {
    end -= 1;
  }
  return clean.slice(0, end) + "…";
}

export function downloadWrappedPoster(wrapped: WrappedStoryPayload): void {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const poster = wrapped.slides.poster;
  const moodColor = MOOD_COLORS[poster.dominantMood] || "#d4ff00";

  // 1. Carbon Ink Background + Subtle Halftone Grid
  ctx.fillStyle = "#090b10";
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
  for (let gx = 24; gx < width; gx += 32) {
    for (let gy = 24; gy < height; gy += 32) {
      ctx.fillRect(gx, gy, 2, 2);
    }
  }

  // Top broadcast accent strip
  ctx.fillStyle = "#d4ff00";
  ctx.fillRect(0, 0, width * 0.45, 10);
  ctx.fillStyle = "#00f0ff";
  ctx.fillRect(width * 0.45, 0, width * 0.35, 10);
  ctx.fillStyle = "#ff3366";
  ctx.fillRect(width * 0.8, 0, width * 0.2, 10);

  // 2. Header Block
  const padX = 56;
  const contentW = width - padX * 2;

  ctx.fillStyle = "#00f0ff";
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.fillText("ISTHISOURJUKEBOX // BROADCAST RECAP", padX, 74);

  // Period pill
  const periodTag = wrapped.periodLabel.toUpperCase();
  ctx.font = '700 20px "JetBrains Mono", monospace';
  const pillW = Math.max(150, ctx.measureText(periodTag).width + 44);
  const pillX = width - padX - pillW;
  ctx.fillStyle = "#d4ff00";
  roundRectPath(ctx, pillX, 46, pillW, 40, 8);
  ctx.fill();
  ctx.fillStyle = "#090b10";
  ctx.textAlign = "center";
  ctx.fillText(periodTag, pillX + pillW / 2, 73);
  ctx.textAlign = "left";

  ctx.fillStyle = "#f4f6fb";
  ctx.font = '800 54px "Chakra Petch", "Outfit", sans-serif';
  ctx.fillText(truncateText(ctx, poster.headline, contentW), padX, 146);

  // 3. KPI Row (Plays, Listening Time, Dominant Mood)
  const kpiY = 184;
  const kpiGap = 20;
  const kpiW = (contentW - kpiGap * 2) / 3;
  const kpiH = 136;

  const kpis = [
    {
      label: "TRACKS SPUN",
      value: poster.totalPlays.toLocaleString(),
      accent: "#d4ff00",
    },
    {
      label: "MINUTES ON AIR",
      value: `${poster.totalMinutes.toLocaleString()}m`,
      accent: "#00f0ff",
    },
    {
      label: "DOMINANT VIBE",
      value: MOOD_LABELS[poster.dominantMood] || "HYPE",
      accent: moodColor,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const kx = padX + idx * (kpiW + kpiGap);
    drawTacticalCard(ctx, kx, kpiY, kpiW, kpiH, kpi.accent);
    ctx.fillStyle = "#9ba3b8";
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.fillText(kpi.label, kx + 24, kpiY + 42);
    ctx.fillStyle = kpi.accent;
    ctx.font = '800 44px "Chakra Petch", "Outfit", sans-serif';
    ctx.fillText(kpi.value, kx + 24, kpiY + 102);
  });

  // 4. Mood DNA Stacked Bar
  const moodY = 352;
  drawTacticalCard(ctx, padX, moodY, contentW, 128, "rgba(255,255,255,0.2)");
  ctx.fillStyle = "#f4f6fb";
  ctx.font = '700 22px "Chakra Petch", sans-serif';
  ctx.fillText("OFFICE MOOD DNA", padX + 26, moodY + 38);

  const breakdown = wrapped.slides.moodDna.breakdown;
  const barX = padX + 26;
  const barY = moodY + 56;
  const barW = contentW - 52;
  const barH = 26;

  ctx.fillStyle = "#161a25";
  roundRectPath(ctx, barX, barY, barW, barH, 8);
  ctx.fill();

  if (breakdown.length > 0) {
    let curX = barX;
    breakdown.forEach((entry, idx) => {
      const segW =
        idx === breakdown.length - 1
          ? Math.max(0, barX + barW - curX)
          : Math.round((entry.percent / 100) * barW);
      if (segW > 0) {
        ctx.fillStyle = MOOD_COLORS[entry.mood] || "#d4ff00";
        ctx.fillRect(curX, barY, segW, barH);
        curX += segW;
      }
    });
    // Legend row
    let legX = barX;
    ctx.font = '700 17px "JetBrains Mono", monospace';
    breakdown.forEach((entry) => {
      const col = MOOD_COLORS[entry.mood] || "#d4ff00";
      ctx.fillStyle = col;
      ctx.fillRect(legX, moodY + 98, 12, 12);
      ctx.fillStyle = "#f4f6fb";
      const txt = `${MOOD_LABELS[entry.mood]} ${entry.percent}%`;
      ctx.fillText(txt, legX + 18, moodY + 110);
      legX += ctx.measureText(txt).width + 44;
    });
  } else {
    ctx.fillStyle = "#6c748a";
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText("Play tracks to unlock Mood DNA telemetry", barX + 12, barY + 19);
  }

  // 5. Top 5 Office Anthems
  const tracksY = 512;
  const tracksH = 446;
  drawTacticalCard(ctx, padX, tracksY, contentW, tracksH, "#d4ff00");
  ctx.fillStyle = "#d4ff00";
  ctx.font = '800 26px "Chakra Petch", sans-serif';
  ctx.fillText("TOP 5 OFFICE ANTHEMS", padX + 28, tracksY + 46);

  const tracks = poster.topTracks.slice(0, 5);
  if (tracks.length === 0) {
    ctx.fillStyle = "#9ba3b8";
    ctx.font = '600 22px "Outfit", sans-serif';
    ctx.fillText("No tracks spun yet in this period.", padX + 28, tracksY + 110);
  } else {
    tracks.forEach((t, idx) => {
      const rowY = tracksY + 74 + idx * 70;
      ctx.fillStyle = idx === 0 ? "rgba(212, 255, 0, 0.12)" : "#161a25";
      roundRectPath(ctx, padX + 24, rowY, contentW - 48, 58, 10);
      ctx.fill();

      // Rank badge
      ctx.fillStyle = idx === 0 ? "#d4ff00" : idx === 1 ? "#00f0ff" : "#ffb800";
      ctx.font = '800 24px "JetBrains Mono", monospace';
      ctx.fillText(`#${idx + 1}`, padX + 42, rowY + 37);

      // Title + Artist
      ctx.fillStyle = "#f4f6fb";
      ctx.font = '700 22px "Outfit", sans-serif';
      const titleText = truncateText(ctx, `${t.title} — ${t.artist}`, contentW - 260);
      ctx.fillText(titleText, padX + 102, rowY + 37);

      // Play count
      ctx.fillStyle = "#9ba3b8";
      ctx.textAlign = "right";
      ctx.font = '700 20px "JetBrains Mono", monospace';
      ctx.fillText(`${t.playCount}x`, padX + contentW - 42, rowY + 37);
      ctx.textAlign = "left";
    });
  }

  // 6. Crowns Row: DJ of the Period & Arcade Champion
  const crownsY = 990;
  const halfW = (contentW - 24) / 2;
  const crownH = 210;

  // Top DJ
  drawTacticalCard(ctx, padX, crownsY, halfW, crownH, "#ffb800");
  ctx.fillStyle = "#ffb800";
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText("👑 DJ OF THE PERIOD", padX + 26, crownsY + 46);
  ctx.fillStyle = "#f4f6fb";
  ctx.font = '800 38px "Chakra Petch", sans-serif';
  ctx.fillText(
    truncateText(ctx, poster.topDjName || "Open Throne", halfW - 52),
    padX + 26,
    crownsY + 108
  );
  const topDjData = wrapped.slides.djSpotlight.topDj;
  ctx.fillStyle = "#9ba3b8";
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText(
    topDjData
      ? `${topDjData.djScore.toLocaleString()} DJ PTS • ${topDjData.tracksPlayed} TRACKS`
      : "Request songs to claim the booth",
    padX + 26,
    crownsY + 158
  );

  // Arcade Champion
  const arcX = padX + halfW + 24;
  drawTacticalCard(ctx, arcX, crownsY, halfW, crownH, "#00f0ff");
  ctx.fillStyle = "#00f0ff";
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText("🏆 ARCADE CHAMPION", arcX + 26, crownsY + 46);
  ctx.fillStyle = "#f4f6fb";
  ctx.font = '800 38px "Chakra Petch", sans-serif';
  ctx.fillText(
    truncateText(ctx, poster.arcadeChampName || "No Matches Yet", halfW - 52),
    arcX + 26,
    crownsY + 108
  );
  const champData = wrapped.slides.arcadeSpotlight.champion;
  ctx.fillStyle = "#9ba3b8";
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText(
    champData
      ? `${champData.trophyPoints} TROPHIES • ${champData.wins} WINS`
      : "Play Trivia, Bomb, or Sprinter!",
    arcX + 26,
    crownsY + 158
  );

  // 7. Footer
  ctx.fillStyle = "#6c748a";
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText("IS THIS OUR JUKEBOX V2 // OFFICE RADIO & ARCADE", padX, 1290);
  ctx.textAlign = "right";
  ctx.fillStyle = "#d4ff00";
  ctx.fillText(new Date().toISOString().slice(0, 10), width - padX, 1290);
  ctx.textAlign = "left";

  // Trigger download
  const dataUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  const safeSlug = wrapped.timeframe.replace(/[^a-z0-9_-]/gi, "-");
  link.download = `isthisourjukebox-wrapped-${safeSlug}.png`;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
