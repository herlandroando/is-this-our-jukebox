<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../shared/ws.ts";
import { reactionSoundEngine } from "../shared/useReactionSound.ts";
import { useJukeChanMood } from "../shared/useJukeChanMood.ts";
import type { MemberRole, ReactionBroadcastItem, ShoutoutBroadcastItem, ChatMessage } from "../shared/types.ts";
import UiIcon from "./UiIcon.vue";

const { onComboSurge: triggerMascotReaction } = useJukeChanMood();

const props = withDefaults(
  defineProps<{
    positionClass?: string;
    allowSound?: boolean;
    compact?: boolean;
    currentClientId?: string;
    isChatOpen?: boolean;
  }>(),
  {
    positionClass: "bottom-24 sm:bottom-28 right-4 sm:right-6",
    allowSound: true,
    compact: false,
    currentClientId: "",
    isChatOpen: false,
  }
);

const emit = defineEmits<{
  (e: "milestone", payload: { combo: number; emoji: string }): void;
  (e: "openChat"): void;
}>();

export interface ChatToast {
  id: string;
  clientId?: string;
  nickname: string;
  role: MemberRole;
  text: string;
  category: "chat" | "song" | "game" | "system";
  type?: string;
  gifPreviewUrl?: string;
  quoteAuthor?: string;
}

const chatToasts = ref<ChatToast[]>([]);

interface MainParticle {
  id: string;
  emoji: string;
  combo: number;
  xOffset: number;
  rotation: number;
  scale: number;
  duration: number;
}

interface SecondaryParticle {
  id: string;
  glyph: string;
  xOffset: number;
  yOffset: number;
  rotation: number;
  scale: number;
  duration: number;
}

interface ConfettiPiece {
  id: string;
  vx: number;
  vy: number;
  rot: number;
  color: string;
  shape: "rect" | "circle" | "strip";
  duration: number;
}

interface ShoutoutBubble {
  id: string;
  nickname: string;
  role: MemberRole;
  text: string;
}

interface MilestoneBanner {
  id: string;
  emoji: string;
  combo: number;
  text: string;
}

const CONFETTI_COLORS = [
  "#f59e0b", // Amber
  "#ef4444", // Red
  "#ec4899", // Pink
  "#a855f7", // Purple
  "#3b82f6", // Blue
  "#10b981", // Emerald
  "#06b6d4", // Cyan
  "#eab308", // Yellow
];

const isCleanMode = ref(localStorage.getItem("jukebox_clean_reactions") === "true");
const particles = ref<MainParticle[]>([]);
const secondaryParticles = ref<SecondaryParticle[]>([]);
const confettiPieces = ref<ConfettiPiece[]>([]);
const shoutouts = ref<ShoutoutBubble[]>([]);
const milestoneBanner = ref<MilestoneBanner | null>(null);

// Collaborative Per-Emoji Room Combo State
interface ActiveEmojiCombo {
  emoji: string;
  combo: number;
  contributorsCount: number;
  lastUpdatedAt: number;
  decayProgress: number;
}
const activeCombos = ref<Map<string, ActiveEmojiCombo>>(new Map());

function getDecayWindow(combo: number): number {
  if (combo >= 80) return 3000;
  if (combo >= 50) return 2600;
  if (combo >= 20) return 2200;
  return 1800;
}

// Highest active combo in the room right now
const dominantComboItem = computed(() => {
  let best: ActiveEmojiCombo | null = null;
  for (const item of activeCombos.value.values()) {
    if (item.combo > 0) {
      if (
        !best ||
        item.combo > best.combo ||
        (item.combo === best.combo && item.lastUpdatedAt > best.lastUpdatedAt)
      ) {
        best = item;
      }
    }
  }
  return best;
});

const roomCombo = computed(() => dominantComboItem.value?.combo || 0);
const activeEmoji = computed(() => dominantComboItem.value?.emoji || "🔥");
const contributorsCount = computed(() => dominantComboItem.value?.contributorsCount || 1);
const decayProgress = computed(() => dominantComboItem.value?.decayProgress ?? 0);

// Other emojis also active in the room (combo >= 2)
const otherActiveCombos = computed(() => {
  const dom = dominantComboItem.value?.emoji;
  return Array.from(activeCombos.value.values()).filter(
    (c) => c.emoji !== dom && c.combo >= 2
  );
});

// Screen Edge Aura
const edgeAuraActive = ref(false);
const edgeAuraColor = ref("rgba(245, 158, 11, 0.4)");
const isScreenRumble = ref(false);

// Supernova Climax (Combo 100) State
const supernovaActive = ref(false);
const supernovaEmoji = ref("🔥");
const isSuperRumble = ref(false);
const supernovaBanner = ref<{ emoji: string; text: string } | null>(null);
const isSupernovaClimaxing = ref(false);

let unsubscribeReaction: (() => void) | null = null;
let unsubscribeShoutout: (() => void) | null = null;
let unsubscribeChat: (() => void) | null = null;
let unsubscribeComboReset: (() => void) | null = null;
let milestoneTimer: ReturnType<typeof setTimeout> | null = null;
let edgeTimer: ReturnType<typeof setTimeout> | null = null;
let rumbleTimer: ReturnType<typeof setTimeout> | null = null;
let superRumbleTimer: ReturnType<typeof setTimeout> | null = null;
let supernovaBannerTimer: ReturnType<typeof setTimeout> | null = null;
let supernovaCooldownTimer: ReturnType<typeof setTimeout> | null = null;
let decayInterval: ReturnType<typeof setInterval> | null = null;

function toggleCleanMode() {
  isCleanMode.value = !isCleanMode.value;
  localStorage.setItem("jukebox_clean_reactions", String(isCleanMode.value));
}

