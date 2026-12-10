<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import type { ChatMediaStatus, MemberInfo, MemberRole, RoomGuardrails } from "../shared/types.ts";
import UiIcon, { type IconName } from "./UiIcon.vue";
import { useFocusTrap } from "../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
  members: MemberInfo[];
  currentClientId: string;
  isAdmin: boolean;
  djPasscode?: string;
  guardrails?: RoomGuardrails | null;
  chatMedia?: ChatMediaStatus | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "setRole", clientId: string, role: MemberRole): void;
  (e: "setDjPasscode", passcode: string): void;
  (e: "resetAllRoles"): void;
  (e: "updateGuardrails", patch: Partial<RoomGuardrails>): void;
  (e: "updateChatMediaSettings", retentionHours: number): void;
  (e: "purgeChatMedia"): void;
}>();

const activeGuardrails = computed<RoomGuardrails>(() => ({
  maxDurationSec: props.guardrails?.maxDurationSec ?? 480,
  maxPendingPerClient: props.guardrails?.maxPendingPerClient ?? 3,
  duplicateCooldownCount: props.guardrails?.duplicateCooldownCount ?? 5,
  vibeCheckQuorumPercent: props.guardrails?.vibeCheckQuorumPercent ?? 50,
  fairTurnEnabled: props.guardrails?.fairTurnEnabled ?? true,
}));

const durationPresets = [
  { label: "5m", value: 300 },
  { label: "8m", value: 480 },
  { label: "10m", value: 600 },
  { label: "15m", value: 900 },
  { label: "Off", value: 0 },
];

const pendingPresets = [
  { label: "2", value: 2 },
  { label: "3", value: 3 },
  { label: "5", value: 5 },
  { label: "Off", value: 0 },
];

const cooldownPresets = [
  { label: "Off", value: 0 },
  { label: "3", value: 3 },
  { label: "5", value: 5 },
  { label: "10", value: 10 },
];

const quorumPresets = [
  { label: "40%", value: 40 },
  { label: "50%", value: 50 },
  { label: "60%", value: 60 },
];

const retentionPresets = [
  { label: "Live Only", value: 0 },
  { label: "1h", value: 1 },
  { label: "6h", value: 6 },
  { label: "24h", value: 24 },
  { label: "72h", value: 72 },
  { label: "7d", value: 168 },
];

const activeChatMedia = computed<ChatMediaStatus>(() => ({
  retentionHours: props.chatMedia?.retentionHours ?? 24,
  maxBytes: props.chatMedia?.maxBytes ?? 200 * 1024 * 1024,
  activeCount: props.chatMedia?.activeCount ?? 0,
  activeBytes: props.chatMedia?.activeBytes ?? 0,
  nextExpiryAt: props.chatMedia?.nextExpiryAt ?? null,
}));

const activeMediaUsagePercent = computed(() => {
  if (!activeChatMedia.value.maxBytes) return 0;
  return Math.min(100, Math.round((activeChatMedia.value.activeBytes / activeChatMedia.value.maxBytes) * 100));
});

const activeMediaMbLabel = computed(() => {
  const usedMb = (activeChatMedia.value.activeBytes / (1024 * 1024)).toFixed(1);
  const maxMb = Math.round(activeChatMedia.value.maxBytes / (1024 * 1024));
  return `${usedMb} / ${maxMb} MB`;
});

const nextCleanupLabel = computed(() => {
  const exp = activeChatMedia.value.nextExpiryAt;
  if (!exp) return "";
  const diffMs = exp - Date.now();
  if (diffMs <= 0) return "next sweep soon";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "next purge <1m";
  if (mins < 60) return `next purge in ${mins}m`;
  const hours = Math.round(diffMs / 3_600_000);
  return hours < 48 ? `next purge in ${hours}h` : `next purge in ${Math.round(hours / 24)}d`;
});

const retentionSummaryText = computed(() => {
  const h = activeChatMedia.value.retentionHours;
  if (h <= 0) return "Live-only (not saved to disk)";
  if (h >= 24 && h % 24 === 0) return `Auto-deletes after ${h / 24}d`;
  return `Auto-deletes after ${h}h`;
});

const confirmingPurge = ref(false);

watch(
  () => props.isOpen,
  (open) => {
    if (!open) confirmingPurge.value = false;
  }
);

