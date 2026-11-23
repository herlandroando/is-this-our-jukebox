<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { getStreamUrl } from "../../shared/api.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import type { LyricBombPlayer, LyricBombPodiumEntry, LyricBombSegment } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";
import JukeChanMini from "../mascot/JukeChanMini.vue";
import LyricBombSongPickerModal from "./LyricBombSongPickerModal.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

const lbState = computed(() => jukeboxClient.lyricBombState.value);
const myClientId = computed(() => jukeboxClient.clientId.value);
const myPlayer = computed<LyricBombPlayer | undefined>(() => {
  if (!lbState.value || !myClientId.value) return undefined;
  return lbState.value.players[myClientId.value];
});
const isHost = computed(() =>
  Boolean(
    jukeboxClient.isAdmin.value ||
      myPlayer.value?.isHost ||
      (myClientId.value && lbState.value?.hostClientId === myClientId.value)
  )
);
const isHostPlaying = computed(() => Boolean(lbState.value?.isHostPlaying ?? true));

// Konfirmasi Sumber Suara: 'host' (Speaker Host) vs 'self' (Speaker Sendiri di HP)
const speakerChoice = ref<"host" | "self" | null>(null);
const showSpeakerPrompt = ref(false);
const isHeadsetEnabled = computed(() => speakerChoice.value === "self");
const shouldPlayAudio = computed(() => isHost.value || isHeadsetEnabled.value);

// Audio & Autoplay state
const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
const isAutoplayBlocked = ref(false);
const isAudioBuffering = ref(false);
const currentLoadedVideoId = ref<string | null>(null);
const currentAudioTime = ref(0);

const isSongPickerOpen = ref(false);
const audioEl = ref<HTMLAudioElement | null>(null);
const userOffsetSec = ref(0);

// Wrong-tap visual feedback state
const isShakingWrong = ref(false);
const wrongTapChipId = ref<string | null>(null);
const showWrongPenaltyBanner = ref(false);
let wrongTapTimer: ReturnType<typeof setTimeout> | null = null;

// Kaboom Explosion FX state
const isKaboomExploding = ref(false);
let kaboomTimer: ReturnType<typeof setTimeout> | null = null;

function triggerKaboom() {
  personaAudio.playKaboom();
  isKaboomExploding.value = true;
  if ("vibrate" in navigator) {
    try {
      navigator.vibrate([80, 40, 140, 50, 320]);
    } catch {}
  }
  if (kaboomTimer) clearTimeout(kaboomTimer);
  kaboomTimer = setTimeout(() => {
    isKaboomExploding.value = false;
  }, 950);
}

// Buka kunci autoplay peramban dengan gestur interaksi pengguna
function primeAudio() {
  personaAudio.prime();
  if (audioEl.value && audioEl.value.paused && (!audioEl.value.src || audioEl.value.src.startsWith("data:"))) {
    audioEl.value.src = SILENT_WAV;
    audioEl.value.play().catch((e) => console.warn("[LyricBomb] primeAudio note:", e));
  }
}

function unblockAudio() {
  personaAudio.playCursor();
  if (audioEl.value) {
    isAutoplayBlocked.value = false;
    audioEl.value.play().catch((err) => {
      console.warn("[LyricBomb] Unblock audio failed:", err);
    });
  }
}

function setSpeakerChoice(choice: "host" | "self") {
  personaAudio.playCursor();
  speakerChoice.value = choice;
  try {
    localStorage.setItem("lyricbomb_speaker_choice", choice);
  } catch {}
  showSpeakerPrompt.value = false;
  jukeboxClient.setLyricBombAudioMode(choice);

  if (choice === "self") {
    primeAudio();
    if (lbState.value?.status === "playing" && lbState.value?.currentSong && currentSegment.value) {
      setupSegmentAudio(lbState.value.currentSegmentIndex);
    }
  } else {
    if (!isHost.value && audioEl.value) {
      audioEl.value.pause();
      isAutoplayBlocked.value = false;
    }
  }
}

function toggleSpeakerChoice() {
  const nextChoice = isHeadsetEnabled.value ? "host" : "self";
  setSpeakerChoice(nextChoice);
}

// Watch for song change to load stored offset
watch(
  () => lbState.value?.currentSong?.videoId,
  (vid) => {
    if (vid) {
      const stored = localStorage.getItem(`lyricbomb_offset_${vid}`);
      userOffsetSec.value = stored ? parseFloat(stored) || 0 : 0;
    } else {
      userOffsetSec.value = 0;
    }
  },
  { immediate: true }
);

function adjustOffset(delta: number) {
  userOffsetSec.value = Math.round((userOffsetSec.value + delta) * 100) / 100;
  if (lbState.value?.currentSong?.videoId) {
    localStorage.setItem(`lyricbomb_offset_${lbState.value.currentSong.videoId}`, String(userOffsetSec.value));
  }
  if (audioEl.value && !audioEl.value.paused) {
    audioEl.value.currentTime = Math.max(0, audioEl.value.currentTime + delta);
  }
  personaAudio.playCursor();
}

function resetOffset() {
  userOffsetSec.value = 0;
  if (lbState.value?.currentSong?.videoId) {
    localStorage.removeItem(`lyricbomb_offset_${lbState.value.currentSong.videoId}`);
  }
  personaAudio.playCursor();
}

const isMyTurn = computed(() => {
  return Boolean(myClientId.value && lbState.value?.activePlayerId === myClientId.value);
});

const isPicker = computed(() => {
  return Boolean(myClientId.value && lbState.value?.pickerPlayerId === myClientId.value);
});

const currentSegment = computed<LyricBombSegment | undefined>(() => {
  if (!lbState.value?.currentSong) return undefined;
  return lbState.value.currentSong.segments[lbState.value.currentSegmentIndex];
});

const playerList = computed(() => {
  if (!lbState.value) return [];
  return Object.values(lbState.value.players);
});

const alivePlayers = computed(() => {
  return playerList.value.filter((p) => !p.isEliminated && p.hp > 0);
});

const turnOrderPlayers = computed<LyricBombPlayer[]>(() => {
  if (!lbState.value) return [];
  const order = lbState.value.playerTurnOrder || [];
  if (order.length > 0) {
    const mapped = order
      .map((id) => lbState.value?.players[id])
      .filter((p): p is LyricBombPlayer => Boolean(p && !p.isEliminated && p.hp > 0));
    if (mapped.length > 0) return mapped;
  }
  return alivePlayers.value;
});

const nextTurnPlayer = computed<LyricBombPlayer | undefined>(() => {
  const list = turnOrderPlayers.value;
  if (list.length <= 1 || !lbState.value?.activePlayerId) return undefined;
  const idx = list.findIndex((p) => p.id === lbState.value?.activePlayerId);
  if (idx < 0) return list[0];
  return list[(idx + 1) % list.length];
});

const activePlayer = computed(() => {
  if (!lbState.value?.activePlayerId) return undefined;
  return lbState.value.players[lbState.value.activePlayerId];
});

const explodedPlayer = computed(() => {
  if (!lbState.value) return undefined;
  const targetId = lbState.value.lastExplodedPlayerId || lbState.value.activePlayerId;
  if (!targetId) return undefined;
  return lbState.value.players[targetId];
});

const pickerPlayer = computed(() => {
  if (!lbState.value?.pickerPlayerId) return undefined;
  return lbState.value.players[lbState.value.pickerPlayerId];
});

const podiumList = computed<LyricBombPodiumEntry[]>(() => {
  if (lbState.value?.podium && lbState.value.podium.length > 0) {
    return lbState.value.podium;
  }
  return [...playerList.value]
    .sort((a, b) => b.score - a.score || b.defusalCount - a.defusalCount)
    .map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      nickname: p.nickname,
      score: p.score || 0,
      hp: p.hp,
      isEliminated: p.isEliminated,
      defusalCount: p.defusalCount,
      maxStreak: p.maxStreak || 0,
      explosionsTaken: p.explosionsTaken,
    }));
});

const bombFusePercent = computed(() => {
  if (!lbState.value) return 100;
  const maxDur = Math.max(1, lbState.value.turnBombDuration || lbState.value.startingBombDuration || 18);
  return Math.min(100, Math.max(0, Math.round((lbState.value.currentBombTimeLeft / maxDur) * 100)));
});

const isCriticalTime = computed(() => {
  return lbState.value?.status === "defusing" && (lbState.value?.currentBombTimeLeft ?? 99) <= 5;
});

const canUseHint = computed(() => {
  return (
    isMyTurn.value &&
    lbState.value?.status === "defusing" &&
    (lbState.value?.currentBombTimeLeft ?? 0) > 3
  );
});

const isActiveSongPhase = computed(() => {
  const status = lbState.value?.status;
  return (
    status === "playing" ||
    status === "defusing" ||
    status === "line_success" ||
    status === "song_loading"
  );
});