function getEmojiTheme(emoji: string) {
  switch (emoji) {
    case "🔥":
      return {
        name: "Hype Flame",
        aura: "rgba(245, 158, 11, 0.45)",
        bloom: "rgba(245, 158, 11, 0.7)",
        badge: "from-amber-500 to-orange-600",
        secondary: ["✨", "💥", "⚡", "🌟", "🔥"],
      };
    case "❤️":
      return {
        name: "Warm Love",
        aura: "rgba(244, 63, 94, 0.45)",
        bloom: "rgba(244, 63, 94, 0.7)",
        badge: "from-rose-500 to-pink-600",
        secondary: ["💕", "💖", "✨", "🌸", "❤️"],
      };
    case "💃":
      return {
        name: "Disco Groove",
        aura: "rgba(217, 70, 239, 0.45)",
        bloom: "rgba(217, 70, 239, 0.7)",
        badge: "from-fuchsia-500 to-purple-600",
        secondary: ["🎶", "🎵", "✨", "🪩", "💃"],
      };
    case "🎸":
      return {
        name: "Rock Solo",
        aura: "rgba(59, 130, 246, 0.45)",
        bloom: "rgba(59, 130, 246, 0.7)",
        badge: "from-blue-500 to-cyan-500",
        secondary: ["⚡", "🎵", "🎸", "💥", "🤘"],
      };
    case "💀":
      return {
        name: "Mood Dead",
        aura: "rgba(255, 51, 102, 0.4)",
        bloom: "rgba(255, 51, 102, 0.65)",
        badge: "from-rose-600 to-slate-800",
        secondary: ["☠️", "👻", "💨", "✨", "💀"],
      };
    case "🎉":
      return {
        name: "Party Overload",
        aura: "rgba(234, 179, 8, 0.55)",
        bloom: "rgba(234, 179, 8, 0.75)",
        badge: "from-amber-400 via-pink-500 to-cyan-400",
        secondary: ["🎊", "✨", "🎈", "🌟", "🎉"],
      };
    default:
      return {
        name: "Office Vibe",
        aura: "rgba(212, 255, 0, 0.45)",
        bloom: "rgba(212, 255, 0, 0.7)",
        badge: "from-[#d4ff00] to-[#ffb800]",
        secondary: ["✨", "🌟", "💫"],
      };
  }
}

// Dynamic Ambient Bloom for progressive brightness
const ambientBloomStyle = computed(() => {
  if (isCleanMode.value || !dominantComboItem.value || dominantComboItem.value.combo < 2) {
    return { opacity: 0 };
  }

  const combo = dominantComboItem.value.combo;
  const theme = getEmojiTheme(dominantComboItem.value.emoji);

  // Progressive brightness: scale aggressively towards combo 100
  const normalized = Math.min(combo / 100, 1.0);
  const opacity = Math.min(0.08 + normalized * 0.74, 0.82);
  const blurPx = Math.min(40 + normalized * 100, 140);
  const exposure = normalized * 0.45;

  return {
    opacity: opacity,
    "--bloom-color": theme.bloom || theme.aura,
    "--bloom-blur": `${blurPx}px`,
    "--bloom-exposure": `${exposure}`,
  };
});

const currentTier = computed(() => {
  const c = roomCombo.value;
  if (c >= 100) return { label: "SUPERNOVA BOOM! 💥👑", color: "text-amber-200", glow: "shadow-[0_0_40px_rgba(255,255,255,0.95)]" };
  if (c >= 75) return { label: "GODLIKE HYPERDRIVE! ⚡⚡", color: "text-rose-300", glow: "shadow-[0_0_32px_rgba(244,63,94,0.85)]" };
  if (c >= 50) return { label: "STAGE OVERDRIVE! 👑🎉", color: "text-amber-300", glow: "shadow-[0_0_28px_rgba(245,158,11,0.75)]" };
  if (c >= 25) return { label: "MAXIMUM HYPE! 🚀", color: "text-fuchsia-300", glow: "shadow-[0_0_22px_rgba(217,70,239,0.6)]" };
  if (c >= 10) return { label: "ON FIRE! ⚡", color: "text-amber-400", glow: "shadow-[0_0_16px_rgba(245,158,11,0.4)]" };
  if (c >= 5) return { label: "HEATING UP 🔥", color: "text-orange-400", glow: "shadow-[0_0_12px_rgba(249,115,22,0.3)]" };
  return { label: "VIBING 🎶", color: "text-indigo-300", glow: "" };
});

function getMilestoneText(emoji: string, combo: number): string {
  if (combo >= 100) return `💥 SUPERNOVA COMBO x100! BOOM! 💥`;
  if (combo >= 75) return `INSANE GODLIKE x${combo}! ⚡⚡`;
  if (combo >= 50) return `STAGE OVERDRIVE x${combo}! 👑`;
  if (combo >= 25) return `MAXIMUM HYPE x${combo}! 🚀`;
  if (combo >= 15) return `SUPER GROOVE x${combo}! ✨`;
  if (combo >= 10) return `ON FIRE x${combo}! 🔥`;
  return `COMBO x${combo}!`;
}

function spawnRadialConfetti(count = 12) {
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * (Math.PI * 2) + (Math.random() - 0.5) * 0.4;
    const distance = 80 + Math.random() * 110;
    const vx = Math.cos(angle) * distance;
    const vy = Math.sin(angle) * distance - 50; // Bias upward
    const rot = (Math.random() - 0.5) * 720;
    const color = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
    const shapes: ("rect" | "circle" | "strip")[] = ["rect", "circle", "strip"];
    const shape = shapes[Math.floor(Math.random() * shapes.length)];
    const duration = 1.4 + Math.random() * 0.6;
    const id = Math.random().toString(36).slice(2, 9);

    confettiPieces.value.push({ id, vx, vy, rot, color, shape, duration });
    setTimeout(() => {
      confettiPieces.value = confettiPieces.value.filter((c) => c.id !== id);
    }, duration * 1000);
  }

  // Cap confetti array
  if (confettiPieces.value.length > 40) {
    confettiPieces.value.splice(0, confettiPieces.value.length - 40);
  }
}

