<script setup lang="ts">
import { ref, watch } from "vue";
import type {
  MemberRole,
  OfficeStatsSummary,
  StatsScope,
  StatsTimeframe,
  WrappedStoryPayload,
} from "../../shared/types.ts";
import { getOfficeStats, getOfficeWrapped } from "../../shared/api.ts";
import { SHOW_OSU_MODE } from "../../shared/config.ts";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";
import UiIcon from "../UiIcon.vue";
import StatsOverviewPanel from "./StatsOverviewPanel.vue";
import TopChartsPanel from "./TopChartsPanel.vue";
import DjRankingsPanel from "./DjRankingsPanel.vue";
import ArcadeHallPanel from "./ArcadeHallPanel.vue";
import OfficeWrappedDeck from "./OfficeWrappedDeck.vue";

export type StatsModalTab = "overview" | "charts" | "djs" | "arcade" | "wrapped";

const props = withDefaults(
  defineProps<{
    isOpen: boolean;
    initialTab?: StatsModalTab;
    initialTimeframe?: StatsTimeframe;
    currentClientId?: string;
    nickname?: string;
    isHostOrDj?: boolean;
    myRole?: MemberRole;
    onClose: () => void;
  }>(),
  {
    initialTab: "overview",
    initialTimeframe: "week",
    currentClientId: "",
    nickname: "Anonymous",
    isHostOrDj: false,
    myRole: "member",
  }
);

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

const activeTab = ref<StatsModalTab>(props.initialTab);
const timeframe = ref<StatsTimeframe>(props.initialTimeframe);
const scope = ref<StatsScope>("room");

const isLoading = ref(false);
const errorMsg = ref("");
const summary = ref<OfficeStatsSummary | null>(null);
const wrapped = ref<WrappedStoryPayload | null>(null);

const TABS: Array<{ id: StatsModalTab; label: string }> = [
  { id: "overview", label: "OVERVIEW" },
  { id: "charts", label: "TOP CHARTS" },
  { id: "djs", label: "DJ RANKINGS" },
  { id: "arcade", label: "ARCADE HALL" },
  { id: "wrapped", label: "WRAPPED ✨" },
];

const TIMEFRAMES: Array<{ id: StatsTimeframe; label: string }> = [
  { id: "today", label: "TODAY" },
  { id: "week", label: "7D" },
  { id: "month", label: "30D" },
  { id: "all", label: "ALL" },
];

async function loadData(fetchWrappedAlso = false) {
  isLoading.value = true;
  errorMsg.value = "";
  try {
    const params = {
      timeframe: timeframe.value,
      scope: scope.value,
      clientId: props.currentClientId || undefined,
      includeRhythm: SHOW_OSU_MODE,
    };
    if (fetchWrappedAlso || activeTab.value === "wrapped") {
      const [s, w] = await Promise.all([
        getOfficeStats(params),
        getOfficeWrapped(params),
      ]);
      summary.value = s;
      wrapped.value = w;
    } else {
      summary.value = await getOfficeStats(params);
    }
  } catch (err: any) {
    errorMsg.value = err?.message || "Failed to load Office Charts.";
  } finally {
    isLoading.value = false;
  }
}

async function ensureWrappedLoaded() {
  if (wrapped.value && wrapped.value.timeframe === timeframe.value && wrapped.value.scope === scope.value) {
    return;
  }
  isLoading.value = true;
  try {
    wrapped.value = await getOfficeWrapped({
      timeframe: timeframe.value,
      scope: scope.value,
      clientId: props.currentClientId || undefined,
      includeRhythm: SHOW_OSU_MODE,
    });
  } catch (err: any) {
    errorMsg.value = err?.message || "Failed to load Office Wrapped.";
  } finally {
    isLoading.value = false;
  }
}

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      activeTab.value = props.initialTab || "overview";
      timeframe.value = props.initialTimeframe || "week";
      void loadData(activeTab.value === "wrapped");
    }
  }
);

watch(
  () => [props.initialTab, props.initialTimeframe],
  ([tab, tf]) => {
    if (props.isOpen) {
      if (tab) activeTab.value = tab as StatsModalTab;
      if (tf) timeframe.value = tf as StatsTimeframe;
      void loadData(activeTab.value === "wrapped");
    }
  }
);

watch([timeframe, scope], () => {
  if (props.isOpen) {
    void loadData(activeTab.value === "wrapped");
  }
});

