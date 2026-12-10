<script setup lang="ts">
import UiIcon, { type IconName } from "../UiIcon.vue";

const props = withDefaults(
  defineProps<{
    label: string;
    sublabel?: string;
    icon?: IconName;
    color?: "red" | "cyan" | "yellow" | "lime" | "white";
    active?: boolean;
    badge?: string | number;
    badgeVariant?: "default" | "alert" | "cyan" | "lime";
    liveDot?: boolean;
    shortcut?: string;
    size?: "sm" | "md" | "lg";
    compactTab?: boolean;
  }>(),
  {
    sublabel: "",
    icon: undefined,
    color: "lime",
    active: false,
    badge: undefined,
    badgeVariant: "default",
    liveDot: false,
    shortcut: "",
    size: "md",
    compactTab: false,
  }
);

const emit = defineEmits<{
  (e: "click"): void;
}>();
</script>

<template>
  <button
    type="button"
    class="zz-command-tab group relative text-left select-none transition-all duration-150 cursor-pointer rounded-lg overflow-hidden"
    :aria-label="label"
    :aria-pressed="active"
    :class="[
      compactTab ? 'border' : 'border-2',
      active
        ? color === 'cyan'
          ? 'bg-[#00f0ff] text-[#090b10] border-white shadow-[2px_2px_0px_#000000]'
          : color === 'red'
          ? 'bg-[#ff3366] text-white border-white shadow-[2px_2px_0px_#000000]'
          : 'bg-[#d4ff00] text-[#090b10] border-white shadow-[2px_2px_0px_#000000]'
        : compactTab
        ? 'bg-transparent text-[#cbd5e1] border-transparent hover:bg-white/6 hover:border-white/15 hover:text-white'
        : 'bg-[#11141d] text-[#f4f6fb] border-white/15 hover:border-white/45 hover:bg-[#171b26] shadow-[2px_2px_0px_#000000]',
      compactTab
        ? 'h-8 px-2.5 text-[11px] shrink-0'
        : size === 'sm'
        ? 'h-9 px-3 text-xs'
        : size === 'lg'
        ? 'h-13 px-5 text-base'
        : 'h-11 px-3.5 text-sm',
    ]"
    @click="emit('click')"
  >
    <div class="relative z-10 flex items-center justify-between gap-1.5 sm:gap-2 w-full min-w-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="w-1 h-4 sm:w-1.5 sm:h-5 rounded-xs shrink-0 transition-all"
          :class="[
            active
              ? color === 'red'
                ? 'bg-white'
                : 'bg-[#090b10]'
              : color === 'cyan'
              ? 'bg-[#00f0ff]/80'
              : color === 'red'
              ? 'bg-[#ff3366]/80'
              : 'bg-[#d4ff00]/80',
          ]"
        ></span>

        <UiIcon
          v-if="icon"
          :name="icon"
          :size="compactTab || size === 'sm' ? 13 : 16"
          class="shrink-0"
        />

        <div class="flex flex-col leading-tight min-w-0">
          <span
            class="font-display font-bold uppercase tracking-wider truncate flex items-center gap-1.5"
            :class="compactTab || size === 'sm' ? 'text-[11px]' : 'text-xs sm:text-sm'"
          >
            <span>{{ label }}</span>
            <span
              v-if="liveDot && !active"
              class="w-1.5 h-1.5 rounded-full bg-[#10b981] shadow-[0_0_6px_#10b981] animate-pulse shrink-0"
              title="Live session active"
            ></span>
          </span>
          <span
            v-if="sublabel && !compactTab"
            class="text-[9px] font-mono tracking-wider uppercase truncate"
            :class="
              active
                ? color === 'red'
                  ? 'text-white/85'
                  : 'text-[#090b10]/75'
                : 'text-[#9ba3b8]'
            "
          >
            {{ sublabel }}
          </span>
        </div>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <span
          v-if="badge !== undefined"
          class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums border"
          :class="[
            active
              ? color === 'red'
                ? 'bg-[#090b10] text-white border-white/60'
                : 'bg-[#090b10] text-[#d4ff00] border-[#090b10]'
              : badgeVariant === 'alert'
              ? 'bg-[#ff3366] text-white border-white animate-pulse'
              : badgeVariant === 'cyan'
              ? 'bg-[#00f0ff] text-[#090b10] border-[#00f0ff]'
              : 'bg-[#161a25] text-[#f4f6fb] border-white/20',
          ]"
        >
          {{ badge }}
        </span>

        <span
          v-if="shortcut"
          class="items-center justify-center font-mono font-bold border shrink-0"
          :class="[
            compactTab ? 'hidden xl:inline-flex w-4 h-4 rounded text-[9px]' : 'flex w-5 h-5 rounded text-[10px]',
            active
              ? color === 'red'
                ? 'bg-[#090b10] text-white border-white/50'
                : 'bg-[#090b10] text-white border-[#090b10]'
              : 'bg-[#090b10]/70 text-[#9ba3b8] border-white/15',
          ]"
        >
          {{ shortcut }}
        </span>
      </div>
    </div>
  </button>
</template>