function spawnReaction(item: ReactionBroadcastItem) {
  triggerMascotReaction(item.combo, item.emoji);
  if (isCleanMode.value) return;

  const theme = getEmojiTheme(item.emoji);

  // 1. Update Per-Emoji Collaborative Room Combo state
  const existing = activeCombos.value.get(item.emoji) || {
    emoji: item.emoji,
    combo: 0,
    contributorsCount: 1,
    lastUpdatedAt: 0,
    decayProgress: 100,
  };
  existing.combo = item.combo;
  existing.contributorsCount = item.contributorsCount || 1;
  existing.lastUpdatedAt = item.timestamp || Date.now();
  existing.decayProgress = 100;
  activeCombos.value.set(item.emoji, existing);

  // 2. Play distinct emoji sound (or supernova sound if >= 300)
  if (props.allowSound) {
    reactionSoundEngine.playSound(item.emoji, item.combo);
  }

  // 3. Screen Edge Aura Pulse
  if (item.combo >= 4) {
    edgeAuraColor.value = theme.aura;
    edgeAuraActive.value = true;
    if (edgeTimer) clearTimeout(edgeTimer);
    edgeTimer = setTimeout(() => {
      edgeAuraActive.value = false;
    }, 700);
  }

  // 4. Main Floater Particle
  const id = Math.random().toString(36).slice(2, 9);
  const xOffset = (Math.random() - 0.5) * (props.compact ? 60 : 90);
  const rotation = (Math.random() - 0.5) * 36;
  const baseScale = Math.min(1.0 + (item.combo - 1) * 0.04, 1.5);
  const duration = 2.0 + Math.random() * 0.5;

  particles.value.push({
    id,
    emoji: item.emoji,
    combo: item.combo,
    xOffset,
    rotation,
    scale: baseScale,
    duration,
  });

  if (particles.value.length > 28) particles.value.shift();
  setTimeout(() => {
    particles.value = particles.value.filter((p) => p.id !== id);
  }, duration * 1000);

  // 5. Secondary Sparkle Particles (3 - 6 micro particles)
  const secCount = Math.min(3 + Math.floor(item.combo / 5), 6);
  for (let i = 0; i < secCount; i++) {
    const glyph = theme.secondary[Math.floor(Math.random() * theme.secondary.length)];
    const secId = Math.random().toString(36).slice(2, 9);
    const secDuration = 1.4 + Math.random() * 0.6;
    secondaryParticles.value.push({
      id: secId,
      glyph,
      xOffset: (Math.random() - 0.5) * 110,
      yOffset: -10 - Math.random() * 60,
      rotation: (Math.random() - 0.5) * 60,
      scale: 0.8 + Math.random() * 0.5,
      duration: secDuration,
    });
    setTimeout(() => {
      secondaryParticles.value = secondaryParticles.value.filter((s) => s.id !== secId);
    }, secDuration * 1000);
  }
  if (secondaryParticles.value.length > 40) {
    secondaryParticles.value.splice(0, secondaryParticles.value.length - 40);
  }

  // 6. SUPERNOVA CLIMAX COMBO 100 ("DUAR!")
  if (item.combo >= 100 || item.isClimax) {
    if (isSupernovaClimaxing.value) return;

    isSupernovaClimaxing.value = true;
    emit("milestone", { combo: 100, emoji: item.emoji });

    supernovaActive.value = true;
    supernovaEmoji.value = item.emoji;
    isSuperRumble.value = true;

    // Massive 85-particle fireworks shockwave
    spawnRadialConfetti(85);

    if (superRumbleTimer) clearTimeout(superRumbleTimer);
    superRumbleTimer = setTimeout(() => {
      isSuperRumble.value = false;
    }, 1000);

    if (supernovaBannerTimer) clearTimeout(supernovaBannerTimer);
    supernovaBanner.value = {
      emoji: item.emoji,
      text: `SUPERNOVA COMBO 100! 💥 BOOM!`,
    };
    supernovaBannerTimer = setTimeout(() => {
      supernovaBanner.value = null;
    }, 2800);

    if (supernovaCooldownTimer) clearTimeout(supernovaCooldownTimer);
    supernovaCooldownTimer = setTimeout(() => {
      supernovaActive.value = false;
      activeCombos.value.delete(item.emoji);
      isSupernovaClimaxing.value = false;
    }, 2800);

    return;
  }

  // 7. Radial Confetti Cannon on High Combos (combo >= 8)
  if (item.combo >= 8) {
    spawnRadialConfetti(item.combo >= 20 ? 16 : 10);
  }

  // 8. Milestone Banner & Screen Rumble (x10, x15, x20, x25...)
  if (item.isMilestone || (item.combo >= 10 && item.combo % 5 === 0)) {
    emit("milestone", { combo: item.combo, emoji: item.emoji });

    isScreenRumble.value = true;
    if (rumbleTimer) clearTimeout(rumbleTimer);
    rumbleTimer = setTimeout(() => {
      isScreenRumble.value = false;
    }, 450);

    if (milestoneTimer) clearTimeout(milestoneTimer);
    milestoneBanner.value = {
      id: Math.random().toString(36).slice(2, 9),
      emoji: item.emoji,
      combo: item.combo,
      text: getMilestoneText(item.emoji, item.combo),
    };
    milestoneTimer = setTimeout(() => {
      milestoneBanner.value = null;
    }, 2500);
  }
}

