<script setup lang="ts">
import { computed } from "vue";
import type { OfficeStatsSummary, OfficeSuperlative } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  summary: OfficeStatsSummary;
  currentClientId?: string;
}>();

const podium = computed(() => props.summary.djRankings.slice(0, 3));

function accentClasses(accent: OfficeSuperlative["accent"]) {
  switch (accent) {
    case "lime":
      return "border-[#d4ff00]/65 bg-[#d4ff00]/5";
    case "cyan":
      return "border-[#00f0ff]/65 bg-[#00f0ff]/5";
    case "coral":
      return "border-[#ff3366]/65 bg-[#ff3366]/5";
    case "amber":
    default:
      return "border-[#ffb800]/65 bg-[#ffb800]/5";
  }
}

function accentBadgeClasses(accent: OfficeSuperlative["accent"]) {
  switch (accent) {
    case "lime":
      return "bg-[#d4ff00] text-[#090b10]";
    case "cyan":
      return "bg-[#00f0ff] text-[#090b10]";
    case "coral":
      return "bg-[#ff3366] text-white";
    case "amber":
    default:
      return "bg-[#ffb800] text-[#090b10]";
  }
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Formula Banner -->
    <div class="px-3.5 py-2.5 rounded-xl bg-[#161a25] border border-white/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
      <span class="text-[#9ba3b8]">
        <strong class="text-white">DJ SCORE:</strong>
        Tracks ×10 + Extra Upvotes ×5 + Reactions ×1 − Vibe Skips ×15
      </span>
      <span class="text-[#6c748a]">Auto-DJ & Anonymous excluded</span>
    </div>

    <!-- Office Superlatives -->
    <div v-if="summary.superlatives.length > 0" class="flex flex-col gap-2">
      <h3 class="font-display text-xs font-bold uppercase tracking-wider text-[#ffb800] flex items-center gap-1.5">
        <UiIcon name="award" :size="14" />
        <span>OFFICE SUPERLATIVES</span>
      </h3>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        <div
          v-for="sup in summary.superlatives"
          :key="sup.id"
          class="p-3 rounded-xl border-2 shadow-[3px_3px_0px_#000] flex flex-col gap-1.5"
          :class="accentClasses(sup.accent)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-display text-xs font-bold uppercase tracking-wider text-white">
              {{ sup.emoji }} {{ sup.title }}
            </span>
            <span
              class="px-1.5 py-0.5 rounded font-mono font-bold text-[10px] uppercase shrink-0"
              :class="accentBadgeClasses(sup.accent)"
            >
              {{ sup.statLabel }}
            </span>
          </div>
          <p class="text-sm font-bold text-white truncate">{{ sup.recipientName }}</p>
          <p class="text-[11px] text-[#9ba3b8] leading-snug">{{ sup.description }}</p>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="summary.djRankings.length === 0"
      class="p-8 rounded-xl bg-[#11141d] border border-white/15 text-center text-sm text-[#9ba3b8]"
    >
      No human DJ requests recorded in this timeframe yet. Set a nickname and queue a track!
    </div>

    <!-- Top 3 Podium -->
    <div v-else class="flex flex-col gap-3">
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div
          v-for="dj in podium"
          :key="dj.clientKey"
          class="p-3.5 rounded-xl bg-[#161a25] border-2 shadow-[3px_3px_0px_#000] flex flex-col gap-1.5"
          :class="[
            dj.rank === 1
              ? 'border-[#ffb800]'
              : dj.rank === 2
              ? 'border-[#00f0ff]'
              : 'border-[#d4ff00]/65',
            dj.clientId && dj.clientId === currentClientId ? 'ring-2 ring-white/60' : '',
          ]"
        >
          <div class="flex items-center justify-between">
            <span
              class="px-2 py-0.5 rounded font-mono font-black text-xs"
              :class="
                dj.rank === 1
                  ? 'bg-[#ffb800] text-[#090b10]'
                  : dj.rank === 2
                  ? 'bg-[#00f0ff] text-[#090b10]'
                  : 'bg-[#d4ff00] text-[#090b10]'
              "
            >
              #{{ dj.rank }}
            </span>
            <span class="font-mono font-bold text-sm text-white tabular-nums">
              {{ dj.djScore.toLocaleString() }} PTS
            </span>
          </div>
          <p class="text-base font-display font-bold text-white truncate mt-1">
            {{ dj.nickname }}
            <span v-if="dj.clientId && dj.clientId === currentClientId" class="text-[10px] font-mono text-[#00f0ff]">
              (YOU)
            </span>
          </p>
          <p class="text-[11px] font-mono text-[#9ba3b8] tabular-nums">
            {{ dj.tracksPlayed }} plays • +{{ Math.max(0, dj.totalUpvotes - dj.tracksPlayed) }} votes • {{ dj.totalReactions }} react
          </p>
        </div>
      </div>

      <!-- Full DJ Rankings Table -->
      <div class="rounded-xl bg-[#11141d] border border-white/15 overflow-hidden">
        <div
          v-for="dj in summary.djRankings"
          :key="dj.clientKey"
          class="px-3.5 py-2.5 border-b border-white/10 last:border-b-0 flex flex-wrap items-center justify-between gap-2"
          :class="dj.clientId && dj.clientId === currentClientId ? 'bg-[#00f0ff]/10' : ''"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-7 text-center font-mono font-bold text-xs text-[#9ba3b8] tabular-nums shrink-0">
              #{{ dj.rank }}
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-sm font-bold text-white truncate">{{ dj.nickname }}</span>
                <span
                  v-if="dj.clientId && dj.clientId === currentClientId"
                  class="px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] font-mono font-bold text-[9px] uppercase"
                >
                  YOU
                </span>
                <span
                  v-for="b in dj.badges"
                  :key="b"
                  class="px-1.5 py-0.2 rounded bg-[#ffb800]/15 border border-[#ffb800]/35 text-[#ffb800] font-mono text-[9px] uppercase"
                >
                  {{ b }}
                </span>
              </div>
              <p v-if="dj.topTrackTitle" class="text-[11px] text-[#6c748a] truncate max-w-[260px] sm:max-w-md">
                Signature pick: {{ dj.topTrackTitle }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            <span class="text-[#9ba3b8]">{{ dj.tracksPlayed }} tracks</span>
            <span class="hidden sm:inline text-[#00f0ff]">+{{ Math.max(0, dj.totalUpvotes - dj.tracksPlayed) }} votes</span>
            <span class="hidden sm:inline text-[#ffb800]">{{ dj.totalReactions }} react</span>
            <span v-if="dj.vibeSkips > 0" class="text-[#ff3366]">-{{ dj.vibeSkips }} skip</span>
            <span class="px-2 py-0.5 rounded bg-[#161a25] border border-[#d4ff00]/45 text-[#d4ff00] font-bold">
              {{ dj.djScore.toLocaleString() }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
