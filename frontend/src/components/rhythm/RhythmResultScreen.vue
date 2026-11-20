<script setup lang="ts">
import { ref, onMounted } from "vue";
import type { RhythmScoreEntry, RhythmScoreSubmission } from "../../shared/types.ts";
import { fetchTrackLeaderboard, submitRhythmScore } from "../../shared/api.ts";
import { jukeboxClient } from "../../shared/ws.ts";

const props = defineProps<{
  submission: RhythmScoreSubmission;
  onPlayAgain: () => void;
  onClose: () => void;
}>();

const leaderboard = ref<RhythmScoreEntry[]>([]);
const isSubmitting = ref(false);
const hasSubmitted = ref(false);
const submitError = ref("");
const isNewRecord = ref(false);

const gradeColors: Record<string, string> = {
  SS: "from-[#ffb800] via-[#d4ff00] to-[#ffb800] text-[#090b10] shadow-[#ffb800]/40",
  S: "from-[#ffb800] to-amber-500 text-[#090b10] shadow-[#ffb800]/35",
  A: "from-[#d4ff00] to-lime-400 text-[#090b10] shadow-[#d4ff00]/35",
  B: "from-[#00f0ff] to-cyan-400 text-[#090b10] shadow-[#00f0ff]/35",
  C: "from-slate-300 to-slate-400 text-[#090b10] shadow-slate-400/30",
  D: "from-[#ff3366] to-rose-600 text-white shadow-[#ff3366]/35",
};

onMounted(async () => {
  await loadLeaderboard();
  // Auto-submit score on result screen
  await doSubmitScore();
});

async function loadLeaderboard() {
  try {
    leaderboard.value = await fetchTrackLeaderboard(props.submission.trackId, 5);
  } catch (err) {
    console.warn("Failed to load leaderboard:", err);
  }
}