function spawnShoutout(item: ShoutoutBroadcastItem) {
  if (isCleanMode.value) return;

  const bubble: ShoutoutBubble = {
    id: item.id || Math.random().toString(36).slice(2, 9),
    nickname: item.nickname,
    role: item.role,
    text: item.text,
  };

  shoutouts.value.push(bubble);
  if (shoutouts.value.length > 4) {
    shoutouts.value.shift();
  }

  setTimeout(() => {
    shoutouts.value = shoutouts.value.filter((s) => s.id !== bubble.id);
  }, 5200);
}

function spawnChatToast(msg: ChatMessage) {
  if (isCleanMode.value) return;
  // Only real user chat messages trigger floating notifications, not activity logs
  if (msg.category !== "chat") return;

  const myId = props.currentClientId || (typeof localStorage !== "undefined" ? localStorage.getItem("jukebox_client_id") : "") || "";
  if (myId && msg.clientId === myId) return;

  const isDocHidden = typeof document !== "undefined" && document.hidden;
  if (props.allowSound && (!props.isChatOpen || isDocHidden)) {
    const myNick = typeof localStorage !== "undefined" ? (localStorage.getItem("jukebox_nickname") || "").trim().toLowerCase() : "";
    const replyNick = (msg.metadata?.replyTo?.nickname || "").trim().toLowerCase();
    const isReplyToMe = Boolean(myNick && replyNick && myNick === replyNick);
    reactionSoundEngine.playChatNotif(isReplyToMe);
  }

  // Avoid covering the chat UI with redundant floating toasts when user is already viewing Chat
  if (props.isChatOpen && !isDocHidden) return;

  const toast: ChatToast = {
    id: String(msg.id || Math.random().toString(36).slice(2, 9)),
    clientId: msg.clientId,
    nickname: msg.nickname || "Anonymous",
    role: msg.role || "member",
    text: msg.text,
    category: "chat",
    type: msg.type,
    gifPreviewUrl: msg.metadata?.gif?.previewUrl || msg.metadata?.gif?.url,
    quoteAuthor: msg.metadata?.replyTo?.nickname,
  };

  chatToasts.value.push(toast);
  if (chatToasts.value.length > 3) {
    chatToasts.value.shift();
  }

  setTimeout(() => {
    chatToasts.value = chatToasts.value.filter((t) => t.id !== toast.id);
  }, 4500);
}

function handleToastClick(toast: ChatToast) {
  chatToasts.value = chatToasts.value.filter((t) => t.id !== toast.id);
  emit("openChat");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("open-jukebox-chat"));
  }
}

function handleFirstGesture() {
  reactionSoundEngine.prime();
}

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", handleFirstGesture, { once: true, passive: true });
    window.addEventListener("keydown", handleFirstGesture, { once: true, passive: true });
  }
  // Decay progress timer loop per active emoji combo
  decayInterval = setInterval(() => {
    const now = Date.now();
    for (const [emoji, item] of activeCombos.value.entries()) {
      const decayWindow = getDecayWindow(item.combo);
      const elapsed = now - item.lastUpdatedAt;
      const pct = Math.max(0, 100 - (elapsed / decayWindow) * 100);
      item.decayProgress = pct;
      if (elapsed > decayWindow + 150) {
        activeCombos.value.delete(emoji);
      }
    }
  }, 40);

  unsubscribeReaction = jukeboxClient.onReaction((item) => {
    spawnReaction(item);
  });

  unsubscribeShoutout = jukeboxClient.onShoutout((item) => {
    spawnShoutout(item);
  });

  unsubscribeChat = jukeboxClient.onChat((msg) => {
    spawnChatToast(msg);
  });

  unsubscribeComboReset = jukeboxClient.onComboReset((_lastCombo, emoji) => {
    if (emoji) {
      activeCombos.value.delete(emoji);
      if (supernovaEmoji.value === emoji) {
        isSupernovaClimaxing.value = false;
      }
    } else {
      activeCombos.value.clear();
      isSupernovaClimaxing.value = false;
    }
  });
});

onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("pointerdown", handleFirstGesture);
    window.removeEventListener("keydown", handleFirstGesture);
  }
  if (unsubscribeReaction) unsubscribeReaction();
  if (unsubscribeShoutout) unsubscribeShoutout();
  if (unsubscribeChat) unsubscribeChat();
  if (unsubscribeComboReset) unsubscribeComboReset();
  if (milestoneTimer) clearTimeout(milestoneTimer);
  if (edgeTimer) clearTimeout(edgeTimer);
  if (rumbleTimer) clearTimeout(rumbleTimer);
  if (superRumbleTimer) clearTimeout(superRumbleTimer);
  if (supernovaBannerTimer) clearTimeout(supernovaBannerTimer);
  if (supernovaCooldownTimer) clearTimeout(supernovaCooldownTimer);
  if (decayInterval) clearInterval(decayInterval);
});
</script>

