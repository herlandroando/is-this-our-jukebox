<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  ArcadeGameType,
  ArcadeHallEntry,
  ArcadeRecentMatch,
  StatsTimeframe,
} from "../../shared/types.ts";
import { getArcadeLeaderboard } from "../../shared/api.ts";
import { SHOW_OSU_MODE } from "../../shared/config.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  timeframe: StatsTimeframe;
  initialRankings: ArcadeHallEntry[];
  initialRecentMatches: ArcadeRecentMatch[];
  currentClientId?: string;
}>();

type GameFilter = "all" | ArcadeGameType;
const selectedGame = ref<GameFilter>("all");
const isLoading = ref(false);
const rankings = ref<ArcadeHallEntry[]>(props.initialRankings);
const recentMatches = ref<ArcadeRecentMatch[]>(props.initialRecentMatches);

const GAME_PILLS = computed<Array<{ id: GameFilter; label: string; emoji: string }>>(() => {
  const base: Array<{ id: GameFilter; label: string; emoji: string }> = [
    { id: "all", label: "ALL GAMES", emoji: "🕹️" },
    { id: "trivia", label: "SONG GUESS", emoji: "🎵" },
    { id: "lyricbomb", label: "LYRIC BOMB", emoji: "💣" },
    { id: "beatsprinter", label: "BEAT SPRINTER", emoji: "🏎️" },
  ];
  if (SHOW_OSU_MODE) {
    base.push({ id: "rhythm", label: "RHYTHM 4K", emoji: "🎹" });
  }
  return base;
});

const GAME_LABELS: Record<ArcadeGameType, { name: string; color: string; emoji: string }> = {
  trivia: { name: "Song Guess", color: "text-[#d4ff00] border-[#d4ff00]/45", emoji: "🎵" },
  lyricbomb: { name: "Lyric Bomb", color: "text-[#ff3366] border-[#ff3366]/45", emoji: "💣" },
  beatsprinter: { name: "Beat Sprinter", color: "text-[#00f0ff] border-[#00f0ff]/45", emoji: "🏎️" },
  rhythm: { name: "Rhythm 4K", color: "text-[#ffb800] border-[#ffb800]/45", emoji: "🎹" },
};

async function loadGameFilter() {
  if (selectedGame.value === "all") {
    rankings.value = props.initialRankings;
    recentMatches.value = props.initialRecentMatches;
    return;
  }
  isLoading.value = true;
  try {
    const res = await getArcadeLeaderboard({
      timeframe: props.timeframe,
      game: selectedGame.value,
      limit: 25,
      includeRhythm: SHOW_OSU_MODE,
    });
    rankings.value = res.rankings;
    recentMatches.value = res.recentMatches;
  } catch (err) {
    console.warn("[arcade-hall] failed to load game filter:", err);
  } finally {
    isLoading.value = false;
  }
}

watch(
  () => [props.initialRankings, props.initialRecentMatches, props.timeframe],
  () => {
    if (selectedGame.value === "all") {
      rankings.value = props.initialRankings;
      recentMatches.value = props.initialRecentMatches;
    } else {
      void loadGameFilter();
    }
  }
);

watch(selectedGame, () => {
  void loadGameFilter();
});

const podium = computed(() => rankings.value.slice(0, 3));

function displayPoints(entry: ArcadeHallEntry): number {
  if (selectedGame.value === "all") return entry.trophyPoints;
  if (selectedGame.value === "rhythm") return entry.bestScore;
  return entry.gameBreakdown[selectedGame.value]?.trophyPoints ?? entry.trophyPoints;
}

function displayWins(entry: ArcadeHallEntry): number {
  if (selectedGame.value === "all") return entry.wins;
  return entry.gameBreakdown[selectedGame.value]?.wins ?? 0;
}

function displayMatches(entry: ArcadeHallEntry): number {
  if (selectedGame.value === "all") return entry.matchesPlayed;
  return entry.gameBreakdown[selectedGame.value]?.matches ?? 0;
}