const audioIssueReports = computed(() => {
  return lbState.value?.audioIssueReports || [];
});

const hasReportedAudioIssue = computed(() => {
  if (!myClientId.value) return false;
  return audioIssueReports.value.some((r) => r.playerId === myClientId.value);
});

// Active lead-in line index for live karaoke highlight
const activeLeadInIndex = computed(() => {
  const seg = currentSegment.value;
  if (!seg || !seg.leadInLines || seg.leadInLines.length === 0) return -1;
  let activeIdx = 0;
  for (let i = 0; i < seg.leadInLines.length; i++) {
    if (currentAudioTime.value >= seg.leadInLines[i].time - 0.25) {
      activeIdx = i;
    }
  }
  return activeIdx;
});

// Reactive Juke-chan Navigator Commentary
const navigatorSpeech = computed(() => {
  const state = lbState.value;
  if (!state) return "Lyric Bomb is ready! Gather everyone in the lobby!";

  switch (state.status) {
    case "lobby":
      if (!myPlayer.value && isHost.value && !isHostPlaying.value) {
        return "Room screen mode is active! Waiting for everyone to ready up before lighting the fuse!";
      }
      if (myPlayer.value?.isReady) {
        return "You're locked in! Waiting for the Host to light the first fuse!";
      }
      return "Buckle up! Hit READY to join the Lyric Bomb pass-the-bomb frenzy!";
    case "picking_song":
      if (isPicker.value) {
        return "Your turn to pick a track! Choose from the Room Playlist, search a song, or hit Surprise Me!";
      }
      return `Waiting for ${pickerPlayer.value?.nickname || "your teammate"} to pick the next track...`;
    case "song_loading":
      return "Verifying synced lyrics and arming the bomb fuse...";
    case "playing":
      if (isMyTurn.value) {
        return "You're holding the bomb! Listen closely to the lyrics before the music cuts out!";
      }
      return `Listen up! ${activePlayer.value?.nickname || "The bomb holder"} is about to finish the next lyric line!`;
    case "defusing":
      if (showWrongPenaltyBanner.value) {
        return "WATCH OUT!! Wrong word order costs -2 seconds! Stay cool and try again!";
      }
      if (isMyTurn.value) {
        if (isCriticalTime.value) {
          return `CRITICAL (${state.currentBombTimeLeft}s)!! Tap the next words fast or use a HINT before it blows!`;
        }
        return "The beat stopped! Tap the words below in the exact lyric order!";
      }
      if (nextTurnPlayer.value?.id === myClientId.value) {
        return `Heads up! Once ${activePlayer.value?.nickname} defuses it, the bomb is coming straight to you!`;
      }
      return `${activePlayer.value?.nickname} is defusing the bomb right now — don't let it blow!`;
    case "line_success":
      if (state.lastLifeGained) {
        return `DEFUSED!! 3x STREAK (+1 HEART RESTORED) & +${state.lastPointsEarned || 300} pts! Passing the bomb!`;
      }
      return `DEFUSED!! Spot-on lyric (+${state.lastPointsEarned || 300} pts)! Bomb passed to the next player!`;
    case "exploded":
      return `KABOOOM!! The bomb went off in ${explodedPlayer.value?.nickname}'s hands! -1 Heart!`;
    case "song_survived":
      return "INCREDIBLE!! Every segment defused! All surviving players earn a +1,000 pt Survival Bonus!";
    case "game_over":
      if (state.winnerPlayerId && state.players[state.winnerPlayerId]) {
        return `MATCH COMPLETE!! Congrats to ${state.players[state.winnerPlayerId].nickname} — last survivor standing!`;
      }
      return "Game over! Check the final standings and hit Play Again for a rematch!";
    default:
      return "Lyric Bomb standing by!";
  }
});

// Client-side timeupdate gate so vocals NEVER leak past stopTime or resumeEndTime
function handleAudioTimeUpdate() {
  if (!audioEl.value || !currentSegment.value) return;
  const rawTime = audioEl.value.currentTime;
  const effectiveSongTime = rawTime - userOffsetSec.value;
  currentAudioTime.value = effectiveSongTime;

  const status = lbState.value?.status;
  if (status === "playing") {
    const cutoff = currentSegment.value.stopTime + userOffsetSec.value;
    if (rawTime >= cutoff && !audioEl.value.paused) {
      audioEl.value.pause();
    }
  } else if (status === "line_success") {
    const rewardEnd = currentSegment.value.resumeEndTime + userOffsetSec.value;
    if (rawTime >= rewardEnd && !audioEl.value.paused) {
      audioEl.value.pause();
    }
  }
}

function setupSegmentAudio(segIdx: number) {
  if (!shouldPlayAudio.value || !audioEl.value || !lbState.value?.currentSong || !currentSegment.value) return;

  const song = lbState.value.currentSong;
  const segment = currentSegment.value;
  const streamUrl = getStreamUrl(song.videoId, "yt");
  const isNewSong = currentLoadedVideoId.value !== song.videoId;

  isAudioBuffering.value = !lbState.value.isAudioReady;

  if (isNewSong) {
    currentLoadedVideoId.value = song.videoId;
    audioEl.value.src = streamUrl;
  }

  const targetTime = Math.max(0, segment.leadInStartTime + userOffsetSec.value);
  currentAudioTime.value = segment.leadInStartTime;

  const onCanPlay = () => {
    if (!audioEl.value || lbState.value?.status !== "playing") return;
    try {
      if (Math.abs(audioEl.value.currentTime - targetTime) > 0.25) {
        audioEl.value.currentTime = targetTime;
      }
    } catch (e) {
      console.warn("[LyricBomb] Seek error:", e);
    }

    // Mengirim sinyal audioReady ke backend
    jukeboxClient.signalLyricBombAudioReady(segIdx);

    // Jika backend mengabarkan isAudioReady telah terpenuhi, jalankan pemutaran
    if (lbState.value?.isAudioReady && audioEl.value.paused) {
      startAudiblePlayback();
    }
  };

  if (isNewSong || audioEl.value.readyState < 2) {
    audioEl.value.addEventListener("canplay", onCanPlay, { once: true });
    audioEl.value.load();
  } else {
    onCanPlay();
  }
}

function startAudiblePlayback() {
  if (!audioEl.value || !shouldPlayAudio.value) return;
  isAudioBuffering.value = false;
  const segment = currentSegment.value;
  if (segment) {
    const targetTime = Math.max(0, segment.leadInStartTime + userOffsetSec.value);
    try {
      if (Math.abs(audioEl.value.currentTime - targetTime) > 0.45) {
        audioEl.value.currentTime = targetTime;
      }
    } catch {}
  }

  const playPromise = audioEl.value.play();
  if (playPromise) {
    playPromise
      .then(() => {
        isAutoplayBlocked.value = false;
      })
      .catch((err) => {
        console.warn("[LyricBomb] Autoplay prevented, butuh interaksi:", err);
        isAutoplayBlocked.value = true;
      });
  }
}

// Watch jika server mengonfirmasi audioReady pada segmen aktif
watch(
  () => lbState.value?.isAudioReady,
  (ready) => {
    if (ready && lbState.value?.status === "playing" && shouldPlayAudio.value) {
      startAudiblePlayback();
    }
  }
);

// Watch both status AND currentSegmentIndex so consecutive segments always re-arm audio
watch(
  [() => lbState.value?.status, () => lbState.value?.currentSegmentIndex],
  ([newStatus, newSegIdx], [oldStatus, oldSegIdx]) => {
    if (newStatus === "playing") {
      if (
        (newStatus !== oldStatus || newSegIdx !== oldSegIdx) &&
        shouldPlayAudio.value &&
        lbState.value?.currentSong &&
        currentSegment.value &&
        typeof newSegIdx === "number"
      ) {
        setupSegmentAudio(newSegIdx);
      }
    } else if (newStatus === "defusing" && oldStatus !== "defusing") {
      if (audioEl.value) {
        audioEl.value.pause();
      }
      isAudioBuffering.value = false;
      personaAudio.playReady(); // Alert chime
      if (isMyTurn.value && "vibrate" in navigator) {
        try {
          navigator.vibrate([150, 100, 150]);
        } catch {}
      }
    } else if (newStatus === "line_success" && oldStatus !== "line_success") {
      // Audio reward: Play the target line vocal that was just solved!
      if (shouldPlayAudio.value && audioEl.value && currentSegment.value) {
        try {
          audioEl.value.currentTime = Math.max(0, currentSegment.value.resumeStartTime + userOffsetSec.value);
          audioEl.value.play().catch((err) => console.warn("[LyricBomb] Reward audio play prevented:", err));
        } catch {}
      }
      personaAudio.playCriticalHit();
    } else if (newStatus === "exploded" && oldStatus !== "exploded") {
      if (audioEl.value) {
        audioEl.value.pause();
      }
      triggerKaboom();
    } else if (newStatus === "song_survived" && oldStatus !== "song_survived") {
      if (audioEl.value) {
        audioEl.value.pause();
      }
      personaAudio.playAllOutAttack();
    } else if (newStatus === "picking_song" && oldStatus !== "picking_song") {
      if (audioEl.value) {
        audioEl.value.pause();
      }
      if (isPicker.value) {
        personaAudio.playReady();
      }
    } else if (newStatus === "idle" || newStatus === "game_over") {
      if (audioEl.value) {
        audioEl.value.pause();
        isAutoplayBlocked.value = false;
      }
      if (newStatus === "game_over" && oldStatus !== "game_over") {
        personaAudio.playAllOutAttack();
      }
    }
  }
);

