<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import type { MemberInfo, MemberRole } from "../shared/types.ts";
import UiIcon, { type IconName } from "./UiIcon.vue";
import { useFocusTrap } from "../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
  members: MemberInfo[];
  currentClientId: string;
  isAdmin: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "setRole", clientId: string, role: MemberRole): void;
  (e: "setDjPasscode", passcode: string): void;
}>();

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
            <span class="legend-desc">Player remote + <strong>3x vote</strong></span>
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
          <span v-if="isAdmin" class="hint">1-click to assign role</span>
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

      <!-- DJ Passcode Settings (Host Only) -->
      <section v-if="isAdmin" class="passcode-section glass-panel">
        <div class="passcode-info">
          <h4>Room DJ Passcode</h4>
          <p>Coworkers can enter this passcode on their phone to unlock DJ controls.</p>
        </div>

        <div v-if="!isEditingPasscode" class="passcode-display-row">
          <code class="passcode-pill glass-pill tabular-nums">office-dj</code>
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