function formatRelativeTime(ts: number): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Trophy Scoring Rule & Game Filter Pills -->
    <div class="flex flex-col gap-2.5">
      <div class="px-3.5 py-2 rounded-xl bg-[#161a25] border border-white/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <span class="text-[#9ba3b8]">
          <strong class="text-white">TROPHY POINTS:</strong>
          1st = <span class="text-[#ffb800] font-bold">+3</span> •
          2nd = <span class="text-[#00f0ff] font-bold">+2</span> •
          3rd = <span class="text-[#d4ff00] font-bold">+1</span>
        </span>
        <span class="text-[#6c748a]">2+ player matches earn trophies • Solo tracks personal bests</span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="pill in GAME_PILLS"
          :key="pill.id"
          type="button"
          class="px-3 py-1.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-all"
          :class="
            selectedGame === pill.id
              ? 'bg-[#00f0ff] text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
              : 'bg-[#11141d] text-[#9ba3b8] border-white/15 hover:text-white hover:border-white/40'
          "
          @click="selectedGame = pill.id"
        >
          {{ pill.emoji }} {{ pill.label }}
        </button>
      </div>
    </div>

    <div v-if="isLoading" class="p-8 text-center text-xs font-mono text-[#00f0ff]">
      Loading Arcade standings...
    </div>

    <div
      v-else-if="rankings.length === 0"
      class="p-8 rounded-xl bg-[#11141d] border border-white/15 text-center text-sm text-[#9ba3b8]"
    >
      No completed matches recorded in this timeframe yet. Launch Song Guess, Lyric Bomb, or Beat Sprinter from the Arcade Hub!
    </div>

    <template v-else>
      <!-- Podium -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div
          v-for="player in podium"
          :key="player.clientId"
          class="p-3.5 rounded-xl bg-[#161a25] border-2 shadow-[3px_3px_0px_#000] flex flex-col gap-1.5"
          :class="[
            player.rank === 1
              ? 'border-[#ffb800]'
              : player.rank === 2
              ? 'border-[#00f0ff]'
              : 'border-[#d4ff00]/65',
            player.clientId === currentClientId ? 'ring-2 ring-white/60' : '',
          ]"
        >
          <div class="flex items-center justify-between">
            <span
              class="px-2 py-0.5 rounded font-mono font-black text-xs"
              :class="
                player.rank === 1
                  ? 'bg-[#ffb800] text-[#090b10]'
                  : player.rank === 2
                  ? 'bg-[#00f0ff] text-[#090b10]'
                  : 'bg-[#d4ff00] text-[#090b10]'
              "
            >
              #{{ player.rank }}
            </span>
            <span class="font-mono font-bold text-sm text-white tabular-nums">
              <template v-if="selectedGame === 'rhythm'">
                {{ displayPoints(player).toLocaleString() }} PTS
              </template>
              <template v-else>
                {{ displayPoints(player) }} TROPHIES
              </template>
            </span>
          </div>
          <p class="text-base font-display font-bold text-white truncate mt-1">
            {{ player.nickname }}
            <span v-if="player.clientId === currentClientId" class="text-[10px] font-mono text-[#00f0ff]">
              (YOU)
            </span>
          </p>
          <p class="text-[11px] font-mono text-[#9ba3b8] tabular-nums">
            {{ displayWins(player) }} wins • {{ displayMatches(player) }} matches • Best {{ player.bestScore.toLocaleString() }}
          </p>
        </div>
      </div>

      <!-- Full Standings Table -->
      <div class="rounded-xl bg-[#11141d] border border-white/15 overflow-hidden">
        <div
          v-for="player in rankings"
          :key="player.clientId"
          class="px-3.5 py-2.5 border-b border-white/10 last:border-b-0 flex flex-wrap items-center justify-between gap-2"
          :class="player.clientId === currentClientId ? 'bg-[#00f0ff]/10' : ''"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-7 text-center font-mono font-bold text-xs text-[#9ba3b8] tabular-nums shrink-0">
              #{{ player.rank }}
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="text-sm font-bold text-white truncate">{{ player.nickname }}</span>
                <span
                  v-if="player.clientId === currentClientId"
                  class="px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] font-mono font-bold text-[9px] uppercase"
                >
                  YOU
                </span>
              </div>
              <div v-if="selectedGame === 'all'" class="flex flex-wrap gap-1.5 mt-0.5 text-[10px] font-mono text-[#6c748a] tabular-nums">
                <span v-if="player.gameBreakdown.trivia.matches > 0">
                  🎵 {{ player.gameBreakdown.trivia.wins }}W/{{ player.gameBreakdown.trivia.matches }}M
                </span>
                <span v-if="player.gameBreakdown.lyricbomb.matches > 0">
                  💣 {{ player.gameBreakdown.lyricbomb.wins }}W/{{ player.gameBreakdown.lyricbomb.matches }}M
                </span>
                <span v-if="player.gameBreakdown.beatsprinter.matches > 0">
                  🏎️ {{ player.gameBreakdown.beatsprinter.wins }}W/{{ player.gameBreakdown.beatsprinter.matches }}M
                </span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            <span class="text-[#9ba3b8]">{{ displayWins(player) }}W / {{ displayMatches(player) }}M</span>
            <span class="hidden sm:inline text-[#6c748a]">Best {{ player.bestScore.toLocaleString() }}</span>
            <span class="px-2 py-0.5 rounded bg-[#161a25] border border-[#ffb800]/45 text-[#ffb800] font-bold">
              <template v-if="selectedGame === 'rhythm'">
                {{ displayPoints(player).toLocaleString() }}
              </template>
              <template v-else>
                🏆 {{ displayPoints(player) }}
              </template>
            </span>
          </div>
        </div>
      </div>

      <!-- Recent Matches Feed -->
      <div v-if="recentMatches.length > 0" class="flex flex-col gap-2">
        <h3 class="font-display text-xs font-bold uppercase tracking-wider text-[#9ba3b8] flex items-center gap-1.5">
          <UiIcon name="gamepad" :size="14" class="text-[#00f0ff]" />
          <span>RECENT MATCHES</span>
        </h3>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div
            v-for="m in recentMatches.slice(0, 6)"
            :key="m.matchId"
            class="p-3 rounded-xl bg-[#11141d] border border-white/12 flex flex-col gap-1.5"
          >
            <div class="flex items-center justify-between gap-2">
              <span
                class="px-2 py-0.5 rounded border bg-[#161a25] text-[10px] font-mono font-bold uppercase"
                :class="GAME_LABELS[m.gameType].color"
              >
                {{ GAME_LABELS[m.gameType].emoji }} {{ GAME_LABELS[m.gameType].name }}
              </span>
              <span class="text-[10px] font-mono text-[#6c748a] tabular-nums">
                {{ m.playerCount }}P • {{ formatRelativeTime(m.playedAt) }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span
                v-for="p in m.podium"
                :key="`${m.matchId}-${p.clientId}`"
                class="px-2 py-0.5 rounded bg-[#161a25] text-[#f4f6fb] font-mono text-[11px] tabular-nums"
              >
                <strong :class="p.rank === 1 ? 'text-[#ffb800]' : 'text-[#9ba3b8]'">#{{ p.rank }}</strong>
                {{ p.nickname }} ({{ p.score.toLocaleString() }})
              </span>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
