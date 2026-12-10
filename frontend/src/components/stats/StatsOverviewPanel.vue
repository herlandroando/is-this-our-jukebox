<script setup lang="ts">
import { computed } from "vue";
import type {
  ChartTrackEntry,
  MemberRole,
  OfficeStatsSummary,
  SearchResult,
  TrackMood,
} from "../../shared/types.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  summary: OfficeStatsSummary;
  nickname?: string;
  myRole?: MemberRole;
}>();

const emit = defineEmits<{
  (e: "navigateTab", tab: "charts" | "djs" | "arcade" | "wrapped"): void;
}>();

const MOOD_META: Record<TrackMood, { label: string; color: string; bg: string; emoji: string }> = {
  hype: { label: "Hype", color: "#d4ff00", bg: "bg-[#d4ff00]", emoji: "⚡" },
  lofi: { label: "Lo-Fi", color: "#00f0ff", bg: "bg-[#00f0ff]", emoji: "☕" },
  romance: { label: "Romance", color: "#ffb800", bg: "bg-[#ffb800]", emoji: "🌸" },
  galau: { label: "Galau", color: "#ff3366", bg: "bg-[#ff3366]", emoji: "🌧️" },
};

const maxHourlyPlays = computed(() => {
  let max = 1;
  for (const h of props.summary.hourlyActivity) {
    if (h.plays > max) max = h.plays;
  }
  return max;
});

const topTrack = computed(() => props.summary.topTracks[0] || null);
const topDj = computed(() => props.summary.djRankings[0] || null);
const topArcade = computed(() => props.summary.arcadeHall[0] || null);