<template>
  <div class="reaction-system-root">
    <!-- 1. Progressive Ambient Bloom Layer with Smooth Cooldown Fade (Anti-Instant Cut) -->
    <transition name="bloom-cooldown">
      <div
        v-if="!isCleanMode && roomCombo >= 2"
        class="combo-ambient-bloom fixed inset-0 pointer-events-none z-30"
        :style="ambientBloomStyle"
      ></div>
    </transition>

    <!-- 2. Full-Screen Edge Neon Aura Vignette (Flashes in rhythm on combo hits) -->
    <transition name="aura-fade">
      <div
        v-if="edgeAuraActive && !isCleanMode"
        class="screen-edge-aura fixed inset-0 pointer-events-none z-40"
        :style="{ '--aura-color': edgeAuraColor }"
      ></div>
    </transition>

    <!-- 3. Supernova Climax Flash & Shockwave Stage (Combo 100 DUAR) -->
    <transition name="supernova-fade">
      <div
        v-if="supernovaActive && !isCleanMode"
        class="supernova-screen-climax fixed inset-0 pointer-events-none z-45 flex items-center justify-center overflow-hidden"
      >
        <div class="supernova-flash-layer absolute inset-0"></div>
        <div class="supernova-shockwave-ring-1 absolute"></div>
        <div class="supernova-shockwave-ring-2 absolute"></div>
        <div class="supernova-shockwave-ring-3 absolute"></div>
        <div class="supernova-starburst absolute"></div>
      </div>
    </transition>

    <!-- 4. Supernova Combo 300 Grand Celebration Banner -->
    <transition name="supernova-banner">
      <div
        v-if="supernovaBanner && !isCleanMode"
        class="supernova-banner-container fixed inset-x-0 top-1/4 z-50 pointer-events-none flex justify-center px-4"
      >
        <div class="supernova-banner px-6 sm:px-10 py-5 sm:py-6 rounded-2xl bg-[#11141d]/95 border border-[#d4ff00]/80 backdrop-blur-2xl shadow-[0_0_60px_rgba(212,255,0,0.35)] flex flex-col items-center text-center gap-2 animate-bounce">
          <div class="flex items-center gap-3">
            <span class="text-5xl sm:text-7xl animate-spin-slow select-none">{{ supernovaBanner.emoji }}</span>
            <span class="text-4xl sm:text-6xl select-none">💥</span>
            <span class="text-5xl sm:text-7xl animate-spin-slow select-none">{{ supernovaBanner.emoji }}</span>
          </div>
          <span class="text-xs sm:text-sm font-mono font-black uppercase tracking-widest text-[#d4ff00]">
            ROOM HYPE OVERLOAD!
          </span>
          <span class="text-2xl sm:text-4xl font-black text-white tracking-tight font-display">
            {{ supernovaBanner.text }}
          </span>
          <span class="text-xs font-semibold text-slate-300">
            Cooldown active... get ready for the next hype wave!
          </span>
        </div>
      </div>
    </transition>

    <!-- 5. Main Reaction Floating Overlay Stage -->
    <div
      class="reaction-overlay fixed z-50 pointer-events-none flex flex-col items-end"
      :class="[positionClass, { 'rumble-active': isScreenRumble, 'super-rumble-active': isSuperRumble }]"
    >
      <!-- Clean View Toggle Pill -->
      <div class="pointer-events-auto mb-2 opacity-60 hover:opacity-100 transition-opacity">
        <button
          type="button"
          class="w-7 h-7 rounded-lg bg-[#11141d]/90 border border-white/15 text-slate-300 hover:text-white flex items-center justify-center backdrop-blur-md shadow-md active:scale-95 transition-all cursor-pointer"
          :title="isCleanMode ? 'Show live floating reactions & hype' : 'Hide floating reactions (Clean Mode)'"
          @click="toggleCleanMode"
        >
          <UiIcon :name="isCleanMode ? 'eye-off' : 'eye'" :size="12" />
        </button>
      </div>

      <!-- Active Stream Content -->
      <div v-if="!isCleanMode" class="relative flex flex-col items-end w-full max-w-[340px]">
        <!-- A. Milestone Surge Banner -->
        <transition name="surge">
          <div
            v-if="milestoneBanner"
            class="milestone-surge pointer-events-none mb-3 px-4 py-2.5 rounded-xl bg-[#11141d]/95 border border-[#ffb800]/70 backdrop-blur-xl shadow-[0_0_32px_rgba(255,184,0,0.3)] flex items-center gap-3 animate-pulse"
          >
            <span class="text-3xl animate-bounce">{{ milestoneBanner.emoji }}</span>
            <div class="flex flex-col">
              <span class="text-[10px] font-mono font-black uppercase tracking-widest text-[#ffb800]">Office Surge Active</span>
              <span class="text-xs sm:text-sm font-black text-white tracking-tight">
                {{ milestoneBanner.text }}
              </span>
            </div>
          </div>
        </transition>

        <!-- B. Collaborative Room Combo HUD (Visible when combo >= 2) -->
        <transition name="hud-pop">
          <div
            v-if="roomCombo >= 2"
            class="room-combo-hud pointer-events-none mb-3 px-3.5 py-2.5 rounded-xl bg-[#11141d]/95 border-2 border-[#d4ff00] shadow-[4px_4px_0px_#000] flex flex-col gap-1 w-full max-w-[260px]"
            :class="currentTier.glow"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-xl animate-spin-slow">{{ activeEmoji }}</span>
                <span class="font-display text-[11px] font-bold uppercase tracking-wider" :class="currentTier.color">
                  {{ currentTier.label }}
                </span>
              </div>
              <span class="font-display text-lg font-bold text-[#d4ff00] tracking-tight tabular-nums">
                x{{ roomCombo }}
              </span>
            </div>

            <div v-if="contributorsCount > 1" class="flex items-center gap-1 text-[10px] text-[#00f0ff] font-bold">
              <span>{{ contributorsCount }} people hyping!</span>
            </div>

            <div
              v-if="otherActiveCombos.length > 0"
              class="flex flex-wrap items-center gap-1 pt-1 border-t border-white/10 text-[10px] text-[#9ba3b8]"
            >
              <span class="font-bold">Also trending:</span>
              <span
                v-for="c in otherActiveCombos"
                :key="c.emoji"
                class="px-1.5 py-0.5 rounded bg-[#161a25] font-mono font-bold text-white flex items-center gap-0.5"
              >
                <span>{{ c.emoji }}</span>
                <span>x{{ c.combo }}</span>
              </span>
            </div>

            <div class="w-full h-1.5 bg-[#090b10] rounded-full overflow-hidden mt-0.5">
              <div
                class="h-full bg-gradient-to-r from-[#d4ff00] to-[#00f0ff] transition-all duration-75 ease-linear rounded-full"
                :style="{ width: `${decayProgress}%` }"
              ></div>
            </div>
          </div>
        </transition>

        <!-- C. Ephemeral Danmaku Shoutout Cards Stack -->
        <div class="shoutout-stack flex flex-col-reverse items-end gap-2 w-full">
          <transition-group name="danmaku">
            <div
              v-for="item in shoutouts"
              :key="item.id"
              class="shoutout-card pointer-events-auto max-w-[270px] sm:max-w-[320px] rounded-xl p-2.5 sm:p-3 bg-[#11141d]/95 border border-white/20 shadow-[4px_4px_0px_#000] flex flex-col gap-1 transition-all"
            >
              <div class="flex items-center gap-1.5 min-w-0">
                <span
                  class="px-1.5 py-0.5 rounded text-[9px] font-display font-bold uppercase tracking-wider border shrink-0"
                  :class="{
                    'bg-[#ffb800]/20 text-[#ffb800] border-[#ffb800]/40': item.role === 'host',
                    'bg-[#00f0ff]/20 text-[#00f0ff] border-[#00f0ff]/40': item.role === 'dj',
                    'bg-[#d4ff00]/20 text-[#d4ff00] border-[#d4ff00]/40': item.role === 'vip',
                    'bg-[#161a25] text-[#9ba3b8] border-white/20': item.role === 'member' || item.role === 'listener',
                  }"
                >
                  {{ item.role }}
                </span>
                <span class="text-xs font-bold text-white truncate">{{ item.nickname }}</span>
                <span class="text-[10px] text-[#6c748a] ml-auto shrink-0">just now</span>
              </div>
              <p class="text-xs sm:text-[13px] text-[#f4f6fb] font-medium leading-snug break-words">
                {{ item.text }}
              </p>
            </div>
          </transition-group>
        </div>

        <!-- D. Spawner Stage: Main Emojis, Secondary Sparkles, and Radial Confetti -->
        <div class="particle-spawner-stage absolute bottom-0 right-3 pointer-events-none w-10 h-10 overflow-visible">
          <!-- 1. Radial Confetti Pieces -->
          <div
            v-for="c in confettiPieces"
            :key="c.id"
            class="confetti-item absolute"
            :style="{
              '--vx': `${c.vx}px`,
              '--vy': `${c.vy}px`,
              '--rot': `${c.rot}deg`,
              '--color': c.color,
              '--duration': `${c.duration}s`,
            }"
          >
            <div
              v-if="c.shape === 'rect'"
              class="w-2.5 h-1.5 rounded-[1px]"
              :style="{ backgroundColor: c.color }"
            ></div>
            <div
              v-else-if="c.shape === 'circle'"
              class="w-2 h-2 rounded-full"
              :style="{ backgroundColor: c.color }"
            ></div>
            <div
              v-else
              class="w-3 h-1 rounded-full"
              :style="{ backgroundColor: c.color }"
            ></div>
          </div>

          <!-- 2. Secondary Sparkle Particles -->
          <div
            v-for="s in secondaryParticles"
            :key="s.id"
            class="secondary-particle absolute"
            :style="{
              '--x': `${s.xOffset}px`,
              '--y': `${s.yOffset}px`,
              '--rot': `${s.rotation}deg`,
              '--scale': `${s.scale}`,
              '--duration': `${s.duration}s`,
            }"
          >
            <span class="select-none text-base">{{ s.glyph }}</span>
          </div>

          <!-- 3. Primary Emoji Particle with Combo Badge -->
          <div
            v-for="p in particles"
            :key="p.id"
            class="reaction-particle absolute"
            :style="{
              '--drift-x': `${p.xOffset}px`,
              '--rotation': `${p.rotation}deg`,
              '--scale': `${p.scale}`,
              '--duration': `${p.duration}s`,
            }"
          >
            <span class="emoji-glyph select-none">{{ p.emoji }}</span>
            <span
              v-if="p.combo > 1"
              class="combo-badge absolute -top-2.5 -right-3 text-[10px] font-black px-1.5 py-0.2 rounded-full bg-gradient-to-r from-amber-500 via-rose-500 to-pink-500 text-white shadow-md animate-pulse"
            >
              x{{ p.combo }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- 6. Urban Anime Floating Chat & Activity Toasts -->
    <div
      v-if="!isCleanMode && chatToasts.length > 0"
      class="chat-toasts-container fixed top-14 sm:top-18 right-3 sm:right-6 z-50 pointer-events-none flex flex-col gap-2.5 max-w-[320px] sm:max-w-[380px] w-full"
    >
      <transition-group name="toast-slide">
        <div
          v-for="toast in chatToasts"
          :key="toast.id"
          class="chat-toast-card pointer-events-auto cursor-pointer p-3 rounded-xl border-2 transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] select-none bg-[#11141d] border-[#00f0ff] shadow-[4px_4px_0px_#000]"
          @click="handleToastClick(toast)"
        >
          <div class="flex flex-col gap-1.5">
            <!-- Header: Category + Role + Nickname -->
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span
                  class="px-1.5 py-0.5 rounded text-[9px] font-display font-bold uppercase tracking-wider border shrink-0 bg-[#00f0ff] text-[#090b10] border-white"
                >
                  CHAT
                </span>
                <span class="text-xs font-bold text-white truncate">{{ toast.nickname }}</span>
              </div>
              <span class="text-[10px] font-mono font-bold text-[#d4ff00] uppercase tracking-wider shrink-0 flex items-center gap-0.5">
                <span>OPEN</span>
                <span>→</span>
              </span>
            </div>

            <!-- Toast Body -->
            <div v-if="toast.quoteAuthor" class="text-[10px] font-mono text-[#00f0ff] truncate flex items-center gap-1">
              <span>↩ Replying to {{ toast.quoteAuthor }}</span>
            </div>

            <div class="flex items-center gap-2">
              <img
                v-if="toast.gifPreviewUrl"
                :src="toast.gifPreviewUrl"
                alt="GIF"
                class="w-10 h-10 rounded object-cover border border-white/20 shrink-0 bg-black/40"
              />
              <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                <span
                  v-if="toast.gifPreviewUrl"
                  class="inline-block w-fit px-1 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-mono font-bold text-[9px] leading-none"
                >
                  GIF
                </span>
                <p v-if="toast.text" class="text-xs sm:text-[13px] text-[#f4f6fb] font-medium leading-snug line-clamp-2 break-words">
                  {{ toast.text }}
                </p>
                <p v-else-if="toast.gifPreviewUrl" class="text-xs text-[#9ba3b8] font-mono">
                  Sent a GIF
                </p>
              </div>
            </div>
          </div>
        </div>
      </transition-group>
    </div>
  </div>
</template>

<style scoped>
/* Full-Screen Edge Neon Aura Pulse */
.screen-edge-aura {
  box-shadow: inset 0 0 80px 20px var(--aura-color, rgba(245, 158, 11, 0.45));
  animation: auraPulse 650ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
}

@keyframes auraPulse {
  0% {
    opacity: 0;
  }
  20% {
    opacity: 0.95;
  }
  100% {
    opacity: 0;
  }
}

.aura-fade-enter-active,
.aura-fade-leave-active {
  transition: opacity 200ms ease;
}

/* Subtle Screen Rumble on Milestone */
.rumble-active {
  animation: screenRumble 350ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
}

@keyframes screenRumble {
  10%, 90% { transform: translate3d(-1px, 0, 0); }
  20%, 80% { transform: translate3d(2px, 0, 0); }
  30%, 50%, 70% { transform: translate3d(-2px, 0, 0); }
  40%, 60% { transform: translate3d(2px, 0, 0); }
}

/* Primary Emoji Float Motion Physics */
.reaction-particle {
  bottom: 0;
  right: 0;
  font-size: 32px;
  line-height: 1;
  animation: floatParticle var(--duration, 2.2s) cubic-bezier(0.23, 1, 0.32, 1) forwards;
  will-change: transform, opacity;
}

@keyframes floatParticle {
  0% {
    transform: translate3d(0, 10px, 0) scale(0.85) rotate(0deg);
    opacity: 0;
  }
  12% {
    transform: translate3d(calc(var(--drift-x) * 0.2), -35px, 0) scale(var(--scale, 1.2)) rotate(var(--rotation));
    opacity: 1;
  }
  50% {
    transform: translate3d(calc(var(--drift-x) * 0.7), -140px, 0) scale(calc(var(--scale, 1) * 1.05)) rotate(calc(var(--rotation) * -0.5));
    opacity: 0.95;
  }
  100% {
    transform: translate3d(var(--drift-x), -260px, 0) scale(calc(var(--scale, 1) * 0.88)) rotate(var(--rotation));
    opacity: 0;
  }
}

/* Secondary Sparkle Particles */
.secondary-particle {
  bottom: 10px;
  right: 10px;
  animation: floatSecondary var(--duration, 1.6s) cubic-bezier(0.23, 1, 0.32, 1) forwards;
  will-change: transform, opacity;
}

@keyframes floatSecondary {
  0% {
    transform: translate3d(0, 0, 0) scale(0.6);
    opacity: 0;
  }
  20% {
    transform: translate3d(calc(var(--x) * 0.4), var(--y), 0) scale(var(--scale)) rotate(var(--rot));
    opacity: 1;
  }
  100% {
    transform: translate3d(var(--x), calc(var(--y) - 130px), 0) scale(calc(var(--scale) * 0.6)) rotate(calc(var(--rot) * 1.8));
    opacity: 0;
  }
}

/* Radial Confetti Fireworks Physics */
.confetti-item {
  bottom: 15px;
  right: 15px;
  animation: confettiBurst var(--duration, 1.6s) cubic-bezier(0.25, 1, 0.5, 1) forwards;
  will-change: transform, opacity;
}

@keyframes confettiBurst {
  0% {
    transform: translate3d(0, 0, 0) scale(0.5) rotate(0deg);
    opacity: 1;
  }
  35% {
    transform: translate3d(var(--vx), var(--vy), 0) scale(1.1) rotate(var(--rot));
    opacity: 1;
  }
  100% {
    transform: translate3d(calc(var(--vx) * 1.25), calc(var(--vy) + 160px), 0) scale(0.7) rotate(calc(var(--rot) * 2.2));
    opacity: 0;
  }
}

/* Collaborative Room Combo HUD */
.room-combo-hud {
  animation: hudBounce 220ms cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes hudBounce {
  0% {
    transform: scale(0.92);
  }
  50% {
    transform: scale(1.05);
  }
  100% {
    transform: scale(1);
  }
}

.hud-pop-enter-active {
  transition: all 220ms cubic-bezier(0.23, 1, 0.32, 1);
}
.hud-pop-leave-active {
  transition: all 250ms ease-out;
}
.hud-pop-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.9);
}
.hud-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.95);
}

