<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { stageVoice } from "../../shared/useStageVoice.ts";
import type { MemberRole } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  myRole: MemberRole;
  currentClientId: string;
}>();

const isExpanded = ref(false);

const voiceStage = computed(() => jukeboxClient.voiceStage.value);
const speakers = computed(() => voiceStage.value.speakers);
const listeners = computed(() => voiceStage.value.listeners || []);
const isHostOrDj = computed(() => props.myRole === "host" || props.myRole === "dj" || jukeboxClient.isAdmin.value);
const shouldShowExpanded = computed(() => isExpanded.value || speakers.value.length > 0 || stageVoice.isOnStage.value);

watch(
  () => speakers.value.length,
  (count) => {
    if (count > 0) isExpanded.value = true;
  }
);

async function toggleMicOnStage() {
  if (stageVoice.isOnStage.value) {
    stageVoice.leaveStage();
  } else {
    const ok = await stageVoice.joinStage();
    if (ok) {
      isExpanded.value = true;
    }
  }
}

function toggleLock() {
  jukeboxClient.setVoiceStageLocked(!voiceStage.value.locked);
}

function kickSpeaker(targetClientId: string) {
  jukeboxClient.kickVoiceSpeaker(targetClientId);
}
</script>

<template>
  <div class="live-stage-bar shrink-0 bg-[#11141d]/95 border-b border-white/12 px-3 py-1.5 flex flex-col gap-2">
    <!-- Compact Top Row -->
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        class="flex items-center gap-1.5 text-left cursor-pointer group min-w-0"
        @click="isExpanded = !isExpanded"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :class="speakers.length > 0 ? 'bg-[#ff3366] animate-pulse' : 'bg-[#6c748a]'"
        />
        <span class="font-display text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-white truncate">
          Stage Mic
        </span>
        <span
          class="px-1.5 py-0.5 rounded bg-[#161a25] border border-white/15 text-[9px] font-mono font-bold tabular-nums"
          :class="speakers.length > 0 ? 'text-[#d4ff00] border-[#d4ff00]/45' : 'text-[#9ba3b8]'"
        >
          {{ speakers.length }}/{{ voiceStage.maxSpeakers }} LIVE
        </span>
        <span
          v-if="listeners.length > 0"
          class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#00f0ff]/15 border border-[#00f0ff]/45 text-[9px] font-mono font-bold text-[#00f0ff] tabular-nums"
          :title="`${listeners.length} listening to Stage Mic`"
        >
          <UiIcon name="headphones" :size="9" />
          <span>{{ listeners.length }}</span>
        </span>
        <span v-if="voiceStage.locked" class="text-[#ffb800]" title="Stage locked by Host/DJ">
          <UiIcon name="lock" :size="11" />
        </span>
        <UiIcon
          :name="shouldShowExpanded ? 'chevron-up' : 'chevron-down'"
          :size="12"
          class="text-[#6c748a] group-hover:text-white"
        />
      </button>

      <div class="flex items-center gap-1.5 shrink-0">
        <!-- Listen Opt-in Toggle -->
        <button
          type="button"
          class="px-2 py-1 rounded border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-all active:scale-95"
          :class="
            stageVoice.isListening.value
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:border-[#00f0ff] hover:text-white'
          "
          :title="stageVoice.isListening.value ? 'Stop listening to Stage Mic' : 'Listen to live Stage Mic (P2P)'"
          @click="stageVoice.toggleListening()"
        >
          <UiIcon :name="stageVoice.isListening.value ? 'headphones' : 'headphones-off'" :size="11" />
          <span>{{ stageVoice.isListening.value ? "Listening" : "Listen" }}</span>
        </button>

        <!-- Mic Join / Leave -->
        <button
          type="button"
          class="px-2 py-1 rounded border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
          :class="
            stageVoice.isOnStage.value
              ? 'bg-[#ff3366] text-white border-white'
              : stageVoice.isMicSupported
                ? 'bg-[#161a25] text-[#d4ff00] border-[#d4ff00]/45 hover:bg-[#d4ff00] hover:text-[#090b10]'
                : 'bg-[#161a25] text-[#6c748a] border-white/10'
          "
          :disabled="stageVoice.isJoining.value"
          :title="
            stageVoice.isMicSupported
              ? stageVoice.isOnStage.value
                ? 'Leave Stage Mic'
                : 'Go live on Stage Mic (P2P)'
              : 'Mic requires HTTPS (Cloudflare Tunnel) or localhost'
          "
          @click="toggleMicOnStage"
        >
          <UiIcon :name="stageVoice.isMicSupported ? 'mic' : 'mic-off'" :size="11" />
          <span>{{ stageVoice.isOnStage.value ? "Mic OFF" : "Mic ON" }}</span>
        </button>
      </div>
    </div>

    <!-- Expanded Details: Speakers, Volume, Mute, Karaoke Raw & Host Lock -->
    <div v-if="shouldShowExpanded" class="flex flex-col gap-2 pt-1 border-t border-white/10">
      <!-- Active Speaker Pills -->
      <div v-if="speakers.length > 0" class="flex flex-wrap items-center gap-1.5">
        <div
          v-for="sp in speakers"
          :key="sp.clientId"
          class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-mono transition-all"
          :class="[
            stageVoice.speakingClientIds.value.has(sp.clientId) && !sp.muted
              ? 'bg-[#00f0ff]/15 border-[#00f0ff] text-white shadow-[0_0_8px_rgba(0,240,255,0.45)]'
              : 'bg-[#090b10] border-white/15 text-[#cbd5e1]',
          ]"
        >
          <UiIcon :name="sp.muted ? 'mic-off' : 'mic'" :size="10" :class="sp.muted ? 'text-[#ff3366]' : 'text-[#00f0ff]'" />
          <span class="font-bold truncate max-w-[100px]">
            {{ sp.clientId === currentClientId ? `${sp.nickname} (You)` : sp.nickname }}
          </span>
          <span v-if="sp.rawMode" class="px-1 rounded bg-[#d4ff00]/20 text-[#d4ff00] text-[8px] font-bold uppercase">
            RAW
          </span>
          <button
            v-if="isHostOrDj && sp.clientId !== currentClientId"
            type="button"
            class="text-[#9ba3b8] hover:text-[#ff3366] cursor-pointer ml-0.5"
            title="Remove speaker from stage"
            @click="kickSpeaker(sp.clientId)"
          >
            <UiIcon name="x" :size="10" />
          </button>
        </div>
      </div>

      <p v-else class="text-[10px] font-mono text-[#6c748a]">
        No one is on the mic yet. Tap <span class="text-[#d4ff00]">Mic ON</span> for quick voice shoutouts or karaoke (P2P, zero server bandwidth).
      </p>

      <!-- Live Stage Listener List -->
      <div v-if="listeners.length > 0" class="flex flex-wrap items-center gap-1.5">
        <span class="text-[9px] font-mono font-bold uppercase tracking-wider text-[#00f0ff] inline-flex items-center gap-1 mr-0.5">
          <UiIcon name="headphones" :size="10" />
          <span>Listening ({{ listeners.length }})</span>
        </span>
        <div
          v-for="l in listeners"
          :key="l.clientId"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono"
          :class="
            l.clientId === currentClientId
              ? 'bg-[#00f0ff]/15 border-[#00f0ff]/60 text-[#00f0ff]'
              : 'bg-[#090b10] border-white/15 text-[#cbd5e1]'
          "
        >
          <span
            v-if="l.role === 'host'"
            class="text-[#ffb800] font-bold text-[8px] uppercase"
            title="Host"
          >
            HOST
          </span>
          <span
            v-else-if="l.role === 'dj'"
            class="text-[#00f0ff] font-bold text-[8px] uppercase"
            title="DJ"
          >
            DJ
          </span>
          <span
            v-else-if="l.role === 'vip'"
            class="text-[#d4ff00] font-bold text-[8px] uppercase"
            title="VIP"
          >
            VIP
          </span>
          <span class="truncate max-w-[110px]">
            {{ l.clientId === currentClientId ? `${l.nickname} (You)` : l.nickname }}
          </span>
        </div>
      </div>
      <p v-else-if="speakers.length > 0" class="text-[10px] font-mono text-[#6c748a]">
        0 listening right now — tap <span class="text-[#00f0ff]">Listen</span> to tune in.
      </p>

      <!-- Secondary Controls Row -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            v-if="stageVoice.isOnStage.value"
            type="button"
            class="px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase cursor-pointer flex items-center gap-1"
            :class="
              stageVoice.isMicMuted.value
                ? 'bg-[#ff3366]/20 border-[#ff3366] text-[#ff3366]'
                : 'bg-[#161a25] border-white/20 text-white hover:border-[#00f0ff]'
            "
            @click="stageVoice.toggleMute()"
          >
            <UiIcon :name="stageVoice.isMicMuted.value ? 'mic-off' : 'mic'" :size="10" />
            <span>{{ stageVoice.isMicMuted.value ? "Muted" : "Mute" }}</span>
          </button>

          <button
            type="button"
            class="px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase cursor-pointer flex items-center gap-1"
            :class="
              stageVoice.isRawKaraokeMode.value
                ? 'bg-[#d4ff00]/20 border-[#d4ff00] text-[#d4ff00]'
                : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-white'
            "
            title="Karaoke Raw Mode disables speech noise suppression for singing (use headphones!)"
            @click="stageVoice.toggleRawKaraokeMode()"
          >
            <UiIcon name="music" :size="10" />
            <span>Karaoke Raw: {{ stageVoice.isRawKaraokeMode.value ? "ON" : "OFF" }}</span>
          </button>

          <button
            v-if="isHostOrDj"
            type="button"
            class="px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase cursor-pointer flex items-center gap-1"
            :class="
              voiceStage.locked
                ? 'bg-[#ffb800]/20 border-[#ffb800] text-[#ffb800]'
                : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-white'
            "
            :title="voiceStage.locked ? 'Unlock stage for all members' : 'Lock stage (Host/DJ only)'"
            @click="toggleLock"
          >
            <UiIcon :name="voiceStage.locked ? 'lock' : 'unlock'" :size="10" />
            <span>{{ voiceStage.locked ? "Locked" : "Lock" }}</span>
          </button>
        </div>

        <!-- Listener Volume Slider -->
        <div v-if="stageVoice.isListening.value" class="flex items-center gap-1.5 text-[10px] font-mono text-[#00f0ff]">
          <UiIcon name="volume-2" :size="12" />
          <input
            v-model.number="stageVoice.stageVolume.value"
            type="range"
            min="0"
            max="100"
            class="w-20 accent-[#00f0ff] cursor-pointer"
            title="Stage listener volume"
          />
          <span class="tabular-nums w-7 text-right">{{ stageVoice.stageVolume.value }}%</span>
        </div>
      </div>

      <p v-if="!stageVoice.isMicSupported" class="text-[10px] font-mono text-[#ffb800]">
        Mic requires HTTPS (Cloudflare Tunnel) or localhost — listening still works over LAN.
      </p>
      <p v-else-if="stageVoice.micError.value" class="text-[10px] font-mono text-[#ff3366]">
        {{ stageVoice.micError.value }}
      </p>
    </div>
  </div>
</template>