const isListener = computed(() => props.myRole === "listener");

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function formatDurationMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function queueTopTrack(track: ChartTrackEntry) {
  if (isListener.value) {
    jukeboxClient.addToast("Listeners cannot queue songs.", "warning");
    return;
  }
  const sr: SearchResult = {
    id: track.id,
    provider: track.provider,
    permalink: track.permalink,
    title: track.title,
    artist: track.artist,
    thumbnail: track.thumbnail,
    duration: track.duration,
  };
  jukeboxClient.send({
    type: "requestTrack",
    track: sr,
    nickname: props.nickname,
  });
  jukeboxClient.addToast(`Queued "${track.title}"`, "success");
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Personal Rank Strip (when available) -->
    <div
      v-if="
        summary.personalRank &&
        (summary.personalRank.djRank ||
          summary.personalRank.arcadeRank ||
          summary.personalRank.favoriteArtist)
      "
      class="p-3 rounded-xl bg-[#161a25] border border-[#00f0ff]/40 flex flex-wrap items-center justify-between gap-3"
    >
      <div class="flex items-center gap-2">
        <span class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-mono font-bold text-[10px] uppercase tracking-wider">
          YOUR TELEMETRY
        </span>
        <span class="text-xs text-[#f4f6fb] font-medium">
          <template v-if="summary.personalRank.djRank">
            DJ Rank <strong class="text-[#d4ff00] font-mono">#{{ summary.personalRank.djRank }}</strong>
          </template>
          <template v-if="summary.personalRank.djRank && summary.personalRank.arcadeRank"> • </template>
          <template v-if="summary.personalRank.arcadeRank">
            Arcade Rank <strong class="text-[#ffb800] font-mono">#{{ summary.personalRank.arcadeRank }}</strong>
          </template>
          <template v-if="summary.personalRank.favoriteArtist">
            • Top Artist: <strong class="text-white">{{ summary.personalRank.favoriteArtist }}</strong>
          </template>
        </span>
      </div>
      <button
        type="button"
        class="px-2.5 py-1 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-[11px] uppercase tracking-wider cursor-pointer transition-colors"
        @click="emit('navigateTab', 'wrapped')"
      >
        VIEW WRAPPED →
      </button>
    </div>

    <!-- KPI Telemetry Grid -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="p-3.5 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-1">
        <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#9ba3b8]">TRACKS SPUN</span>
        <span class="text-2xl sm:text-3xl font-display font-bold text-[#d4ff00] tabular-nums">
          {{ summary.totals.plays.toLocaleString() }}
        </span>
        <span class="text-[11px] font-mono text-[#6c748a] tabular-nums">
          {{ summary.totals.uniqueTracks }} unique • {{ summary.totals.uniqueArtists }} artists
        </span>
      </div>

      <div class="p-3.5 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-1">
        <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#9ba3b8]">ON-AIR TIME</span>
        <span class="text-2xl sm:text-3xl font-display font-bold text-[#00f0ff] tabular-nums">
          {{ formatDurationMinutes(summary.totals.totalMinutes) }}
        </span>
        <span class="text-[11px] font-mono text-[#6c748a] tabular-nums">
          {{ summary.totals.totalUpvotes }} upvotes • {{ summary.totals.totalReactions }} reactions
        </span>
      </div>

      <div class="p-3.5 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-1">
        <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#9ba3b8]">ACTIVE OFFICE DJS</span>
        <span class="text-2xl sm:text-3xl font-display font-bold text-[#ffb800] tabular-nums">
          {{ summary.totals.activeDjs }}
        </span>
        <span class="text-[11px] font-mono text-[#6c748a] tabular-nums">
          {{ summary.totals.vibeSkips }} vibe-check skips
        </span>
      </div>

      <div class="p-3.5 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-1">
        <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#9ba3b8]">ARCADE MATCHES</span>
        <span class="text-2xl sm:text-3xl font-display font-bold text-[#f4f6fb] tabular-nums">
          {{ summary.totals.arcadeMatches }}
        </span>
        <span class="text-[11px] font-mono text-[#6c748a] tabular-nums">
          {{ summary.arcadeHall.length }} ranked players
        </span>
      </div>
    </div>

    <!-- Spotlight Trio -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
      <!-- #1 Office Anthem -->
      <div class="p-3.5 rounded-xl bg-[#161a25] border-2 border-[#d4ff00]/60 shadow-[3px_3px_0px_#000] flex flex-col justify-between gap-2.5">
        <div class="flex items-center justify-between">
          <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#d4ff00]">
            🔥 #1 ANTHEM
          </span>
          <button
            type="button"
            class="text-[10px] font-mono font-bold uppercase text-[#9ba3b8] hover:text-white cursor-pointer"
            @click="emit('navigateTab', 'charts')"
          >
            FULL CHART →
          </button>
        </div>

        <div v-if="topTrack" class="flex items-center gap-2.5 min-w-0">
          <img
            v-if="topTrack.thumbnail"
            :src="topTrack.thumbnail"
            :alt="topTrack.title"
            class="w-12 h-12 rounded-lg object-cover border border-white/20 shrink-0"
          />
          <div
            v-else
            class="w-12 h-12 rounded-lg bg-[#090b10] border border-white/20 flex items-center justify-center shrink-0"
          >
            <UiIcon name="music" :size="18" class="text-[#d4ff00]" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold text-white truncate">{{ topTrack.title }}</p>
            <p class="text-xs text-[#9ba3b8] truncate">{{ topTrack.artist }}</p>
            <p class="text-[10px] font-mono text-[#d4ff00] mt-0.5 tabular-nums">
              {{ topTrack.playCount }} plays • {{ topTrack.totalVotes }} votes
            </p>
          </div>
        </div>
        <p v-else class="text-xs text-[#6c748a] py-2">No tracks spun in this window yet.</p>

        <button
          v-if="topTrack && !isListener"
          type="button"
          class="w-full py-1.5 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          @click="queueTopTrack(topTrack)"
        >
          <UiIcon name="play" :size="12" />
          <span>QUEUE #1 ANTHEM</span>
        </button>
      </div>

      <!-- #1 Office DJ -->
      <div class="p-3.5 rounded-xl bg-[#161a25] border-2 border-[#ffb800]/60 shadow-[3px_3px_0px_#000] flex flex-col justify-between gap-2.5">
        <div class="flex items-center justify-between">
          <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#ffb800]">
            👑 TOP OFFICE DJ
          </span>
          <button
            type="button"
            class="text-[10px] font-mono font-bold uppercase text-[#9ba3b8] hover:text-white cursor-pointer"
            @click="emit('navigateTab', 'djs')"
          >
            RANKINGS →
          </button>
        </div>

        <div v-if="topDj" class="flex flex-col gap-1">
          <p class="text-lg font-display font-bold text-white truncate">{{ topDj.nickname }}</p>
          <p class="text-xs font-mono text-[#ffb800] font-bold tabular-nums">
            {{ topDj.djScore.toLocaleString() }} DJ PTS
          </p>
          <p class="text-[11px] text-[#9ba3b8] tabular-nums">
            {{ topDj.tracksPlayed }} tracks • {{ Math.max(0, topDj.totalUpvotes - topDj.tracksPlayed) }} extra upvotes • {{ topDj.totalReactions }} reactions
          </p>
        </div>
        <p v-else class="text-xs text-[#6c748a] py-2">No human DJ requests recorded yet.</p>

        <div v-if="topDj && topDj.badges.length > 0" class="flex flex-wrap gap-1">
          <span
            v-for="b in topDj.badges.slice(0, 2)"
            :key="b"
            class="px-2 py-0.5 rounded bg-[#ffb800]/15 border border-[#ffb800]/40 text-[#ffb800] text-[10px] font-mono font-bold uppercase"
          >
            {{ b }}
          </span>
        </div>
      </div>

      <!-- Arcade Monarch -->
      <div class="p-3.5 rounded-xl bg-[#161a25] border-2 border-[#00f0ff]/60 shadow-[3px_3px_0px_#000] flex flex-col justify-between gap-2.5">
        <div class="flex items-center justify-between">
          <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#00f0ff]">
            🏆 ARCADE MONARCH
          </span>
          <button
            type="button"
            class="text-[10px] font-mono font-bold uppercase text-[#9ba3b8] hover:text-white cursor-pointer"
            @click="emit('navigateTab', 'arcade')"
          >
            HALL OF FAME →
          </button>
        </div>

        <div v-if="topArcade" class="flex flex-col gap-1">
          <p class="text-lg font-display font-bold text-white truncate">{{ topArcade.nickname }}</p>
          <p class="text-xs font-mono text-[#00f0ff] font-bold tabular-nums">
            {{ topArcade.trophyPoints }} TROPHY PTS • {{ topArcade.wins }} WINS
          </p>
          <p class="text-[11px] text-[#9ba3b8] tabular-nums">
            {{ topArcade.podiums }} podiums across {{ topArcade.matchesPlayed }} matches
          </p>
        </div>
        <p v-else class="text-xs text-[#6c748a] py-2">Finish an Arcade match to crown a champion.</p>

        <button
          type="button"
          class="w-full py-1.5 rounded-lg bg-[#090b10] border border-[#00f0ff]/50 hover:bg-[#00f0ff] text-[#00f0ff] hover:text-[#090b10] font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors"
          @click="emit('navigateTab', 'wrapped')"
        >
          OPEN OFFICE WRAPPED ✨
        </button>
      </div>
    </div>

    <!-- Mood DNA + 24h Activity Heatmap -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <!-- Mood DNA -->
      <div class="p-4 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h3 class="font-display text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
            <UiIcon name="sparkles" :size="14" class="text-[#d4ff00]" />
            <span>OFFICE MOOD DNA</span>
          </h3>
          <span
            v-if="summary.dominantMood"
            class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase text-[#090b10]"
            :style="{ backgroundColor: MOOD_META[summary.dominantMood].color }"
          >
            {{ MOOD_META[summary.dominantMood].emoji }} {{ MOOD_META[summary.dominantMood].label }}
          </span>
        </div>

        <div v-if="summary.moodBreakdown.length > 0" class="flex flex-col gap-2.5">
          <div class="h-4 w-full rounded-md bg-[#090b10] border border-white/15 overflow-hidden flex">
            <div
              v-for="entry in summary.moodBreakdown"
              :key="entry.mood"
              class="h-full transition-all duration-300"
              :style="{
                width: `${Math.max(4, entry.percent)}%`,
                backgroundColor: MOOD_META[entry.mood].color,
              }"
              :title="`${MOOD_META[entry.mood].label}: ${entry.percent}% (${entry.count} plays)`"
            ></div>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div
              v-for="entry in summary.moodBreakdown"
              :key="entry.mood"
              class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#161a25] border border-white/10 text-xs"
            >
              <span class="flex items-center gap-1.5 font-medium text-[#f4f6fb]">
                <span
                  class="w-2.5 h-2.5 rounded-xs shrink-0"
                  :style="{ backgroundColor: MOOD_META[entry.mood].color }"
                ></span>
                <span>{{ MOOD_META[entry.mood].emoji }} {{ MOOD_META[entry.mood].label }}</span>
              </span>
              <span class="font-mono font-bold text-white tabular-nums">{{ entry.percent }}%</span>
            </div>
          </div>
        </div>
        <p v-else class="text-xs text-[#6c748a] py-4 text-center">
          Mood tags appear as tracks are enriched via MusicBrainz & Last.fm.
        </p>
      </div>

      <!-- 24-Hour Listening Activity -->
      <div class="p-4 rounded-xl bg-[#11141d] border-2 border-white/15 shadow-[3px_3px_0px_#000] flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h3 class="font-display text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
            <UiIcon name="clock" :size="14" class="text-[#00f0ff]" />
            <span>24H LISTENING PULSE</span>
          </h3>
          <span v-if="summary.peakHour" class="text-[10px] font-mono font-bold text-[#00f0ff] uppercase tabular-nums">
            PEAK {{ formatHour(summary.peakHour.hour) }} ({{ summary.peakHour.plays }})
          </span>
        </div>

        <div class="h-28 flex items-end gap-1 pt-2 px-1 bg-[#090b10] rounded-lg border border-white/10">
          <div
            v-for="pt in summary.hourlyActivity"
            :key="pt.hour"
            class="flex-1 flex flex-col items-center justify-end h-full group relative"
            :title="`${formatHour(pt.hour)} — ${pt.plays} plays (${pt.minutes}m)`"
          >
            <div
              class="w-full rounded-t-xs transition-all duration-200"
              :class="[
                summary.peakHour && summary.peakHour.hour === pt.hour
                  ? 'bg-[#d4ff00]'
                  : pt.plays > 0
                  ? 'bg-[#00f0ff]/75 group-hover:bg-[#00f0ff]'
                  : 'bg-white/10',
              ]"
              :style="{
                height: pt.plays > 0 ? `${Math.max(10, Math.round((pt.plays / maxHourlyPlays) * 92))}%` : '4%',
              }"
            ></div>
          </div>
        </div>
        <div class="flex items-center justify-between text-[10px] font-mono text-[#6c748a] tabular-nums px-0.5">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>23:00</span>
        </div>
      </div>
    </div>
  </div>
</template>