/* Danmaku Chat Bubbles */
.danmaku-enter-active {
  transition: all 260ms cubic-bezier(0.23, 1, 0.32, 1);
}
.danmaku-leave-active {
  transition: all 350ms cubic-bezier(0.77, 0, 0.175, 1);
  position: absolute;
}
.danmaku-enter-from {
  opacity: 0;
  transform: translate3d(24px, 16px, 0) scale(0.92);
}
.danmaku-leave-to {
  opacity: 0;
  transform: translate3d(0, -20px, 0) scale(0.95);
}

/* Milestone Surge Banner */
.surge-enter-active {
  transition: all 280ms cubic-bezier(0.32, 0.72, 0, 1);
}
.surge-leave-active {
  transition: all 300ms ease-out;
}
.surge-enter-from {
  opacity: 0;
  transform: scale(0.9) translateY(12px);
}
.surge-leave-to {
  opacity: 0;
  transform: scale(0.95) translateY(-8px);
}

/* Progressive Ambient Bloom Layer with Smooth Cooldown Fade (Anti-Instant Cut) */
.bloom-cooldown-enter-active {
  transition: opacity 300ms ease-out;
}
.bloom-cooldown-leave-active {
  transition: opacity 1600ms cubic-bezier(0.16, 1, 0.3, 1) !important;
}
.bloom-cooldown-enter-from,
.bloom-cooldown-leave-to {
  opacity: 0 !important;
}

