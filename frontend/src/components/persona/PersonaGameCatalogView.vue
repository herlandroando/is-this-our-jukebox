<script setup lang="ts">
import { computed } from "vue";
import type { TriviaGameState } from "../../shared/types.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import UiIcon from "../UiIcon.vue";

const props = withDefaults(
  defineProps<{
    isDjOrHost?: boolean;
    triviaState?: TriviaGameState | null;
    showOsuMode?: boolean;
  }>(),
  {
    isDjOrHost: false,
    triviaState: null,
    showOsuMode: true,
  }
);

const emit = defineEmits<{
  (e: "openTrivia"): void;
  (e: "openRhythm"): void;
  (e: "openLeaderboard"): void;
  (e: "openLyricBomb"): void;
  (e: "openBeatSprinter"): void;
}>();

const isTriviaActive = computed(() => {
  return props.triviaState && props.triviaState.status !== "idle";
});

const triviaPlayerCount = computed(() => {
  if (!props.triviaState?.players) return 0;
  return Object.keys(props.triviaState.players).length;
});

const lbState = computed(() => jukeboxClient.lyricBombState.value);
const isLyricBombActive = computed(() => {
  return lbState.value && lbState.value.status !== "idle";
});

const lbPlayerCount = computed(() => {
  if (!lbState.value?.players) return 0;
  return Object.keys(lbState.value.players).length;
});

const bsState = computed(() => jukeboxClient.beatSprinterState.value);
const isBeatSprinterActive = computed(() => {
  return bsState.value && bsState.value.status !== "idle";
});

const bsPlayerCount = computed(() => {
  if (!bsState.value?.players) return 0;
  return Object.keys(bsState.value.players).length;
});
</script>