async function doSubmitScore() {
  if (hasSubmitted.value || isSubmitting.value) return;
  isSubmitting.value = true;
  submitError.value = "";

  try {
    const res = await submitRhythmScore(props.submission);
    hasSubmitted.value = true;
    isNewRecord.value = res.isNewRecord;
    await loadLeaderboard();
    if (res.isNewRecord) {
      jukeboxClient.addToast(`👑 NEW RECORD! #1 on ${props.submission.trackTitle}!`, "success");
    } else {
      jukeboxClient.addToast(`Score saved to the Leaderboard!`, "success");
    }
  } catch (err: any) {
    submitError.value = err.message || "Failed to submit score";
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col items-center justify-center p-4 sm:p-6 max-w-xl mx-auto w-full text-white animate-in fade-in zoom-in-95 duration-200">
    <!-- Grade Letter Badge -->
    <div class="relative mb-4 flex items-center justify-center">
      <div
        class="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-gradient-to-br flex items-center justify-center font-black text-5xl sm:text-6xl shadow-2xl transition-transform transform hover:scale-105 font-display"
        :class="gradeColors[submission.grade] || gradeColors.D"
      >
        {{ submission.grade }}
      </div>
      <div
        v-if="isNewRecord"
        class="absolute -top-3 -right-3 bg-[#ffb800] text-[#090b10] text-xs font-black px-2.5 py-1 rounded-full shadow-lg animate-bounce"
      >
        👑 NEW #1 RECORD
      </div>
    </div>

    <!-- Track Title & Player -->
    <h2 class="text-xl sm:text-2xl font-black text-center truncate max-w-md font-display uppercase">
      {{ submission.trackTitle }}
    </h2>
    <p class="text-xs sm:text-sm text-slate-400 font-medium mb-3">
      {{ submission.trackArtist }} • <span class="text-[#00f0ff] font-mono font-bold uppercase">{{ submission.difficulty }}</span>
    </p>

    <!-- Score & Main Stats -->
    <div class="text-3xl sm:text-4xl font-mono font-black text-[#d4ff00] tracking-wider mb-4">
      {{ submission.score.toLocaleString() }}
    </div>

    <div class="grid grid-cols-2 gap-3 w-full max-w-sm mb-5">
      <div class="bg-[#161a25] border border-white/10 rounded-xl p-3 text-center">
        <div class="text-xs text-slate-400 font-semibold uppercase font-mono">Accuracy</div>
        <div class="text-xl font-bold font-mono text-[#d4ff00]">
          {{ submission.accuracy }}%
        </div>
      </div>
      <div class="bg-[#161a25] border border-white/10 rounded-xl p-3 text-center">
        <div class="text-xs text-slate-400 font-semibold uppercase font-mono">Max Combo</div>
        <div class="text-xl font-bold font-mono text-[#00f0ff]">
          {{ submission.maxCombo }}x
        </div>
      </div>
    </div>

    <!-- Judgement Breakdown Table -->
    <div class="grid grid-cols-3 sm:grid-cols-5 gap-2 w-full max-w-md bg-[#11141d] border border-white/15 rounded-xl p-3 text-xs mb-5">
      <div class="text-center p-1.5 rounded-lg bg-[#090b10]">
        <div class="text-[#00f0ff] font-bold font-mono">300 MAX</div>
        <div class="font-mono font-black text-sm">{{ submission.hits300 }}</div>
      </div>
      <div class="text-center p-1.5 rounded-lg bg-[#090b10]">
        <div class="text-[#d4ff00] font-bold font-mono">200</div>
        <div class="font-mono font-black text-sm">{{ submission.hits200 }}</div>
      </div>
      <div class="text-center p-1.5 rounded-lg bg-[#090b10]">
        <div class="text-slate-200 font-bold font-mono">100</div>
        <div class="font-mono font-black text-sm">{{ submission.hits100 }}</div>
      </div>
      <div class="text-center p-1.5 rounded-lg bg-[#090b10]">
        <div class="text-[#ffb800] font-bold font-mono">50</div>
        <div class="font-mono font-black text-sm">{{ submission.hits50 }}</div>
      </div>
      <div class="text-center p-1.5 rounded-lg bg-[#090b10] col-span-2 sm:col-span-1">
        <div class="text-[#ff3366] font-bold font-mono">MISS</div>
        <div class="font-mono font-black text-sm">{{ submission.misses }}</div>
      </div>
    </div>

    <!-- Song Leaderboard Mini-Preview -->
    <div v-if="leaderboard.length > 0" class="w-full max-w-md mb-6">
      <div class="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider mb-2 font-mono">
        <span>🏆 Track Top Leaderboard</span>
        <span>Score</span>
      </div>
      <div class="space-y-1.5">
        <div
          v-for="(entry, idx) in leaderboard"
          :key="entry.id"
          class="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium border"
          :class="
            entry.nickname === submission.nickname && Math.abs(entry.score - submission.score) < 5
              ? 'bg-[#00f0ff]/12 border-[#00f0ff]/60 text-white'
              : 'bg-[#161a25] border-white/10 text-slate-300'
          "
        >
          <div class="flex items-center gap-2 truncate">
            <span class="font-bold text-slate-500 w-4 font-mono">{{ idx + 1 }}.</span>
            <span
              class="px-1.5 py-0.5 rounded text-[10px] font-black font-mono"
              :class="
                entry.grade === 'SS' || entry.grade === 'S'
                  ? 'bg-[#ffb800]/20 text-[#ffb800]'
                  : 'bg-[#090b10] text-slate-300'
              "
            >
              {{ entry.grade }}
            </span>
            <span class="truncate font-semibold">{{ entry.nickname }}</span>
          </div>
          <div class="font-mono font-bold text-white">
            {{ entry.score.toLocaleString() }}
          </div>
        </div>
      </div>
    </div>

    <!-- Action Buttons -->
    <div class="flex items-center gap-3 w-full max-w-md">
      <button
        @click="onPlayAgain"
        class="flex-1 py-3 px-4 rounded-xl bg-[#d4ff00] hover:bg-white active:scale-95 transition-all text-[#090b10] font-black text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
      >
        <span>🔄 Play Again</span>
      </button>
      <button
        @click="onClose"
        class="py-3 px-5 rounded-xl bg-[#161a25] hover:bg-white/10 active:scale-95 transition-all text-slate-300 hover:text-white font-bold text-sm border border-white/15 cursor-pointer"
      >
        Close
      </button>
    </div>
  </div>
</template>
