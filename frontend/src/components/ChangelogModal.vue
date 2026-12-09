<script setup lang="ts">
import { onBeforeUnmount, watch } from "vue";
import { registerModal } from "../shared/useModalStack.ts";
import { useAppUpdater } from "../shared/useAppUpdater.ts";
import type { ChangelogCategory } from "../shared/types.ts";
import UiIcon from "./UiIcon.vue";

const {
  appVersion,
  clientBuildId,
  isChangelogOpen,
  releases,
  isLoadingChangelog,
  closeChangelog,
  loadChangelog,
} = useAppUpdater();

let unregModal: (() => void) | null = null;

watch(
  () => isChangelogOpen.value,
  (open) => {
    if (unregModal) {
      unregModal();
      unregModal = null;
    }
    if (open) {
      void loadChangelog(true);
      unregModal = registerModal("changelog-modal", () => {
        closeChangelog();
      });
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (unregModal) {
    unregModal();
    unregModal = null;
  }
});

function categoryMeta(cat: ChangelogCategory): { label: string; badgeClass: string } {
  switch (cat) {
    case "feature":
      return {
        label: "NEW",
        badgeClass: "bg-[#d4ff00] text-[#090b10] border-white/60",
      };
    case "improvement":
      return {
        label: "IMPROVED",
        badgeClass: "bg-[#00f0ff] text-[#090b10] border-white/60",
      };
    case "fix":
    default:
      return {
        label: "FIX",
        badgeClass: "bg-[#ffb800] text-[#090b10] border-white/60",
      };
  }
}
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="opacity-0 scale-95"
    enter-to-class="opacity-100 scale-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="opacity-0 scale-95"
  >
    <div
      v-if="isChangelogOpen"
      role="dialog"
      aria-modal="true"
      aria-label="Office Jukebox Changelog"
      class="fixed inset-0 z-[96] bg-[#090b10]/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 select-none"
      @click.self="closeChangelog"
    >
      <div class="w-full max-w-2xl max-h-[86dvh] bg-[#11141d] border-2 border-[#d4ff00] rounded-2xl shadow-[8px_8px_0px_#000000] flex flex-col overflow-hidden text-[#f4f6fb]">
        <!-- Header -->
        <div class="px-4 sm:px-6 py-4 bg-[#0d1018] border-b border-white/15 flex items-center justify-between gap-3 shrink-0">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-lg bg-[#d4ff00] text-[#090b10] border border-white flex items-center justify-center shrink-0">
              <UiIcon name="sparkles" :size="18" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="font-display text-base sm:text-lg font-bold uppercase tracking-wide text-white">
                  What's New in Office Jukebox
                </h2>
                <span class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-mono text-[11px] font-extrabold">
                  v{{ appVersion }}
                </span>
              </div>
              <p class="text-[11px] font-mono text-[#9ba3b8] truncate">
                BUILD: {{ clientBuildId }} · PRESS ESC TO CLOSE
              </p>
            </div>
          </div>

          <button
            type="button"
            class="w-9 h-9 rounded-lg bg-[#161a25] hover:bg-[#ff3366] border border-white/20 text-[#9ba3b8] hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            aria-label="Close changelog"
            @click="closeChangelog"
          >
            <UiIcon name="x" :size="16" />
          </button>
        </div>

        <!-- Release List -->
        <div class="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col gap-5">
          <div v-if="isLoadingChangelog && releases.length === 0" class="py-10 text-center font-mono text-xs text-[#00f0ff]">
            LOADING RELEASE NOTES...
          </div>

          <div
            v-else-if="releases.length === 0"
            class="py-8 text-center text-xs text-[#9ba3b8]"
          >
            Running version <strong class="text-white">v{{ appVersion }}</strong>. No release notes found yet.
          </div>

          <article
            v-for="(rel, idx) in releases"
            :key="rel.version"
            class="bg-[#161a25] border rounded-xl p-4 sm:p-5 flex flex-col gap-3 shadow-[3px_3px_0px_#000]"
            :class="idx === 0 ? 'border-[#d4ff00]/60' : 'border-white/15'"
          >
            <div class="flex items-start justify-between gap-3 flex-wrap border-b border-white/10 pb-3">
              <div>
                <div class="flex items-center gap-2 flex-wrap mb-1">
                  <span
                    class="px-2 py-0.5 rounded font-mono text-xs font-extrabold"
                    :class="idx === 0 ? 'bg-[#d4ff00] text-[#090b10]' : 'bg-[#090b10] text-white border border-white/20'"
                  >
                    v{{ rel.version }}
                  </span>
                  <span
                    v-if="idx === 0"
                    class="px-2 py-0.5 rounded bg-[#00f0ff]/15 text-[#00f0ff] border border-[#00f0ff]/40 font-mono text-[10px] font-bold uppercase"
                  >
                    Latest
                  </span>
                  <span class="font-mono text-[11px] text-[#9ba3b8]">{{ rel.date }}</span>
                </div>
                <h3 class="font-display text-sm sm:text-base font-bold text-white">
                  {{ rel.title }}
                </h3>
                <p v-if="rel.summary" class="text-xs text-[#9ba3b8] mt-1 leading-relaxed">
                  {{ rel.summary }}
                </p>
              </div>
            </div>

            <ul class="flex flex-col gap-2">
              <li
                v-for="(item, hIdx) in rel.highlights"
                :key="hIdx"
                class="flex items-start gap-2.5 text-xs sm:text-sm leading-relaxed text-[#f4f6fb]"
              >
                <span
                  class="mt-0.5 px-1.5 py-0.5 rounded border font-mono text-[9px] font-extrabold uppercase shrink-0"
                  :class="categoryMeta(item.category).badgeClass"
                >
                  {{ categoryMeta(item.category).label }}
                </span>
                <span>{{ item.text }}</span>
              </li>
            </ul>
          </article>
        </div>

        <!-- Footer -->
        <div class="px-4 sm:px-6 py-3 bg-[#0d1018] border-t border-white/15 flex items-center justify-between gap-3 shrink-0">
          <span class="text-[11px] font-mono text-[#9ba3b8]">
            Office updates automatically reload idle browsers.
          </span>
          <button
            type="button"
            class="min-h-[36px] px-4 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white font-display text-xs font-bold uppercase tracking-wider cursor-pointer shrink-0 whitespace-nowrap"
            @click="closeChangelog"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