// Ticking SFX during bomb countdown
watch(
  () => lbState.value?.currentBombTimeLeft,
  (timeLeft, prevTime) => {
    if (
      lbState.value?.status === "defusing" &&
      typeof timeLeft === "number" &&
      typeof prevTime === "number" &&
      timeLeft < prevTime &&
      timeLeft > 0
    ) {
      if (timeLeft <= 6 || isMyTurn.value) {
        personaAudio.playTick(timeLeft <= 3);
      }
    }
  }
);

// Watch wrong-tap events to trigger red shake & penalty banner
watch(
  () => lbState.value?.lastWrongTap?.timestamp,
  (ts) => {
    if (!ts || !lbState.value?.lastWrongTap) return;
    const wt = lbState.value.lastWrongTap;
    wrongTapChipId.value = wt.chipId;
    isShakingWrong.value = true;
    showWrongPenaltyBanner.value = true;
    personaAudio.playMiss();

    if (wrongTapTimer) clearTimeout(wrongTapTimer);
    wrongTapTimer = setTimeout(() => {
      isShakingWrong.value = false;
      wrongTapChipId.value = null;
      showWrongPenaltyBanner.value = false;
    }, 900);
  }
);

// Watch player audio issue reports so Host hears an alert sound
watch(
  () => lbState.value?.audioIssueReports?.length || 0,
  (newCount, oldCount) => {
    if (isHost.value && newCount > (oldCount || 0)) {
      personaAudio.playMiss();
    }
  }
);

function handleReportAudioIssue() {
  if (isHost.value || hasReportedAudioIssue.value) return;
  jukeboxClient.reportLyricBombAudioIssue();
  personaAudio.playCursor();
}

function handleSkipSongByHost() {
  if (!isHost.value) return;
  if (audioEl.value) {
    audioEl.value.pause();
  }
  jukeboxClient.skipLyricBombSong();
  personaAudio.playSelect();
}

function handleToggleReady() {
  if (!myPlayer.value) return;
  primeAudio();
  jukeboxClient.setLyricBombReady(!myPlayer.value.isReady);
  personaAudio.playCursor();
}

function handleJoinFromModal() {
  primeAudio();
  jukeboxClient.joinLyricBomb();
  personaAudio.playSelect();
}

function handleToggleHostPlaying() {
  primeAudio();
  jukeboxClient.setLyricBombHostPlaying(!isHostPlaying.value);
  personaAudio.playCursor();
}

const startingDurationPresets = [15, 18, 22, 28];

function handleSelectStartingDuration(dur: number) {
  if (!isHost.value) return;
  jukeboxClient.setLyricBombStartingDuration(dur);
  personaAudio.playSelect();
}

function handleAdjustStartingDuration(delta: number) {
  if (!isHost.value) return;
  const current = lbState.value?.startingBombDuration ?? 18;
  const next = Math.max(10, Math.min(40, current + delta));
  jukeboxClient.setLyricBombStartingDuration(next);
  personaAudio.playCursor();
}

function handleStartGame() {
  primeAudio();
  jukeboxClient.startLyricBomb();
  personaAudio.playSelect();
}

function handleSelectSong(song: any) {
  primeAudio();
  isSongPickerOpen.value = false;
  jukeboxClient.selectLyricBombSong(song);
  personaAudio.playSelect();
}

function handleRandomSong() {
  primeAudio();
  isSongPickerOpen.value = false;
  jukeboxClient.pickRandomLyricBombSong();
  personaAudio.playSelect();
}

function handleTapWord(chipId: string) {
  if (!isMyTurn.value || lbState.value?.status !== "defusing") return;
  jukeboxClient.tapLyricBombWord(chipId);
  personaAudio.playSelect();
}

function handleUseHint() {
  if (!canUseHint.value) return;
  jukeboxClient.useLyricBombHint();
  personaAudio.playReady();
}

function handleResetWords() {
  if (!isMyTurn.value) return;
  jukeboxClient.resetLyricBombWords();
  personaAudio.playCursor();
}

function handleRematch() {
  primeAudio();
  jukeboxClient.rematchLyricBomb();
  personaAudio.playSelect();
}

function handleClose() {
  if (isHost.value) {
    jukeboxClient.closeLyricBomb();
  } else {
    jukeboxClient.leaveLyricBomb();
  }
  if (audioEl.value) {
    audioEl.value.pause();
    isAutoplayBlocked.value = false;
  }
  emit("close");
}

function handleKeydown(e: KeyboardEvent) {
  if (!props.isOpen) return;
  if (e.key === "Escape") {
    if (isSongPickerOpen.value) {
      isSongPickerOpen.value = false;
      return;
    }
    handleClose();
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
  const savedChoice = localStorage.getItem("lyricbomb_speaker_choice") as "host" | "self" | null;
  if (savedChoice === "self") {
    speakerChoice.value = "self";
    showSpeakerPrompt.value = false;
    jukeboxClient.setLyricBombAudioMode("self");
  } else if (savedChoice === "host") {
    speakerChoice.value = "host";
    showSpeakerPrompt.value = false;
    jukeboxClient.setLyricBombAudioMode("host");
  } else if (!isHost.value) {
    showSpeakerPrompt.value = true;
    jukeboxClient.setLyricBombAudioMode("host");
  }
});