watch(activeTab, (tab) => {
  if (props.isOpen && tab === "wrapped") {
    void ensureWrappedLoaded();
  }
});
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-[#090b10]/85 backdrop-blur-md animate-in fade-in duration-150"
    @click.self="onClose"
  >
    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Office Charts, Wrapped & Hall of Fame"
      class="bg-[#090b10] border-2 border-[#ffb800]/75 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-[6px_6px_0px_#000] overflow-hidden text-white"
    >
      <!-- Modal Header -->
      <div class="px-4 sm:px-5 py-3.5 border-b border-white/15 bg-[#11141d] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-9 h-9 rounded-xl bg-[#ffb800] text-[#090b10] border border-white flex items-center justify-center shadow-[2px_2px_0px_#000] shrink-0">
            <UiIcon name="trophy" :size="18" />
          </div>
          <div class="min-w-0">
            <h2 class="font-display font-bold text-base sm:text-lg uppercase tracking-wider text-white truncate">
              OFFICE CHARTS & HALL OF FAME
            </h2>
            <p class="text-[10px] font-mono text-[#9ba3b8] uppercase tracking-wider truncate">
              BROADCAST TELEMETRY // DJ RANKINGS // OFFICE WRAPPED
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <!-- Scope Switcher -->
          <div class="inline-flex rounded-lg bg-[#090b10] border border-white/20 p-0.5">
            <button
              type="button"
              class="px-2.5 py-1 rounded-md font-mono font-bold text-[10px] uppercase cursor-pointer transition-colors"
              :class="scope === 'room' ? 'bg-[#00f0ff] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
              @click="scope = 'room'"
            >
              ROOM
            </button>
            <button
              type="button"
              :disabled="!currentClientId"
              class="px-2.5 py-1 rounded-md font-mono font-bold text-[10px] uppercase cursor-pointer transition-colors disabled:opacity-40"
              :class="scope === 'mine' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
              @click="scope = 'mine'"
            >
              MY STATS
            </button>
          </div>

          <!-- Timeframe Switcher -->
          <div class="inline-flex rounded-lg bg-[#090b10] border border-white/20 p-0.5">
            <button
              v-for="tf in TIMEFRAMES"
              :key="tf.id"
              type="button"
              class="px-2.5 py-1 rounded-md font-mono font-bold text-[10px] uppercase cursor-pointer transition-colors"
              :class="
                timeframe === tf.id
                  ? 'bg-[#ffb800] text-[#090b10]'
                  : 'text-[#9ba3b8] hover:text-white'
              "
              @click="timeframe = tf.id"
            >
              {{ tf.label }}
            </button>
          </div>

          <!-- Refresh -->
          <button
            type="button"
            class="h-8 w-8 rounded-lg bg-[#161a25] border border-white/20 hover:border-[#00f0ff] text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center cursor-pointer transition-colors"
            title="Refresh Charts"
            aria-label="Refresh Charts"
            @click="loadData(activeTab === 'wrapped')"
          >
            <UiIcon name="refresh-cw" :size="13" :class="isLoading ? 'animate-spin' : ''" />
          </button>

          <!-- Close -->
          <button
            type="button"
            class="h-8 px-2.5 rounded-lg bg-[#161a25] border border-white/20 hover:border-white text-[#9ba3b8] hover:text-white font-mono font-bold text-xs flex items-center gap-1 cursor-pointer transition-colors"
            aria-label="Close Charts & Hall of Fame"
            @click="onClose"
          >
            <span class="hidden sm:inline text-[10px]">ESC</span>
            <UiIcon name="x" :size="14" />
          </button>
        </div>
      </div>

      <!-- Sub-Navigation Tabs -->
      <div class="px-4 sm:px-5 py-2 border-b border-white/12 bg-[#11141d]/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        <button
          v-for="tab in TABS"
          :key="tab.id"
          type="button"
          class="px-3.5 py-1.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider shrink-0 cursor-pointer transition-all"
          :class="
            activeTab === tab.id
              ? tab.id === 'wrapped'
                ? 'bg-[#d4ff00] text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
                : 'bg-[#ffb800] text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white hover:border-white/40'
          "
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- Scrollable Body -->
      <div class="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
        <div
          v-if="errorMsg"
          class="p-4 rounded-xl bg-[#ff3366]/15 border border-[#ff3366] text-xs font-mono text-white mb-3"
        >
          {{ errorMsg }}
        </div>

        <div
          v-if="isLoading && !summary"
          class="py-16 flex flex-col items-center justify-center gap-2 text-[#00f0ff] font-mono text-xs"
        >
          <UiIcon name="refresh-cw" :size="24" class="animate-spin" />
          <span>CRUNCHING OFFICE TELEMETRY...</span>
        </div>

        <template v-else-if="summary">
          <StatsOverviewPanel
            v-if="activeTab === 'overview'"
            :summary="summary"
            :nickname="nickname"
            :myRole="myRole"
            @navigateTab="(t) => (activeTab = t)"
          />

          <TopChartsPanel
            v-else-if="activeTab === 'charts'"
            :summary="summary"
            :nickname="nickname"
            :isHostOrDj="isHostOrDj"
            :myRole="myRole"
          />

          <DjRankingsPanel
            v-else-if="activeTab === 'djs'"
            :summary="summary"
            :currentClientId="currentClientId"
          />

          <ArcadeHallPanel
            v-else-if="activeTab === 'arcade'"
            :timeframe="timeframe"
            :initialRankings="summary.arcadeHall"
            :initialRecentMatches="summary.recentArcadeMatches"
            :currentClientId="currentClientId"
          />

          <OfficeWrappedDeck
            v-else-if="activeTab === 'wrapped' && wrapped"
            :wrapped="wrapped"
            :isActive="isOpen && activeTab === 'wrapped'"
            :nickname="nickname"
            :isHostOrDj="isHostOrDj"
            :myRole="myRole"
          />
        </template>
      </div>
    </div>
  </div>
</template>