<template>
  <div class="zz-game-catalog flex flex-col gap-4 text-[#f4f6fb] select-none">
    <!-- Arcade Header Banner -->
    <div class="bg-[#161a25] border-2 border-white/18 p-3.5 sm:p-4 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-[4px_4px_0px_#000]">
      <div class="flex items-center gap-2.5">
        <span class="w-2.5 h-2.5 rounded-full bg-[#d4ff00] animate-pulse"></span>
        <div class="flex flex-col">
          <span class="font-display text-xs sm:text-sm font-bold tracking-wide text-white uppercase">
            ROOM ARCADE // MINIGAME CENTER
          </span>
          <span class="text-[11px] font-mono text-[#00f0ff]">Pick a fun music game to play live with everyone in the room!</span>
        </div>
      </div>
      <span class="px-2.5 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-display text-[10px] font-bold uppercase tracking-wider border border-white shrink-0">
        LIVE INTERACTIVE
      </span>
    </div>

    <!-- Games Cartridge Grid -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <!-- 1. TEBAK LAGU (TRIVIA) -->
      <div class="relative bg-[#11141d] border-2 border-white/18 hover:border-[#d4ff00] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all group shadow-[4px_4px_0px_#000]">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-display font-bold text-[10px] uppercase tracking-wider">
            MULTIPLAYER // TRIVIA
          </span>

          <span
            v-if="isTriviaActive"
            class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/50 flex items-center gap-1"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-[#34d399] animate-ping"></span>
            <span>{{ triviaState?.status === 'lobby' ? 'LOBBY OPEN' : 'LIVE' }} ({{ triviaPlayerCount }}P)</span>
          </span>
          <span v-else class="text-[10px] font-mono text-[#6c748a] uppercase tracking-wider">
            READY
          </span>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-lg bg-[#d4ff00] text-[#090b10] flex items-center justify-center font-bold border border-white">
              <UiIcon name="music" :size="18" />
            </div>
            <div>
              <h3 class="font-display text-base font-bold uppercase text-white tracking-wide group-hover:text-[#d4ff00] transition-colors">
                Guess the Song (Trivia)
              </h3>
              <span class="text-[10px] font-mono text-[#00f0ff] tracking-wider">MUSIC TRIVIA SHOWDOWN</span>
            </div>
          </div>

          <p class="text-xs text-[#9ba3b8] leading-relaxed mt-1">
            Put your music knowledge to the test! Hear short clips and guess the song title and artist live with the whole room.
          </p>
        </div>

        <button
          type="button"
          class="w-full h-10 bg-[#d4ff00] hover:bg-white text-[#090b10] border-2 border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          @click="emit('openTrivia')"
        >
          <UiIcon name="play" :size="13" />
          <span>{{ isTriviaActive ? 'JOIN GUESS THE SONG' : isDjOrHost ? 'START GUESS THE SONG' : 'VIEW TRIVIA STATUS' }}</span>
        </button>
      </div>

      <!-- 2. RHYTHM MANIA (osu!mania 4-Key) -->
      <div
        v-if="showOsuMode"
        class="relative bg-[#11141d] border-2 border-white/18 hover:border-[#00f0ff] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all group shadow-[4px_4px_0px_#000]"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-display font-bold text-[10px] uppercase tracking-wider">
            4-KEY RHYTHM
          </span>
          <span class="text-[10px] font-mono text-[#6c748a] uppercase tracking-wider">
            SOLO / HIGHSCORE
          </span>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-lg bg-[#00f0ff] text-[#090b10] flex items-center justify-center font-bold border border-white">
              <UiIcon name="zap" :size="18" />
            </div>
            <div>
              <h3 class="font-display text-base font-bold uppercase text-white tracking-wide group-hover:text-[#00f0ff] transition-colors">
                osu!mania 4K
              </h3>
              <span class="text-[10px] font-mono text-[#00f0ff] tracking-wider">RHYTHM BEAT ENGINE</span>
            </div>
          </div>

          <p class="text-xs text-[#9ba3b8] leading-relaxed mt-1">
            Hit [D][F][J][K] to the beat of whatever is currently spinning in the room and chase the top score.
          </p>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="flex-1 h-10 bg-[#00f0ff] hover:bg-white text-[#090b10] border-2 border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
            @click="emit('openRhythm')"
          >
            <UiIcon name="play" :size="13" />
            <span>PLAY 4K</span>
          </button>

          <button
            type="button"
            class="h-10 px-3 bg-[#ffb800] hover:bg-white text-[#090b10] border-2 border-white rounded-lg font-bold text-xs uppercase flex items-center justify-center transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
            title="Leaderboard"
            @click="emit('openLeaderboard')"
          >
            <UiIcon name="trophy" :size="15" />
          </button>
        </div>
      </div>

      <!-- 3. LYRIC BOMB -->
      <div class="relative bg-[#11141d] border-2 border-white/18 hover:border-[#ff3366] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all group shadow-[4px_4px_0px_#000]">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded bg-[#ff3366] text-white font-display font-bold text-[10px] uppercase tracking-wider">
            MULTIPLAYER // TIME BOMB
          </span>

          <span
            v-if="isLyricBombActive"
            class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/50 flex items-center gap-1"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-[#34d399] animate-ping"></span>
            <span>{{ lbState?.status === 'lobby' ? 'LOBBY OPEN' : 'ACTIVE' }} ({{ lbPlayerCount }}P)</span>
          </span>
          <span v-else class="text-[10px] font-mono text-[#6c748a] uppercase tracking-wider">
            READY
          </span>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-lg bg-[#ff3366] text-white flex items-center justify-center font-bold border border-white">
              <UiIcon name="flame" :size="18" />
            </div>
            <div>
              <h3 class="font-display text-base font-bold uppercase text-white tracking-wide group-hover:text-[#ff3366] transition-colors">
                Lyric Bomb
              </h3>
              <span class="text-[10px] font-mono text-[#00f0ff] tracking-wider">FINISH THE LYRICS BEFORE IT BLOWS</span>
            </div>
          </div>

          <p class="text-xs text-[#9ba3b8] leading-relaxed mt-1">
            The music suddenly cuts out! Piece together the missing lyrics before the bomb goes off in your hands. Clear a full track together for +1 heart!
          </p>
        </div>

        <button
          type="button"
          class="w-full h-10 bg-[#ff3366] hover:bg-[#ff4d7a] text-white border-2 border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          @click="emit('openLyricBomb')"
        >
          <UiIcon name="play" :size="13" />
          <span>{{ isLyricBombActive ? 'JOIN LYRIC BOMB' : (isDjOrHost ? 'OPEN BOMB LOBBY' : 'VIEW ROOM') }}</span>
        </button>
      </div>

      <!-- 4. BEAT SPRINTER -->
      <div
        class="relative bg-[#11141d] border-2 border-white/18 hover:border-[#00f0ff] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all group shadow-[4px_4px_0px_#000]"
        :class="!showOsuMode ? 'md:col-span-2' : ''"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-display font-bold text-[10px] uppercase tracking-wider">
            MULTIPLAYER // 3-LANE RACE
          </span>

          <span
            v-if="isBeatSprinterActive"
            class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/50 flex items-center gap-1"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-[#34d399] animate-ping"></span>
            <span>{{ bsState?.status === 'lobby' ? 'LOBBY OPEN' : 'RACING' }} ({{ bsPlayerCount }}P)</span>
          </span>
          <span v-else class="text-[10px] font-mono text-[#6c748a] uppercase tracking-wider">
            READY
          </span>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-lg bg-[#00f0ff] text-[#090b10] flex items-center justify-center font-bold border border-white">
              <UiIcon name="gamepad" :size="18" />
            </div>
            <div>
              <h3 class="font-display text-base font-bold uppercase text-white tracking-wide group-hover:text-[#00f0ff] transition-colors">
                Beat Sprinter: Word Rush
              </h3>
              <span class="text-[10px] font-mono text-[#00f0ff] tracking-wider">LYRIC RHYTHM GRAND PRIX</span>
            </div>
          </div>

          <p class="text-xs text-[#9ba3b8] leading-relaxed mt-1">
            Race across 3 rhythmic word lanes! Stack Nitro combos, catch the Slipstream draft, and claim the Room Trophy!
          </p>
        </div>

        <button
          type="button"
          class="w-full h-10 bg-[#00f0ff] hover:bg-white text-[#090b10] border-2 border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          @click="emit('openBeatSprinter')"
        >
          <UiIcon name="play" :size="13" />
          <span>{{ isBeatSprinterActive ? 'JOIN RACE' : (isDjOrHost ? 'START GRAND PRIX' : 'VIEW ROOM') }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