watch(
  () => props.isOpen,
  (open) => {
    if (open && !isHost.value) {
      const saved = localStorage.getItem("lyricbomb_speaker_choice");
      if (!saved) {
        showSpeakerPrompt.value = true;
      }
    }
    if (!open && audioEl.value) {
      audioEl.value.pause();
      isAutoplayBlocked.value = false;
    }
  }
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
  if (wrongTapTimer) clearTimeout(wrongTapTimer);
  if (kaboomTimer) clearTimeout(kaboomTimer);
  if (audioEl.value) {
    audioEl.value.pause();
    audioEl.value.src = "";
  }
});
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-[#090b10]/90 backdrop-blur-md select-none"
  >
    <!-- Hidden Audio Player with precision timeupdate cutoff gating -->
    <audio
      ref="audioEl"
      class="hidden"
      preload="auto"
      @timeupdate="handleAudioTimeUpdate"
    ></audio>

    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Lyric Bomb Minigame"
      class="relative bg-[#11141d] border-y sm:border border-white/15 w-full max-w-4xl h-[100dvh] sm:h-[93vh] max-h-[100dvh] sm:max-h-[860px] flex flex-col rounded-none sm:rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden transition-all"
      :class="{
        'ring-2 ring-[#ff3366]': isMyTurn && lbState?.status === 'defusing',
        'animate-shake-wrong': isShakingWrong,
        'animate-kaboom-shake border-[#ff3366] ring-4 ring-[#ff3366]/60': isKaboomExploding,
      }"
    >
      <!-- HEADER -->
      <div class="px-3.5 py-2.5 sm:px-6 sm:py-3.5 bg-[#161a25] border-b border-white/10 flex items-center justify-between gap-2.5 shrink-0">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#ff3366]/20 border border-[#ff3366]/50 text-[#ff3366] flex items-center justify-center font-black text-lg sm:text-xl shrink-0">
            💣
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h1 class="text-sm sm:text-xl font-black uppercase tracking-wider text-white truncate font-display">
                LYRIC BOMB
              </h1>
              <span class="px-2 py-0.5 rounded bg-[#ff3366] text-white text-[10px] font-mono font-black uppercase tracking-wider shrink-0">
                R{{ lbState?.roundNumber || 1 }}
              </span>
            </div>
            <p class="text-[10px] sm:text-[11px] font-mono text-[#00f0ff] truncate">
              {{ lbState?.status === 'lobby' ? 'GAME LOBBY' : 'TIMED LYRIC SURVIVAL' }}
            </p>
          </div>
        </div>

        <!-- Quick Sync Calibration, Speaker Switcher, Audio Feedback & Close -->
        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <!-- Host Only: Skip Broken/Missing Audio Song Button -->
          <button
            v-if="isHost && isActiveSongPhase"
            type="button"
            @click="handleSkipSongByHost"
            class="px-2.5 py-1.5 rounded-lg border text-xs font-mono font-black flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            :class="
              audioIssueReports.length > 0
                ? 'bg-[#ffb800] hover:bg-white text-[#090b10] border-[#ffb800] animate-pulse'
                : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
            "
            title="No audio or broken clip? Skip to a new song without losing hearts"
          >
            <span>⏭️</span>
            <span class="uppercase text-[10px] tracking-wider">No Audio / Skip</span>
            <span
              v-if="audioIssueReports.length > 0"
              class="px-1.5 py-0.2 rounded-full bg-[#ff3366] text-white text-[9px] font-black"
            >
              {{ audioIssueReports.length }}!
            </span>
          </button>

          <!-- Player Only: Alert Host about Missing Audio -->
          <button
            v-else-if="!isHost && isActiveSongPhase"
            type="button"
            :disabled="hasReportedAudioIssue"
            @click="handleReportAudioIssue"
            class="px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            :class="
              hasReportedAudioIssue
                ? 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/50 cursor-default'
                : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
            "
            :title="hasReportedAudioIssue ? 'Report already sent to Host' : 'Let the Host know the music isn\'t playing'"
          >
            <span>{{ hasReportedAudioIssue ? '✓' : '🔇' }}</span>
            <span class="uppercase text-[10px] tracking-wider">
              {{ hasReportedAudioIssue ? 'Reported to Host' : 'No Audio? Alert Host' }}
            </span>
          </button>

          <!-- SFX Sound Toggle -->
          <button
            type="button"
            :title="personaAudio.isSoundEnabled.value ? 'Mute Game SFX' : 'Unmute Game SFX'"
            @click="personaAudio.toggleSound()"
            class="px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 bg-[#090b10] hover:bg-white/10"
            :class="personaAudio.isSoundEnabled.value ? 'text-[#d4ff00] border-[#d4ff00]/40' : 'text-slate-400 border-white/15'"
          >
            <span>{{ personaAudio.isSoundEnabled.value ? '🔊' : '🔇' }}</span>
            <span class="hidden sm:inline uppercase text-[10px] tracking-wider">{{ personaAudio.isSoundEnabled.value ? 'SFX ON' : 'SFX OFF' }}</span>
          </button>

          <!-- Speaker Indicator / Switcher (Non-Host) -->
          <button
            v-if="!isHost"
            type="button"
            class="px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            :class="isHeadsetEnabled ? 'bg-[#00f0ff] text-[#090b10] border-white shadow-[2px_2px_0px_#000]' : 'bg-[#090b10] text-slate-300 border-white/15 hover:bg-white/10'"
            :title="isHeadsetEnabled ? 'Self Speaker ON: Playing on your device (Click to switch to Room Speakers)' : 'Listening on Room Speakers (Click to switch to Self Speaker)'"
            @click="toggleSpeakerChoice"
          >
            <span>{{ isHeadsetEnabled ? '🎧' : '📢' }}</span>
            <span class="hidden sm:inline uppercase text-[10px] tracking-wider">{{ isHeadsetEnabled ? 'SELF SPEAKER' : 'ROOM AUDIO' }}</span>
          </button>
          <!-- Speaker Indicator (Host) -->
          <div
            v-else
            class="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-white/15 text-[10px] font-mono text-[#d4ff00] uppercase tracking-wider"
            title="Host device is connected to the main room speakers"
          >
            <span>🔊</span>
            <span>ROOM SPEAKERS</span>
          </div>

          <!-- Quick Sync Nudge Control -->
          <div
            v-if="lbState?.currentSong"
            class="flex items-center gap-1 bg-[#090b10] px-2 py-1 rounded-lg border border-white/15 text-xs font-mono"
            title="Calibrate lyric timing against audio"
          >
            <span class="text-slate-400 text-[9px] uppercase tracking-wider hidden md:inline">SYNC:</span>
            <button
              type="button"
              @click="adjustOffset(-0.25)"
              class="w-6 h-6 rounded bg-white/10 hover:bg-white/20 text-white font-black flex items-center justify-center cursor-pointer transition-colors"
              title="Delay audio (-0.25s)"
            >
              -
            </button>
            <span
              class="px-1 text-[10px] sm:text-xs font-black min-w-8 text-center"
              :class="userOffsetSec !== 0 ? 'text-[#ffb800]' : 'text-slate-300'"
            >
              {{ userOffsetSec > 0 ? `+${userOffsetSec}s` : `${userOffsetSec}s` }}
            </span>
            <button
              type="button"
              @click="adjustOffset(0.25)"
              class="w-6 h-6 rounded bg-white/10 hover:bg-white/20 text-white font-black flex items-center justify-center cursor-pointer transition-colors"
              title="Advance audio (+0.25s)"
            >
              +
            </button>
            <button
              v-if="userOffsetSec !== 0"
              type="button"
              @click="resetOffset"
              class="text-[9px] text-slate-400 hover:text-[#d4ff00] underline cursor-pointer ml-0.5"
            >
              reset
            </button>
          </div>

          <button
            type="button"
            @click="handleClose"
            class="px-2.5 py-1.5 sm:px-3 bg-[#ff3366]/15 hover:bg-[#ff3366] text-[#ff3366] hover:text-white font-black text-xs uppercase tracking-wider border border-[#ff3366]/40 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
            :aria-label="isHost ? 'Close Game (Esc)' : 'Leave Game (Esc)'"
          >
            <span class="kbd-badge text-[9px] bg-[#090b10] text-slate-300 border-white/20">Esc</span>
            <UiIcon name="x" class="w-4 h-4" />
            <span class="hidden sm:inline">{{ isHost ? 'Close Game' : 'Leave' }}</span>
          </button>
        </div>
      </div>

      <!-- JUKE-CHAN NAVIGATOR COMMENTARY STRIP -->
      <div class="px-3.5 py-2 sm:px-6 bg-[#090b10]/70 border-b border-white/10 flex items-center gap-3 shrink-0">
        <div class="shrink-0 w-9 h-9 sm:w-10 sm:h-10 rounded-lg overflow-hidden border border-[#00f0ff]/40 bg-[#161a25]">
          <JukeChanMini sizeClasses="w-full h-full" />
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] text-[9px] font-mono font-black uppercase tracking-wider">
              HOST // JUKE-CHAN
            </span>
            <span
              v-if="myPlayer && myPlayer.score > 0"
              class="text-[10px] font-mono font-bold text-[#ffb800]"
            >
              ★ {{ myPlayer.score.toLocaleString() }} PTS
              <template v-if="myPlayer.streak > 1"> · 🔥 x{{ myPlayer.streak }}</template>
            </span>
          </div>
          <p class="text-xs text-slate-200 font-medium truncate mt-0.5">
            {{ navigatorSpeech }}
          </p>
        </div>
      </div>

      <!-- MAIN ARENA -->
      <div class="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6 flex flex-col justify-between gap-3 sm:gap-4">
        <!-- Host Alert Banner when Players report missing audio -->
        <div
          v-if="isHost && isActiveSongPhase && audioIssueReports.length > 0"
          class="p-2.5 bg-[#ffb800] text-[#090b10] flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl shrink-0"
        >
          <div class="flex items-center gap-2 text-xs font-black">
            <span class="text-base">🔇</span>
            <span>
              Player Alert ({{ audioIssueReports.map((r) => r.nickname).join(", ") }}): Audio isn't playing!
            </span>
          </div>
          <button
            type="button"
            class="px-3 py-1.5 bg-[#090b10] hover:bg-white text-white hover:text-[#090b10] font-black text-xs uppercase cursor-pointer active:scale-95 rounded-lg shrink-0"
            @click="handleSkipSongByHost"
          >
            ⏭️ Skip Track Now
          </button>
        </div>

        <!-- Autoplay Blocked Banner if applicable -->
        <div
          v-if="isAutoplayBlocked && shouldPlayAudio"
          class="p-2.5 bg-[#ff3366] text-white flex items-center justify-between gap-2 animate-bounce rounded-xl shrink-0"
        >
          <div class="flex items-center gap-2 text-xs font-black">
            <span>🔊</span>
            <span>Browser blocked autoplay! Tap to unmute the track:</span>
          </div>
          <button
            type="button"
            class="px-3 py-1 bg-white text-[#090b10] font-black text-xs uppercase cursor-pointer active:scale-95 rounded-lg shrink-0"
            @click="unblockAudio"
          >
            Unmute Audio 🎵
          </button>
        </div>

        <!-- 1. LOBBY VIEW -->
        <div v-if="lbState?.status === 'lobby'" class="flex-1 flex flex-col justify-between gap-5 py-1">
          <div class="text-center space-y-2">
            <h2 class="text-xl sm:text-2xl font-black uppercase text-white tracking-wide font-display">
              Waiting for Players to Join
            </h2>
            <p class="text-xs sm:text-sm text-slate-300 font-mono max-w-lg mx-auto">
              The music will cut out mid-verse! Piece together the missing lyrics before the bomb explodes in your hands!
            </p>

            <!-- Host Participation Toggle & Bomb Starter Duration -->
            <div class="pt-1 flex flex-col items-center gap-2.5">
              <div v-if="isHost" class="flex justify-center">
                <button
                  type="button"
                  @click="handleToggleHostPlaying"
                  class="px-3.5 py-1.5 rounded-xl border text-xs font-mono font-bold flex items-center gap-2 transition-all cursor-pointer"
                  :class="isHostPlaying ? 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/50' : 'bg-[#ffb800]/15 text-[#ffb800] border-[#ffb800]/50'"
                >
                  <span>{{ isHostPlaying ? '🎮 Host Playing Along (Player)' : '📺 Host Screen / Room Speakers Only (Spectator)' }}</span>
                  <span class="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-white uppercase">Switch</span>
                </button>
              </div>

              <!-- Starter Bomb Timer Setting -->
              <div class="bg-[#090b10] border border-white/15 px-3.5 py-2 rounded-xl flex flex-wrap items-center justify-center gap-2.5">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs">⏱️</span>
                  <span class="text-[10px] sm:text-[11px] font-mono text-slate-300 uppercase tracking-wider">Starting Fuse:</span>
                  <span class="text-xs sm:text-sm font-black font-mono text-[#ff3366]">
                    {{ lbState?.startingBombDuration ?? 18 }}s
                  </span>
                </div>

                <!-- Host Controls: Presets & Steppers -->
                <div v-if="isHost" class="flex items-center gap-1.5">
                  <div class="flex items-center gap-1">
                    <button
                      v-for="dur in startingDurationPresets"
                      :key="dur"
                      type="button"
                      @click="handleSelectStartingDuration(dur)"
                      class="px-2 py-0.5 rounded-lg border text-[10px] font-mono font-black transition-all cursor-pointer"
                      :class="
                        (lbState?.startingBombDuration ?? 18) === dur
                          ? 'bg-[#ff3366] text-white border-[#ff3366]'
                          : 'bg-[#161a25] text-slate-400 border-white/15 hover:text-white'
                      "
                    >
                      {{ dur }}s
                    </button>
                  </div>

                  <div class="flex items-center gap-1 ml-0.5 border-l border-white/15 pl-1.5">
                    <button
                      type="button"
                      :disabled="(lbState?.startingBombDuration ?? 18) <= 10"
                      @click="handleAdjustStartingDuration(-1)"
                      class="w-5 h-5 rounded bg-[#161a25] hover:bg-white/20 disabled:opacity-30 text-white font-mono font-black text-xs flex items-center justify-center border border-white/15 cursor-pointer active:scale-95"
                      title="-1 second"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      :disabled="(lbState?.startingBombDuration ?? 18) >= 40"
                      @click="handleAdjustStartingDuration(1)"
                      class="w-5 h-5 rounded bg-[#161a25] hover:bg-white/20 disabled:opacity-30 text-white font-mono font-black text-xs flex items-center justify-center border border-white/15 cursor-pointer active:scale-95"
                      title="+1 second"
                    >
                      +
                    </button>
                  </div>
                </div>

                <!-- Non-host Client view -->
                <div v-else class="text-[10px] font-mono text-[#00f0ff]">
                  (Set by Host)
                </div>
              </div>
            </div>
          </div>

          <!-- Roster Grid -->
          <div v-if="playerList.length > 0" class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-w-2xl mx-auto w-full">
            <div
              v-for="p in playerList"
              :key="p.id"
              class="bg-[#161a25] border p-3 rounded-xl flex flex-col items-center gap-2 text-center transition-all"
              :class="
                p.audioOutputMode === 'self'
                  ? 'border-[#00f0ff]/80 bg-[#00f0ff]/10 shadow-[0_0_16px_rgba(0,240,255,0.14)]'
                  : p.isReady
                  ? 'border-[#d4ff00]/60 bg-[#d4ff00]/8'
                  : 'border-white/15'
              "
            >
              <div class="w-11 h-11 rounded-full bg-[#090b10] border border-white/25 flex items-center justify-center text-base font-black text-white">
                {{ p.nickname.slice(0, 2).toUpperCase() }}
              </div>
              <div class="w-full">
                <h4 class="text-xs font-black text-white truncate">{{ p.nickname }}</h4>
                <div class="flex justify-center gap-1 mt-1 text-xs">
                  <span v-for="i in p.hp" :key="i" class="text-[#ff3366]">❤️</span>
                </div>
              </div>
              <span
                v-if="p.audioOutputMode === 'self'"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] border border-white text-[9px] font-mono font-black uppercase tracking-wider shadow-[2px_2px_0px_#000]"
              >
                <span>🎧</span>
                <span>SELF SPEAKER</span>
              </span>
              <span
                class="px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase"
                :class="p.isReady ? 'bg-[#d4ff00] text-[#090b10]' : 'bg-[#090b10] text-slate-400 border border-white/15'"
              >
                {{ p.isReady ? 'READY' : 'NOT READY' }}
              </span>
            </div>
          </div>
          <div v-else class="py-8 text-center text-slate-400 font-mono text-xs">
            No one is in the lobby yet. Scan the QR or hit Join Arena below!
          </div>

          <!-- Actions -->
          <div class="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3 border-t border-white/10">
            <button
              v-if="myPlayer"
              type="button"
              @click="handleToggleReady"
              class="w-full sm:w-auto px-6 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
              :class="myPlayer.isReady ? 'bg-[#ffb800] hover:bg-white text-[#090b10]' : 'bg-[#d4ff00] hover:bg-white text-[#090b10]'"
            >
              {{ myPlayer.isReady ? 'Unready' : "I'm Ready! ✓" }}
            </button>
            <button
              v-else-if="!isHost"
              type="button"
              @click="handleJoinFromModal"
              class="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
            >
              Join Match Now! 🔥
            </button>

            <button
              v-if="isHost"
              type="button"
              :disabled="playerList.length < 1"
              @click="handleStartGame"
              class="w-full sm:w-auto px-8 py-2.5 rounded-xl bg-[#ff3366] hover:bg-white disabled:opacity-40 text-white hover:text-[#090b10] font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
            >
              Start Lyric Bomb 🔥 ({{ playerList.length }} Players)
            </button>
          </div>
        </div>

        <!-- 2. PICKING SONG VIEW -->
        <div v-else-if="lbState?.status === 'picking_song' || lbState?.status === 'song_loading'" class="flex-1 flex flex-col items-center justify-center text-center gap-5 py-4">
          <div class="relative">
            <div class="w-20 h-20 rounded-2xl bg-[#ffb800]/15 border border-[#ffb800]/50 flex items-center justify-center text-4xl animate-bounce">
              🎵
            </div>
            <span
              v-if="lbState?.pickerTimeLeft != null"
              class="absolute -bottom-2 -right-3 px-2 py-0.5 rounded-lg bg-[#ff3366] text-white font-mono font-black text-xs"
            >
              {{ lbState.pickerTimeLeft }}s
            </span>
            <span
              v-else-if="lbState?.status === 'picking_song'"
              class="absolute -bottom-2 -right-3 px-2 py-0.5 rounded-lg bg-[#00f0ff] text-[#090b10] font-mono font-black text-[10px] uppercase tracking-wide"
            >
              DJ PICK
            </span>
          </div>

          <div class="space-y-2 max-w-md">
            <h3 class="text-xl font-black uppercase text-white font-display">
              Round {{ lbState?.roundNumber }} // Song Selection!
            </h3>
            <p v-if="isPicker" class="text-sm text-[#00f0ff] font-mono">
              It's your turn to pick a track! Choose from the Room Playlist, search a song, or let us surprise you.
            </p>
            <p v-else class="text-sm text-slate-400 font-mono">
              Waiting for <span class="text-white font-black">{{ pickerPlayer?.nickname || 'the picker' }}</span> to choose a song...
            </p>
          </div>

          <div v-if="isPicker && lbState?.status === 'picking_song'" class="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              @click="isSongPickerOpen = true"
              class="px-7 py-3 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer active:scale-95"
            >
              PICK A SONG NOW 🔍
            </button>

            <button
              type="button"
              @click="handleRandomSong"
              class="px-5 py-3 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer active:scale-95"
            >
              🎲 SURPRISE ME (RANDOM)
            </button>
          </div>

          <!-- Host Force Random Button when another player is taking too long -->
          <div v-else-if="isHost && lbState?.status === 'picking_song'" class="flex flex-col items-center gap-2">
            <button
              type="button"
              @click="handleRandomSong"
              class="px-6 py-2.5 rounded-xl bg-[#ffb800] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer active:scale-95 flex items-center gap-2"
            >
              <span>🎲</span>
              <span>Force Random Song (Host DJ)</span>
            </button>
            <p class="text-[11px] text-slate-400 font-mono">
              Click if {{ pickerPlayer?.nickname || 'the picker' }} is taking too long to pick a track.
            </p>
          </div>

          <div v-if="lbState?.status === 'song_loading'" class="flex flex-col items-center gap-2 text-[#00f0ff] font-mono text-xs">
            <div class="flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-[#00f0ff] animate-ping"></span>
              <span>Verifying lyrics &amp; buffering audio...</span>
            </div>
          </div>
        </div>

        <!-- 3. ACTIVE GAMEPLAY: PLAYING / DEFUSING / LINE SUCCESS -->
        <div v-else-if="lbState?.status === 'playing' || lbState?.status === 'defusing' || lbState?.status === 'line_success'" class="flex-1 min-h-0 flex flex-col justify-between gap-3 overflow-hidden">
          <!-- Top Song & Turn-Order Conveyor HUD -->
          <div class="bg-[#161a25] border border-white/15 p-3 rounded-xl space-y-2 shrink-0">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div class="flex items-center gap-3 overflow-hidden">
                <img
                  v-if="lbState?.currentSong?.albumArt"
                  :src="lbState.currentSong.albumArt"
                  class="w-11 h-11 rounded-lg object-cover border border-white/15 shrink-0"
                />
                <div class="overflow-hidden">
                  <div class="flex items-center gap-2">
                    <span class="text-[10px] font-mono text-[#00f0ff] uppercase font-bold">
                      SEGMENT {{ (lbState?.currentSegmentIndex || 0) + 1 }} / {{ lbState?.currentSong?.segments.length || 1 }}
                    </span>
                    <span
                      v-if="isAudioBuffering && lbState?.status === 'playing'"
                      class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#ffb800]/15 text-[#ffb800] border border-[#ffb800]/40 animate-pulse"
                    >
                      Syncing Audio...
                    </span>
                  </div>
                  <h4 class="text-sm sm:text-base font-black text-white truncate">{{ lbState?.currentSong?.title }}</h4>
                  <p class="text-xs text-slate-400 truncate">{{ lbState?.currentSong?.artist }}</p>
                </div>
              </div>

              <!-- Bomb Holder & Next Up Spotlight -->
              <div class="flex items-center gap-2.5 bg-[#090b10] px-3 py-2 rounded-xl border border-white/10 shrink-0">
                <div class="flex flex-col text-right">
                  <span class="text-[9px] font-mono uppercase text-slate-400">HOLDING THE BOMB:</span>
                  <span class="text-xs sm:text-sm font-black text-white" :class="isMyTurn ? 'text-[#ff3366] animate-pulse' : ''">
                    {{ isMyTurn ? '🔥 YOU!' : activePlayer?.nickname }}
                  </span>
                  <span v-if="nextTurnPlayer" class="text-[10px] font-mono text-[#00f0ff]">
                    Next → {{ nextTurnPlayer.id === myClientId ? 'YOU!' : nextTurnPlayer.nickname }}
                  </span>
                </div>
                <div
                  class="w-9 h-9 rounded-full bg-[#ff3366] flex items-center justify-center font-black text-white text-sm"
                  :class="lbState?.status === 'defusing' ? 'animate-bounce' : ''"
                >
                  💣
                </div>
              </div>
            </div>

            <!-- Turn-Order Conveyor Pills -->
            <div class="flex items-center gap-1.5 overflow-x-auto pt-1.5 border-t border-white/10">
              <span class="text-[9px] font-mono uppercase text-slate-400 shrink-0 mr-1">TURN ORDER:</span>
              <template v-for="(p, idx) in turnOrderPlayers" :key="p.id">
                <div
                  class="px-2.5 py-1 rounded-lg border text-[11px] font-mono flex items-center gap-1.5 shrink-0 transition-all"
                  :class="
                    p.id === lbState?.activePlayerId
                      ? 'bg-[#ff3366] text-white border-[#ff3366] font-black'
                      : 'bg-[#090b10] text-slate-300 border-white/10'
                  "
                >
                  <span v-if="p.id === lbState?.activePlayerId">💣</span>
                  <span
                    v-if="p.audioOutputMode === 'self'"
                    class="px-1 rounded bg-[#00f0ff] text-[#090b10] text-[9px] font-black"
                    title="Using Self Speaker"
                  >
                    🎧 SELF
                  </span>
                  <span class="truncate max-w-24">{{ p.nickname }}</span>
                  <span class="text-[10px]">{{ '❤️'.repeat(p.hp) }}</span>
                  <span v-if="p.streak > 1" class="text-[9px] text-[#ffb800] font-black">🔥x{{ p.streak }}</span>
                </div>
                <span v-if="idx < turnOrderPlayers.length - 1" class="text-slate-500 text-xs font-black shrink-0">→</span>
              </template>
            </div>
          </div>

          <!-- Bomb Timer & Fuse Bar Gauge -->
          <div class="flex flex-col items-center justify-center py-1 relative">
            <div
              class="w-full max-w-md relative flex flex-col items-center justify-center px-6 py-4 rounded-2xl border transition-all"
              :class="
                isCriticalTime
                  ? 'bg-[#ff3366]/15 border-[#ff3366] scale-105'
                  : lbState?.status === 'defusing'
                  ? 'bg-[#ff3366]/10 border-[#ff3366]/60'
                  : 'bg-[#161a25] border-white/15'
              "
            >
              <div class="flex items-center gap-2">
                <span class="text-[10px] sm:text-[11px] font-mono uppercase tracking-widest text-slate-300">
                  {{
                    lbState?.status === 'playing'
                      ? '🎧 LISTEN TO LEAD-IN LYRICS...'
                      : lbState?.status === 'line_success'
                      ? '✨ BOMB DEFUSED!'
                      : '⏱️ DEFUSE TIMER'
                  }}
                </span>
              </div>

              <div
                class="text-4xl sm:text-5xl font-black font-mono tracking-tighter my-0.5"
                :class="
                  isCriticalTime
                    ? 'text-[#ff3366] animate-pulse'
                    : lbState?.status === 'defusing'
                    ? 'text-[#ff3366]'
                    : lbState?.status === 'line_success'
                    ? 'text-[#d4ff00]'
                    : 'text-white'
                "
              >
                00:{{ lbState?.currentBombTimeLeft !== undefined ? String(lbState.currentBombTimeLeft).padStart(2, '0') : '00' }}
              </div>

              <!-- Dynamic Bomb Fuse Progress Bar -->
              <div class="w-full h-2.5 bg-[#090b10] rounded-full overflow-hidden border border-white/15 mt-1.5">
                <div
                  class="h-full transition-all duration-300 rounded-full"
                  :class="
                    bombFusePercent <= 28
                      ? 'bg-[#ff3366]'
                      : bombFusePercent <= 55
                      ? 'bg-[#ffb800]'
                      : 'bg-[#00f0ff]'
                  "
                  :style="{ width: `${bombFusePercent}%` }"
                ></div>
              </div>

              <!-- Wrong Tap Penalty Floating Alert -->
              <div
                v-if="showWrongPenaltyBanner"
                class="mt-2 px-3 py-0.5 rounded-full bg-[#ff3366] text-white text-[11px] font-black uppercase tracking-wider animate-bounce"
              >
                ⚠️ WRONG ORDER! -{{ lbState?.lastWrongTap?.penaltySec || 2 }} SECONDS!
              </div>
            </div>
          </div>

          <!-- Karaoke Display (Timed Lead-in Context + Target Mystery Line) -->
          <div class="bg-[#090b10] border border-white/15 p-3 sm:p-4 rounded-xl text-center space-y-2.5 max-h-[38vh] sm:max-h-[290px] overflow-y-auto pr-1 custom-scrollbar">
            <!-- Timed Lead-in lines -->
            <div
              v-if="currentSegment?.leadInLines && currentSegment.leadInLines.length > 0"
              class="space-y-1.5 mb-2 border-b border-white/10 pb-2.5"
            >
              <span class="text-[9px] font-mono text-[#00f0ff] uppercase tracking-widest block">
                LEAD-IN LYRICS (KARAOKE SYNC):
              </span>
              <div
                v-for="(line, idx) in currentSegment.leadInLines"
                :key="idx"
                class="transition-all duration-200 px-2 py-0.5 rounded-lg"
                :class="
                  lbState?.status === 'playing' && idx === activeLeadInIndex
                    ? 'text-[#d4ff00] font-black text-sm sm:text-base bg-[#d4ff00]/10 border border-[#d4ff00]/30 scale-[1.01]'
                    : 'text-slate-400 text-xs sm:text-sm italic opacity-75'
                "
              >
                <p>"{{ line.text }}"</p>
                <p v-if="line.romaji && line.romaji !== line.text" class="text-[11px] font-mono text-[#00f0ff] not-italic">
                  {{ line.romaji }}
                </p>
              </div>
            </div>
            <div
              v-else-if="currentSegment?.leadInTexts && currentSegment.leadInTexts.length > 0"
              class="space-y-1 mb-2 opacity-80 text-xs sm:text-sm text-slate-300 font-medium italic border-b border-white/10 pb-2"
            >
              <span class="text-[9px] font-mono text-[#00f0ff] uppercase tracking-widest block not-italic">
                JUST SUNG:
              </span>
              <p v-for="(txt, idx) in currentSegment.leadInTexts" :key="idx">
                "{{ txt }}"
              </p>
            </div>

            <!-- Target Cliffhanger line / Answer Slots -->
            <div class="space-y-1.5">
              <span class="text-[10px] font-mono text-[#ff3366] uppercase tracking-wider font-bold block">
                {{ lbState?.status === 'line_success' ? 'SOLVED LYRIC LINE:' : 'NEXT LYRIC LINE:' }}
              </span>

              <!-- Subtitle script context -->
              <p
                v-if="currentSegment?.targetDisplayScript && lbState?.status !== 'playing'"
                class="text-xs font-mono text-[#00f0ff]"
              >
                {{ currentSegment.targetDisplayScript }}
              </p>
              <p
                v-if="currentSegment?.targetTranslation && lbState?.status !== 'playing'"
                class="text-[11px] italic text-slate-400"
              >
                "{{ currentSegment.targetTranslation }}"
              </p>

              <div v-if="lbState?.status === 'line_success'" class="space-y-1.5 max-h-24 overflow-y-auto px-1 custom-scrollbar">
                <div class="text-lg sm:text-xl font-black text-[#d4ff00] animate-bounce">
                  ✓ {{ currentSegment?.targetOriginalText }}
                </div>
                <div class="flex items-center justify-center gap-2 flex-wrap">
                  <div v-if="lbState?.lastPointsEarned" class="text-xs font-mono font-bold text-[#ffb800]">
                    +{{ lbState.lastPointsEarned }} PTS!
                  </div>
                  <div
                    v-if="lbState?.lastLifeGained"
                    class="px-2.5 py-0.5 rounded-lg bg-[#ff3366] text-white font-mono font-black text-xs animate-bounce"
                  >
                    ❤️ +1 HEART RESTORED (3x STREAK)!
                  </div>
                </div>
              </div>
              <div
                v-else-if="lbState?.status === 'defusing'"
                class="text-sm sm:text-base font-mono text-white flex flex-wrap justify-center gap-2 pt-1 max-h-28 sm:max-h-36 overflow-y-auto px-1 py-0.5 custom-scrollbar"
              >
                <span
                  v-for="(w, idx) in currentSegment?.words"
                  :key="idx"
                  class="px-2.5 py-1 rounded-md border font-black transition-all"
                  :class="
                    idx < (lbState?.selectedWordIds.length || 0)
                      ? 'bg-[#d4ff00]/20 text-[#d4ff00] border-[#d4ff00]/60 scale-105'
                      : idx === (lbState?.selectedWordIds.length || 0)
                      ? 'bg-[#ff3366]/20 text-rose-200 border-[#ff3366] animate-pulse'
                      : 'bg-white/5 text-slate-500 border-dashed border-white/20'
                  "
                >
                  {{ idx < (lbState?.selectedWordIds.length || 0) ? w : `Word #${idx + 1}` }}
                </span>
              </div>
              <div v-else class="text-base sm:text-lg font-black text-slate-500 italic">
                [ ? ? ? ? ? ? ]
              </div>
            </div>
          </div>

          <!-- CONTROLLER FOR ACTIVE PLAYER (WORD CHIPS + HINT LIFELINE) -->
          <div
            v-if="isMyTurn && lbState?.status === 'defusing'"
            class="bg-[#161a25] border border-[#ff3366]/70 p-3 sm:p-3.5 rounded-xl space-y-2.5 shadow-[0_0_24px_rgba(255,51,102,0.18)] shrink-0 flex flex-col max-h-[38vh] sm:max-h-[220px]"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
              <span class="text-[#ff3366] font-black uppercase flex items-center gap-1">
                <span>🔥</span> ARRANGE WORDS IN ORDER ({{ (lbState?.selectedWordIds.length || 0) }}/{{ currentSegment?.words.length || 0 }}):
              </span>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  :disabled="!canUseHint"
                  @click="handleUseHint"
                  class="px-2.5 py-1 rounded-lg border text-[11px] font-black uppercase transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  :class="canUseHint ? 'bg-[#00f0ff] hover:bg-white text-[#090b10] border-[#00f0ff]' : 'bg-[#090b10] text-slate-500 border-white/15'"
                  title="Auto-fill the next word for -3 seconds"
                >
                  💡 Word Hint (-3s)
                </button>

                <button
                  type="button"
                  :disabled="(lbState?.selectedWordIds.length || 0) === 0"
                  @click="handleResetWords"
                  class="px-2.5 py-1 rounded-lg bg-[#090b10] hover:bg-white/10 disabled:opacity-40 text-[#ffb800] uppercase font-bold text-[11px] border border-white/15 cursor-pointer"
                >
                  ↺ Reset
                </button>
              </div>
            </div>

            <!-- Chips Container -->
            <div class="flex-1 min-h-0 flex flex-wrap gap-2 justify-center py-1 overflow-y-auto pr-1 custom-scrollbar">
              <button
                v-for="chip in currentSegment?.scrambledChips"
                :key="chip.id"
                type="button"
                :disabled="lbState?.selectedWordIds.includes(chip.id)"
                @click="handleTapWord(chip.id)"
                class="min-h-[44px] px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm uppercase tracking-wide border transition-all flex items-center justify-center"
                :class="
                  lbState?.selectedWordIds.includes(chip.id)
                    ? 'bg-[#d4ff00]/10 text-[#d4ff00]/40 border-[#d4ff00]/20 cursor-not-allowed scale-95'
                    : wrongTapChipId === chip.id
                    ? 'bg-[#ff3366] text-white border-[#ff3366] scale-95'
                    : 'bg-[#090b10] hover:bg-[#d4ff00] hover:text-[#090b10] text-white border-white/25 hover:border-[#d4ff00] active:scale-95 cursor-pointer'
                "
              >
                {{ chip.text }}
              </button>
            </div>
          </div>

          <!-- Spectator Notice when someone else is defusing -->
          <div v-else-if="lbState?.status === 'defusing'" class="text-center py-2.5 px-3 bg-[#090b10] rounded-xl border border-white/15 text-xs font-mono text-slate-300">
            👀 <span class="text-white font-black">{{ activePlayer?.nickname }}</span> is defusing on their screen!
            <span v-if="nextTurnPlayer" class="text-[#00f0ff] ml-1">
              (Up next: <strong class="text-white">{{ nextTurnPlayer.nickname }}</strong>!)
            </span>
          </div>
        </div>

        <!-- 4. EXPLODED VIEW -->
        <div v-else-if="lbState?.status === 'exploded'" class="flex-1 flex flex-col items-center justify-center text-center gap-5 py-6 relative overflow-hidden">
          <!-- Explosive flash effect -->
          <div
            v-if="isKaboomExploding"
            class="absolute inset-0 bg-gradient-to-t from-[#ff3366]/40 via-[#ffb800]/30 to-white/60 pointer-events-none z-0 animate-kaboom-flash"
          />

          <button
            type="button"
            @click="triggerKaboom"
            class="text-6xl sm:text-7xl transition-transform cursor-pointer select-none relative z-10 hover:scale-110 active:scale-90"
            :class="isKaboomExploding ? 'animate-kaboom-pop' : 'animate-bounce'"
            title="Click to replay the Kaboom SFX!"
          >
            💥
          </button>
          <div class="space-y-2 max-w-lg relative z-10">
            <h2
              class="text-3xl sm:text-5xl font-black uppercase text-[#ff3366] tracking-wider transition-all duration-300 font-display"
              :class="{ 'scale-110 drop-shadow-[0_0_30px_rgba(255,51,102,0.9)]': isKaboomExploding }"
            >
              KABOOOOM!
            </h2>
            <p class="text-sm sm:text-base font-mono text-slate-300">
              The bomb blew up in <span class="text-white font-black underline">{{ explodedPlayer?.nickname || 'Player' }}</span>'s hands!
            </p>
            <p class="text-xs font-mono text-[#ff3366] font-bold">
              -1 Heart! (Hearts left: {{ explodedPlayer?.hp ?? 0 }} · {{ explodedPlayer?.isEliminated ? 'ELIMINATED 💀' : 'STILL IN' }})
            </p>
            <div v-if="currentSegment?.targetOriginalText" class="mt-3 p-3 bg-[#161a25] border border-white/15 rounded-xl text-xs font-mono text-slate-300">
              <span class="text-[10px] text-[#00f0ff] uppercase block mb-0.5">CORRECT LYRIC LINE:</span>
              <strong class="text-white text-sm">"{{ currentSegment.targetOriginalText }}"</strong>
            </div>
          </div>
        </div>

        <!-- 5. SONG SURVIVED VIEW -->
        <div v-else-if="lbState?.status === 'song_survived'" class="flex-1 flex flex-col items-center justify-center text-center gap-5 py-6">
          <div class="text-6xl animate-bounce">
            🎉
          </div>
          <div class="space-y-2 max-w-md">
            <h2 class="text-2xl sm:text-4xl font-black uppercase text-[#d4ff00] tracking-wider font-display">
              SONG SURVIVED!
            </h2>
            <p class="text-sm font-mono text-[#00f0ff] font-bold">
              What a team effort! Every single lyric line was defused in time!
            </p>
            <div class="p-3 bg-[#d4ff00]/15 border border-[#d4ff00]/40 rounded-xl text-xs font-mono text-[#d4ff00] mt-2">
              ⭐ ALL SURVIVING PLAYERS EARN A +1,000 PT SURVIVAL BONUS! ⭐
            </div>
          </div>
        </div>

        <!-- 6. GAME OVER PODIUM VIEW -->
        <div v-else-if="lbState?.status === 'game_over'" class="flex-1 flex flex-col items-center justify-between gap-5 py-3">
          <div class="text-center space-y-1.5">
            <div class="text-5xl">👑</div>
            <h2 class="text-2xl sm:text-4xl font-black uppercase text-[#ffb800] tracking-wider font-display">
              GAME OVER!
            </h2>
            <p v-if="lbState.winnerPlayerId && lbState.players[lbState.winnerPlayerId]" class="text-sm sm:text-base font-mono text-white">
              Last Survivor: <span class="text-[#d4ff00] font-black underline">{{ lbState.players[lbState.winnerPlayerId].nickname }}</span>!
            </p>
            <p v-else class="text-xs sm:text-sm font-mono text-slate-400">
              All fuses have blown! Here are the final Lyric Bomb standings:
            </p>
          </div>

          <!-- Podium Standings List -->
          <div class="w-full max-w-2xl space-y-2 overflow-y-auto max-h-72 pr-1">
            <div
              v-for="entry in podiumList"
              :key="entry.id"
              class="flex items-center justify-between gap-3 p-3 rounded-xl border transition-all"
              :class="
                entry.rank === 1
                  ? 'bg-[#ffb800]/15 border-[#ffb800]'
                  : entry.rank === 2
                  ? 'bg-slate-300/10 border-slate-300/50'
                  : entry.rank === 3
                  ? 'bg-amber-700/15 border-amber-600/50'
                  : 'bg-[#161a25] border-white/15'
              "
            >
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-8 h-8 rounded-lg bg-[#090b10] border border-white/20 flex items-center justify-center font-black text-sm text-white shrink-0">
                  {{ entry.rank === 1 ? '🥇' : entry.rank === 2 ? '🥈' : entry.rank === 3 ? '🥉' : `#${entry.rank}` }}
                </div>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <h4 class="text-xs sm:text-sm font-black text-white truncate">{{ entry.nickname }}</h4>
                    <span
                      class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase border"
                      :class="!entry.isEliminated && entry.hp > 0 ? 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/40' : 'bg-[#ff3366]/15 text-[#ff3366] border-[#ff3366]/40'"
                    >
                      {{ !entry.isEliminated && entry.hp > 0 ? `SURVIVED (${'❤️'.repeat(entry.hp)})` : 'ELIMINATED' }}
                    </span>
                  </div>
                  <div class="flex items-center gap-3 text-[10px] font-mono text-slate-300 mt-0.5">
                    <span>💣 {{ entry.defusalCount }} Defused</span>
                    <span>🔥 Best Streak x{{ entry.maxStreak }}</span>
                    <span>💥 {{ entry.explosionsTaken }} Blasts</span>
                  </div>
                </div>
              </div>

              <div class="text-right shrink-0">
                <div class="text-sm sm:text-base font-black font-mono text-[#ffb800]">
                  {{ entry.score.toLocaleString() }}
                </div>
                <div class="text-[9px] font-mono text-slate-400 uppercase">PTS</div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              v-if="isHost"
              type="button"
              @click="handleRematch"
              class="px-6 py-2.5 bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider rounded-xl cursor-pointer active:scale-95 transition-all"
            >
              🔄 Play Again (Rematch)
            </button>

            <button
              type="button"
              @click="handleClose"
              class="px-6 py-2.5 bg-[#ff3366] hover:bg-white text-white hover:text-[#090b10] font-black text-xs uppercase tracking-wider rounded-xl cursor-pointer active:scale-95 transition-all"
            >
              {{ isHost ? 'Close Game' : 'Leave Arena' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Song Picker Submodal -->
    <LyricBombSongPickerModal
      :isOpen="isSongPickerOpen"
      @close="isSongPickerOpen = false"
      @selectSong="handleSelectSong"
      @randomSong="handleRandomSong"
    />

    <!-- Speaker Choice Confirmation Modal (Room Speakers vs This Device) -->
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0 scale-95"
      enter-to-class="opacity-100 scale-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100 scale-100"
      leave-to-class="opacity-0 scale-95"
    >
      <div
        v-if="showSpeakerPrompt && !isHost"
        class="absolute inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#090b10]/90 backdrop-blur-md"
      >
        <div
          class="w-full max-w-md p-5 sm:p-6 bg-[#11141d] border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.85)] flex flex-col text-center space-y-4 rounded-2xl"
        >
          <div
            class="w-12 h-12 bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] flex items-center justify-center text-2xl mx-auto rounded-xl"
          >
            🎧
          </div>

          <div class="space-y-1">
            <h3 class="text-base sm:text-lg font-black uppercase tracking-wider text-white font-display">
              CHOOSE LYRIC BOMB AUDIO OUTPUT
            </h3>
            <p class="text-xs text-slate-300 leading-relaxed">
              Where would you like to hear the backing tracks? You can switch this anytime in the top bar.
            </p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <!-- Option 1: Room Speakers -->
            <button
              type="button"
              class="p-4 bg-[#161a25] hover:bg-white text-white hover:text-[#090b10] border border-white/15 flex flex-col items-center justify-center gap-1.5 transition cursor-pointer active:scale-95 rounded-xl"
              @click="setSpeakerChoice('host')"
            >
              <span class="text-2xl">📢</span>
              <span class="text-xs font-black uppercase">Room Speakers</span>
              <span class="text-[10px] opacity-80 text-center leading-tight">Listen via the main host speakers</span>
            </button>

            <!-- Option 2: Self Speaker (This Device) -->
            <button
              type="button"
              class="p-4 bg-[#00f0ff] hover:bg-white text-[#090b10] font-black flex flex-col items-center justify-center gap-1.5 transition cursor-pointer active:scale-95 rounded-xl"
              @click="setSpeakerChoice('self')"
            >
              <span class="text-2xl">🎧</span>
              <span class="text-xs font-black uppercase">Self Speaker</span>
              <span class="text-[10px] text-[#090b10]/80 text-center leading-tight">Play audio on your phone or headphones</span>
            </button>
          </div>

          <div class="text-[10px] font-mono text-slate-400 pt-1">
            Tip: Pick "This Device" if you're far from the main host speakers.
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
@keyframes shakeWrong {
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-10px); }
  40% { transform: translateX(10px); }
  60% { transform: translateX(-7px); }
  80% { transform: translateX(7px); }
}
.animate-shake-wrong {
  animation: shakeWrong 0.38s ease-in-out;
}

@keyframes kaboomShake {
  0% { transform: translate(0, 0) scale(1); }
  10% { transform: translate(-14px, 8px) scale(1.02); }
  20% { transform: translate(14px, -10px) scale(1.03); }
  30% { transform: translate(-10px, -6px) scale(1.02); }
  40% { transform: translate(10px, 6px) scale(1.01); }
  50% { transform: translate(-6px, 3px) scale(1.01); }
  70% { transform: translate(4px, -2px) scale(1); }
  100% { transform: translate(0, 0) scale(1); }
}
.animate-kaboom-shake {
  animation: kaboomShake 0.75s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
}

@keyframes kaboomFlash {
  0% { opacity: 0.9; }
  30% { opacity: 0.6; }
  100% { opacity: 0; }
}
.animate-kaboom-flash {
  animation: kaboomFlash 0.85s ease-out forwards;
}

@keyframes kaboomPop {
  0% { transform: scale(0.3) rotate(-20deg); opacity: 0; }
  45% { transform: scale(1.4) rotate(8deg); opacity: 1; }
  70% { transform: scale(0.92) rotate(-3deg); }
  100% { transform: scale(1) rotate(0deg); }
}
.animate-kaboom-pop {
  animation: kaboomPop 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275) both;
}

.custom-scrollbar::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.3);
  border-radius: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background: #ff3366;
}
</style>