.combo-ambient-bloom {
  background: radial-gradient(circle at center, var(--bloom-color, rgba(245, 158, 11, 0.6)) 0%, transparent 68%),
              radial-gradient(circle at top right, var(--bloom-color, rgba(245, 158, 11, 0.45)) 0%, transparent 55%),
              radial-gradient(circle at bottom left, var(--bloom-color, rgba(245, 158, 11, 0.45)) 0%, transparent 55%);
  box-shadow: inset 0 0 var(--bloom-blur, 80px) var(--bloom-color, rgba(245, 158, 11, 0.6));
  mix-blend-mode: screen;
  filter: brightness(calc(1 + var(--bloom-exposure, 0)));
  will-change: opacity, box-shadow, filter;
}

/* Super Screen Rumble on Supernova (Combo 100) */
.super-rumble-active {
  animation: superRumble 1000ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
}

@keyframes superRumble {
  0%, 100% { transform: translate3d(0, 0, 0); }
  10%, 90% { transform: translate3d(-8px, 6px, 0) rotate(-0.8deg); }
  20%, 80% { transform: translate3d(8px, -6px, 0) rotate(0.8deg); }
  30%, 50%, 70% { transform: translate3d(-10px, -4px, 0) rotate(-1.2deg); }
  40%, 60% { transform: translate3d(10px, 4px, 0) rotate(1.2deg); }
}