function confirmPurgeMedia() {
  confirmingPurge.value = false;
  emit("purgeChatMedia");
}

const drawerRef = ref<HTMLElement | null>(null);
useFocusTrap(drawerRef, () => props.isOpen);

const newPasscode = ref("");
const isEditingPasscode = ref(false);

const selfSpeakerCount = computed(() => props.members.filter((m) => m.isListening).length);

const sortedMembers = computed(() => {
  return [...props.members].sort((a, b) => {
    if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
    if (Boolean(a.isListening) !== Boolean(b.isListening)) return a.isListening ? -1 : 1;
    if (a.clientId === props.currentClientId) return -1;
    if (b.clientId === props.currentClientId) return 1;
    return a.connectedAt - b.connectedAt;
  });
});

const availableRoles: { role: MemberRole; label: string; icon: IconName; weight: number }[] = [
  { role: "dj", label: "DJ", icon: "mic", weight: 3 },
  { role: "vip", label: "VIP", icon: "star-filled", weight: 2 },
  { role: "member", label: "Member", icon: "user", weight: 1 },
  { role: "listener", label: "Listener", icon: "volume-x", weight: 0 },
];

function onRoleChange(clientId: string, role: MemberRole) {
  emit("setRole", clientId, role);
}

function savePasscode() {
  if (newPasscode.value.trim()) {
    emit("setDjPasscode", newPasscode.value.trim());
    isEditingPasscode.value = false;
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && props.isOpen) {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <div v-if="isOpen" class="drawer-backdrop" @click.self="emit('close')">
    <aside
      ref="drawerRef"
      role="dialog"
      aria-modal="true"
      :aria-label="isAdmin ? 'Room Members & Roles' : 'Online Members'"
      class="drawer-panel glass-panel"
    >
      <!-- Drawer Header -->
      <header class="drawer-header">
        <div class="header-title">
          <div class="header-icon-box">
            <UiIcon name="users" :size="18" />
          </div>
          <div>
            <h3>{{ isAdmin ? "Room Members & Roles" : "Online Members" }}</h3>
            <div class="flex items-center gap-2 flex-wrap mt-0.5">
              <span class="member-count tabular-nums flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full bg-[#10b981] shadow-[0_0_6px_#10b981] animate-pulse"></span>
                <span>{{ members.length }} {{ members.length === 1 ? 'person' : 'people' }} online</span>
              </span>
              <span
                v-if="selfSpeakerCount > 0"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#00f0ff] text-[#090b10] font-mono text-[10px] font-black uppercase tracking-wider shadow-[2px_2px_0px_#000]"
                title="Members listening on their own device (Self Speaker)"
              >
                <UiIcon name="headphones" :size="10" />
                <span>{{ selfSpeakerCount }} Self Speaker</span>
              </span>
            </div>
          </div>
        </div>
        <button
          class="btn-icon close-btn flex items-center gap-1.5"
          aria-label="Close members drawer (Esc)"
          @click="emit('close')"
        >
          <span class="kbd-badge text-[9px]">Esc</span>
          <UiIcon name="x" :size="16" />
        </button>
      </header>

      <!-- Roles Legend -->
      <section class="roles-legend glass-panel">
        <div class="legend-header">
          <span class="legend-title">Role Privileges & Vote Power</span>
        </div>
        <div class="legend-grid">
          <div class="legend-item">
            <span class="role-badge role-dj">
              <UiIcon name="mic" :size="11" />
              <span>DJ</span>
            </span>
            <span class="legend-desc">Co-DJ Deck + <strong>3x Curator vote</strong></span>
          </div>
          <div class="legend-item">
            <span class="role-badge role-vip">
              <UiIcon name="star-filled" :size="11" />
              <span>VIP</span>
            </span>
            <span class="legend-desc">Curator + <strong>2x vote</strong></span>
          </div>
          <div class="legend-item">
            <span class="role-badge role-member">
              <UiIcon name="user" :size="11" />
              <span>Member</span>
            </span>
            <span class="legend-desc">Standard + <strong>1x vote</strong></span>
          </div>
          <div class="legend-item">
            <span class="role-badge role-listener">
              <UiIcon name="volume-x" :size="11" />
              <span>Listener</span>
            </span>
            <span class="legend-desc">Audio only + <strong>0x vote</strong></span>
          </div>
        </div>
      </section>

      <!-- Member List -->
      <section class="members-section">
        <div class="section-heading">
          <h4>Who's Online</h4>
          <div v-if="isAdmin" class="flex items-center gap-2">
            <span class="hint">1-click to assign role</span>
            <button
              type="button"
              class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider bg-[#090b10] text-[#ff5a79] border border-[#ff5a79]/40 hover:bg-[#ff5a79]/15 transition-colors cursor-pointer"
              title="Reset all non-Host roles (DJ, VIP, Listener) back to Member"
              @click="emit('resetAllRoles')"
            >
              Reset All Roles
            </button>
          </div>
          <span v-else class="hint">Live room presence</span>
        </div>

        <div v-if="members.length === 0" class="empty-members">
          <p>No active coworkers connected yet.</p>
        </div>

        <div v-else class="member-list">
          <div
            v-for="member in sortedMembers"
            :key="member.clientId"
            class="member-card"
            :class="{
              'is-self': member.clientId === currentClientId,
              'is-host-card': member.isHost,
              'is-self-speaker': member.isListening,
            }"
          >
            <div class="member-main">
              <div class="avatar-box relative" :class="`avatar-${member.role}`">
                <UiIcon v-if="member.isHost" name="crown" :size="14" />
                <UiIcon v-else-if="member.role === 'dj'" name="mic" :size="14" />
                <UiIcon v-else-if="member.role === 'vip'" name="star-filled" :size="14" />
                <UiIcon v-else name="user" :size="14" />
                <span
                  class="online-dot"
                  title="Online"
                ></span>
              </div>

              <div class="member-details">
                <div class="name-row">
                  <span class="member-name truncate">{{ member.nickname }}</span>
                  <span v-if="member.clientId === currentClientId" class="you-tag shrink-0">You</span>
                  <span
                    v-if="member.isListening"
                    class="self-speaker-badge shrink-0"
                    title="Listening on their own device (Self Speaker)"
                  >
                    <span class="pulse-dot"></span>
                    <UiIcon name="headphones" :size="10" />
                    <span>SELF SPEAKER</span>
                  </span>
                </div>
                <div class="ip-row">
                  <span v-if="isAdmin" class="ip-text tabular-nums">{{ member.ip }}</span>
                  <span class="role-badge" :class="`role-${member.role}`">
                    {{ member.role.toUpperCase() }}
                  </span>
                  <span
                    v-if="!member.isListening && member.isHost"
                    class="text-[10px] font-mono font-bold text-[#ffb800]"
                  >
                    • ROOM HOST
                  </span>
                </div>
              </div>
            </div>

            <!-- Role Selector (only editable if sender isAdmin and target is not host) -->
            <div v-if="isAdmin && !member.isHost" class="role-switcher glass-pill">
              <button
                v-for="r in availableRoles"
                :key="r.role"
                class="role-switch-btn"
                :class="{ active: member.role === r.role, [`btn-${r.role}`]: true }"
                :title="`${r.label}: ${r.weight}x vote weight`"
                @click="onRoleChange(member.clientId, r.role)"
              >
                <UiIcon :name="r.icon" :size="11" />
                <span>{{ r.label }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Room Guardrails & Fair Play -->
      <section class="glass-panel p-3.5 flex flex-col gap-2.5 bg-[#161a25] rounded-xl border border-white/15">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-display font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
            <UiIcon name="sliders" :size="12" class="text-[#00f0ff]" />
            <span>Room Guardrails &amp; Fair Play</span>
          </span>
          <span class="text-[10px] font-mono text-[#9ba3b8]">
            {{ isAdmin ? 'LIVE SETTINGS' : 'APPLIES TO ALL' }}
          </span>
        </div>

        <div v-if="isAdmin" class="flex flex-col gap-2 text-[11px]">
          <!-- Max Duration -->
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#9ba3b8] font-medium">Max Duration</span>
            <div class="flex items-center gap-1 flex-wrap">
              <button
                v-for="p in durationPresets"
                :key="p.value"
                type="button"
                class="px-2 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
                :class="
                  activeGuardrails.maxDurationSec === p.value
                    ? 'bg-[#d4ff00] text-[#090b10] border-white'
                    : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="emit('updateGuardrails', { maxDurationSec: p.value })"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Max Queue per Client -->
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#9ba3b8] font-medium">Max Queue / Person</span>
            <div class="flex items-center gap-1 flex-wrap">
              <button
                v-for="p in pendingPresets"
                :key="p.value"
                type="button"
                class="px-2 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
                :class="
                  activeGuardrails.maxPendingPerClient === p.value
                    ? 'bg-[#d4ff00] text-[#090b10] border-white'
                    : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="emit('updateGuardrails', { maxPendingPerClient: p.value })"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Anti-Repeat Cooldown -->
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#9ba3b8] font-medium">Duplicate Cooldown</span>
            <div class="flex items-center gap-1 flex-wrap">
              <button
                v-for="p in cooldownPresets"
                :key="p.value"
                type="button"
                class="px-2 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
                :class="
                  activeGuardrails.duplicateCooldownCount === p.value
                    ? 'bg-[#00f0ff] text-[#090b10] border-white'
                    : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="emit('updateGuardrails', { duplicateCooldownCount: p.value })"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Vibe Check Quorum -->
          <div class="flex items-center justify-between gap-2">
            <span class="text-[#9ba3b8] font-medium">Vibe Check Quorum</span>
            <div class="flex items-center gap-1 flex-wrap">
              <button
                v-for="p in quorumPresets"
                :key="p.value"
                type="button"
                class="px-2 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
                :class="
                  activeGuardrails.vibeCheckQuorumPercent === p.value
                    ? 'bg-[#00f0ff] text-[#090b10] border-white'
                    : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="emit('updateGuardrails', { vibeCheckQuorumPercent: p.value })"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Fair Turn Toggle -->
          <div class="flex items-center justify-between gap-2 pt-0.5">
            <span class="text-[#9ba3b8] font-medium">Fair Turn (Alternating Queue)</span>
            <button
              type="button"
              class="px-2.5 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
              :class="
                activeGuardrails.fairTurnEnabled
                  ? 'bg-[#10b981] text-[#090b10] border-white'
                  : 'bg-[#090b10] text-[#9ba3b8] border-white/15'
              "
              @click="emit('updateGuardrails', { fairTurnEnabled: !activeGuardrails.fairTurnEnabled })"
            >
              {{ activeGuardrails.fairTurnEnabled ? 'ON' : 'OFF' }}
            </button>
          </div>
        </div>

        <div v-else class="flex flex-wrap gap-1.5 text-[10px] font-mono">
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#d4ff00]">
            Max {{ activeGuardrails.maxDurationSec > 0 ? `${Math.round(activeGuardrails.maxDurationSec / 60)}m` : 'Unlimited' }}
          </span>
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#00f0ff]">
            Quota {{ activeGuardrails.maxPendingPerClient > 0 ? `${activeGuardrails.maxPendingPerClient} tracks` : 'Unlimited' }}
          </span>
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#10b981]">
            Fair Turn {{ activeGuardrails.fairTurnEnabled ? 'ON' : 'OFF' }}
          </span>
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-white">
            Vibe Check {{ activeGuardrails.vibeCheckQuorumPercent }}%
          </span>
        </div>
      </section>

      <!-- Chat Media Storage & Auto-Delete -->
      <section class="glass-panel p-3.5 flex flex-col gap-2.5 bg-[#161a25] rounded-xl border border-white/15">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-display font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
            <UiIcon name="clock" :size="12" class="text-[#d4ff00]" />
            <span>Chat Media Storage &amp; Auto-Delete</span>
          </span>
          <span class="text-[10px] font-mono text-[#9ba3b8] tabular-nums">
            {{ activeChatMedia.activeCount }} {{ activeChatMedia.activeCount === 1 ? "file" : "files" }}
          </span>
        </div>

        <div v-if="isAdmin" class="flex flex-col gap-2.5 text-[11px]">
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[#9ba3b8] font-medium">Auto-Delete Schedule</span>
              <span class="text-[10px] font-mono text-[#00f0ff]">{{ retentionSummaryText }}</span>
            </div>
            <div class="flex items-center gap-1 flex-wrap">
              <button
                v-for="p in retentionPresets"
                :key="p.value"
                type="button"
                class="px-2 py-0.5 rounded font-mono font-bold border transition-all cursor-pointer"
                :class="
                  activeChatMedia.retentionHours === p.value
                    ? p.value === 0
                      ? 'bg-[#ff3366] text-white border-white'
                      : 'bg-[#d4ff00] text-[#090b10] border-white'
                    : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="emit('updateChatMediaSettings', p.value)"
              >
                {{ p.label }}
              </button>
            </div>
            <span class="text-[10px] text-[#6c748a]">
              Applies to new photo &amp; voice note uploads; existing files keep their expiry schedule.
            </span>
          </div>

          <div class="flex flex-col gap-1.5 pt-1 border-t border-white/10">
            <div class="flex items-center justify-between gap-2 text-[10px] font-mono">
              <span class="text-[#cbd5e1] tabular-nums">{{ activeMediaMbLabel }}</span>
              <span v-if="nextCleanupLabel" class="text-[#9ba3b8]">{{ nextCleanupLabel }}</span>
            </div>
            <div class="w-full h-1.5 rounded-full bg-[#090b10] border border-white/10 overflow-hidden">
              <div
                class="h-full bg-[#00f0ff] transition-all duration-300"
                :style="{ width: `${activeMediaUsagePercent}%` }"
              />
            </div>

            <div class="flex items-center justify-end gap-1.5 pt-1">
              <button
                v-if="!confirmingPurge"
                type="button"
                class="px-2.5 py-1 rounded font-mono font-bold text-[10px] uppercase tracking-wider border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-[#090b10] text-[#ff5a79] border-[#ff5a79]/40 hover:bg-[#ff5a79]/15"
                :disabled="activeChatMedia.activeCount === 0"
                @click="confirmingPurge = true"
              >
                Clear Media Now
              </button>
              <template v-else>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded font-mono font-bold text-[10px] uppercase tracking-wider border bg-[#ff3366] text-white border-white cursor-pointer"
                  @click="confirmPurgeMedia"
                >
                  Confirm Clear ({{ activeChatMedia.activeCount }})
                </button>
                <button
                  type="button"
                  class="px-2 py-1 rounded font-mono font-bold text-[10px] uppercase tracking-wider border bg-[#090b10] text-[#9ba3b8] border-white/20 hover:text-white cursor-pointer"
                  @click="confirmingPurge = false"
                >
                  Cancel
                </button>
              </template>
            </div>
          </div>
        </div>

        <div v-else class="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#00f0ff]">
            Photos &amp; Voice Notes: {{ retentionSummaryText }}
          </span>
          <span v-if="activeChatMedia.activeCount > 0" class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#9ba3b8] tabular-nums">
            {{ activeMediaMbLabel }}
          </span>
        </div>
      </section>

      <!-- DJ Passcode Settings (Host Only) -->
      <section v-if="isAdmin" class="passcode-section glass-panel">
        <div class="passcode-info">
          <h4>Room DJ Passcode</h4>
          <p>Coworkers can enter this passcode to unlock DJ controls (expires after 3h of inactivity, or resets if code changes).</p>
        </div>

        <div v-if="!isEditingPasscode" class="passcode-display-row">
          <code class="passcode-pill glass-pill tabular-nums">{{ djPasscode || 'office-dj' }}</code>
          <button class="btn-secondary change-btn" @click="isEditingPasscode = true">Change Code</button>
        </div>

        <div v-else class="passcode-edit-row">
          <input
            v-model="newPasscode"
            type="text"
            placeholder="New passcode (e.g. friday-groove)"
            class="passcode-input glass-pill"
            @keyup.enter="savePasscode"
          />
          <button class="btn-primary" @click="savePasscode">Save</button>
          <button class="btn-secondary" @click="isEditingPasscode = false">Cancel</button>
        </div>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(9, 11, 16, 0.8);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  z-index: 1050;
  display: flex;
  justify-content: flex-end;
}

.drawer-panel {
  width: 100%;
  max-width: 480px;
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.5rem;
  background: #11141d;
  border-left: 2px solid rgba(255, 255, 255, 0.18);
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.75);
  overflow-y: auto;
  border-radius: 0;
  animation: slideInRight 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes slideInRight {
  from { transform: translateX(100%); }
  to { transform: translateX(0); }
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.header-title {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.header-icon-box {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: rgba(212, 255, 0, 0.15);
  border: 1.5px solid rgba(212, 255, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #d4ff00;
}

.header-title h3 {
  font-family: var(--font-display);
  font-size: 1.05rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: #fff;
}

.member-count {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.roles-legend {
  padding: 0.9rem 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  background: #161a25;
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.legend-title {
  font-family: var(--font-display);
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #00f0ff;
}

.legend-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}

.legend-item {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.legend-desc {
  font-size: 0.68rem;
  color: var(--text-secondary);
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.65rem;
}

.section-heading h4 {
  font-family: var(--font-display);
  font-size: 0.88rem;
  font-weight: 700;
  text-transform: uppercase;
  color: #fff;
}

.section-heading .hint {
  font-size: 0.7rem;
  color: var(--text-muted);
}

.member-list {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.member-card {
  padding: 0.75rem 0.9rem;
  border-radius: 10px;
  background: #161a25;
  border: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.member-card.is-self {
  border-color: rgba(212, 255, 0, 0.55);
  background: rgba(212, 255, 0, 0.06);
}

.member-card.is-self-speaker {
  border-color: rgba(0, 240, 255, 0.7);
  background: linear-gradient(135deg, rgba(0, 240, 255, 0.12), rgba(22, 26, 37, 0.95));
  box-shadow: 0 0 18px rgba(0, 240, 255, 0.12);
}

.member-card.is-self.is-self-speaker {
  border-color: #00f0ff;
}

.online-dot {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 9px;
  height: 9px;
  border-radius: 9999px;
  background: #10b981;
  border: 2px solid #161a25;
  box-shadow: 0 0 6px #10b981;
}

.self-speaker-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.12rem 0.45rem;
  border-radius: 6px;
  background: #00f0ff;
  color: #090b10;
  border: 1px solid #ffffff;
  font-family: var(--font-mono);
  font-size: 0.62rem;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  box-shadow: 2px 2px 0px #000000;
}

.pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: #090b10;
  animation: pulseDot 1.4s ease-in-out infinite;
}

@keyframes pulseDot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.75); }
}

.member-main {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.avatar-box {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.avatar-dj {
  background: rgba(0, 240, 255, 0.2);
  color: #00f0ff;
}

.avatar-vip {
  background: rgba(212, 255, 0, 0.2);
  color: #d4ff00;
}

.member-details {
  flex: 1;
  min-width: 0;
}

.name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.member-name {
  font-size: 0.85rem;
  font-weight: 700;
  color: #fff;
}

.you-tag {
  font-size: 0.65rem;
  font-weight: 700;
  padding: 0.05rem 0.35rem;
  border-radius: 4px;
  background: #d4ff00;
  color: #090b10;
}

.ip-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.15rem;
}

.ip-text {
  font-size: 0.7rem;
  color: var(--text-muted);
}

.role-switcher {
  display: flex;
  gap: 0.25rem;
  padding: 0.25rem;
  background: #090b10;
  border-radius: 8px;
}

.role-switch-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  padding: 0.3rem 0.4rem;
  border-radius: 6px;
  font-family: var(--font-display);
  font-size: 0.68rem;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--text-muted);
  transition: all var(--transition-fast);
}

.role-switch-btn:hover {
  color: #fff;
}

.role-switch-btn.active.btn-dj {
  background: #00f0ff;
  color: #090b10;
}

.role-switch-btn.active.btn-vip {
  background: #d4ff00;
  color: #090b10;
}

.role-switch-btn.active.btn-member {
  background: rgba(255, 255, 255, 0.18);
  color: #fff;
}

.role-switch-btn.active.btn-listener {
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-secondary);
}

.passcode-section {
  padding: 1.1rem;
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  background: #161a25;
}

.passcode-info h4 {
  font-family: var(--font-display);
  font-size: 0.85rem;
  font-weight: 700;
  text-transform: uppercase;
  color: #fff;
}

.passcode-info p {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.passcode-display-row {
  display: flex;
  align-items: center;
  gap: 0.65rem;
}

.passcode-pill {
  padding: 0.35rem 0.75rem;
  font-size: 0.82rem;
  font-family: var(--font-mono);
  color: #d4ff00;
}

.change-btn {
  font-size: 0.74rem;
  padding: 0.35rem 0.75rem;
}

.passcode-edit-row {
  display: flex;
  gap: 0.5rem;
}

.passcode-input {
  flex: 1;
  padding: 0.35rem 0.75rem;
  font-size: 0.8rem;
  background: #090b10;
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: #fff;
  outline: none;
}
</style>