/* Supernova Climax Flash & Shockwaves */
.supernova-screen-climax {
  z-index: 55;
}

.supernova-flash-layer {
  background: radial-gradient(circle at center, rgba(255, 255, 255, 1) 0%, rgba(254, 240, 138, 0.9) 35%, rgba(245, 158, 11, 0.6) 75%, transparent 100%);
  animation: flashBurst 1000ms cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
}

@keyframes flashBurst {
  0% { opacity: 0; transform: scale(0.6); }
  15% { opacity: 1; transform: scale(1.02); }
  50% { opacity: 0.85; }
  100% { opacity: 0; transform: scale(1.25); }
}

.supernova-shockwave-ring-1 {
  width: 120px;
  height: 120px;
  border-radius: 9999px;
  border: 6px solid rgba(255, 255, 255, 0.98);
  box-shadow: 0 0 60px rgba(245, 158, 11, 1), inset 0 0 40px rgba(245, 158, 11, 1);
  animation: shockwaveExpand 1400ms cubic-bezier(0.1, 0.8, 0.2, 1) forwards;
}

.supernova-shockwave-ring-2 {
  width: 120px;
  height: 120px;
  border-radius: 9999px;
  border: 4px dashed rgba(251, 191, 36, 0.9);
  box-shadow: 0 0 50px rgba(236, 72, 153, 0.8);
  animation: shockwaveExpand 1700ms 140ms cubic-bezier(0.1, 0.8, 0.2, 1) forwards;
}

.supernova-shockwave-ring-3 {
  width: 120px;
  height: 120px;
  border-radius: 9999px;
  border: 2px solid rgba(244, 63, 94, 0.8);
  box-shadow: 0 0 70px rgba(244, 63, 94, 0.8);
  animation: shockwaveExpand 2000ms 280ms cubic-bezier(0.1, 0.8, 0.2, 1) forwards;
}

.supernova-starburst {
  width: 80px;
  height: 80px;
  border-radius: 9999px;
  background: radial-gradient(circle, #ffffff 0%, #fbbf24 60%, transparent 100%);
  filter: blur(4px);
  animation: starburstPop 900ms cubic-bezier(0.15, 0.9, 0.3, 1) forwards;
}

@keyframes starburstPop {
  0% { transform: scale(0.1); opacity: 1; }
  40% { transform: scale(3.5); opacity: 0.9; }
  100% { transform: scale(8); opacity: 0; }
}

@keyframes shockwaveExpand {
  0% { transform: scale(0.1); opacity: 1; }
  60% { opacity: 0.9; }
  100% { transform: scale(38); opacity: 0; }
}

.supernova-fade-enter-active,
.supernova-fade-leave-active {
  transition: opacity 400ms ease;
}
.supernova-fade-enter-from,
.supernova-fade-leave-to {
  opacity: 0;
}

/* Supernova Banner Transitions */
.supernova-banner-enter-active {
  transition: all 450ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
.supernova-banner-leave-active {
  transition: all 550ms cubic-bezier(0.16, 1, 0.3, 1);
}
.supernova-banner-enter-from {
  opacity: 0;
  transform: scale(0.55) translateY(-50px);
}
.supernova-banner-leave-to {
  opacity: 0;
  transform: scale(0.85) translateY(40px);
}

/* Urban Anime Chat Toast Transitions */
.toast-slide-enter-active {
  transition: all 260ms cubic-bezier(0.16, 1, 0.3, 1);
}
.toast-slide-leave-active {
  transition: all 220ms cubic-bezier(0.4, 0, 1, 1);
}
.toast-slide-enter-from {
  opacity: 0;
  transform: translateX(48px);
}
.toast-slide-leave-to {
  opacity: 0;
  transform: translateX(36px) scale(0.95);
}
</style>
