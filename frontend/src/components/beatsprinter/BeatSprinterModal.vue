<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import { getStreamUrl } from "../../shared/api.ts";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";
import BeatSprinterSongPickerModal from "./BeatSprinterSongPickerModal.vue";
import type { BeatSprinterGate, BeatSprinterPlayer } from "../../shared/types.ts";

const props = defineProps<{
  isOpen: boolean;
  isDjOrHost: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

const bsState = computed(() => jukeboxClient.beatSprinterState.value);
const currentClientId = computed(() => jukeboxClient.clientId.value);

const myPlayer = computed<BeatSprinterPlayer | null>(() => {
  if (!bsState.value || !currentClientId.value) return null;
  return bsState.value.players[currentClientId.value] || null;
});

const isHost = computed(() => {
  return Boolean(
    props.isDjOrHost ||
      jukeboxClient.isAdmin.value ||
      myPlayer.value?.isHost ||
      (currentClientId.value && bsState.value?.hostClientId === currentClientId.value)
  );
});

const isPicker = computed(() => {
  return bsState.value?.pickerPlayerId === currentClientId.value;
});

const pickerPlayer = computed(() => {
  if (!bsState.value?.pickerPlayerId) return null;
  return bsState.value.players[bsState.value.pickerPlayerId] || null;
});

const sortedPlayers = computed(() => {
  if (!bsState.value) return [];
  return Object.values(bsState.value.players).sort((a, b) => {
    if (a.isHost) return -1;
    if (b.isHost) return 1;
    return a.nickname.localeCompare(b.nickname);
  });
});

const isSongPickerOpen = ref(false);
const audioPlayer = ref<HTMLAudioElement | null>(null);
const currentLoadedVideoId = ref<string | null>(null);
const isAutoplayBlocked = ref(false);
const savedSpeakerChoice = (typeof localStorage !== "undefined" ? localStorage.getItem("beatsprinter_speaker_choice") : null) as "host" | "self" | null;
const speakerChoice = ref<"host" | "self">(savedSpeakerChoice || "host");
const showSpeakerPrompt = ref(false);
const isCreating = ref(false);
const creationTimedOut = ref(false);
let creationTimer: ReturnType<typeof setTimeout> | null = null;

const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

function primeAudio() {
  personaAudio.prime();
  if (audioPlayer.value) {
    audioPlayer.value.volume = 1.0;
    if (
      audioPlayer.value.paused &&
      (!audioPlayer.value.src || audioPlayer.value.src.startsWith("data:"))
    ) {
      audioPlayer.value.src = SILENT_WAV;
      audioPlayer.value.play().catch((e) => console.warn("[BeatSprinter] primeAudio note:", e));
    }
  }
}

// Audio Issue Reporting & Host Skip
const audioIssueReports = computed(() => {
  return bsState.value?.audioIssueReports || [];
});

const hasReportedAudioIssue = computed(() => {
  if (!currentClientId.value) return false;
  return audioIssueReports.value.some((r) => r.playerId === currentClientId.value);
});

const isActiveSongPhase = computed(() => {
  const s = bsState.value?.status;
  return s === "song_loading" || s === "countdown" || s === "racing";
});

// Sound playback should occur on Host (for room speaker) OR on clients who choose "self"
const shouldPlayAudio = computed(() => {
  return isHost.value || speakerChoice.value === "self" || myPlayer.value?.audioOutputMode === "self";
});

// Local racing engine states
const localAudioTime = ref(0);
const activeGateIndex = ref<number | null>(null);
const lastRating = ref<"PERFECT" | "GREAT" | "GOOD" | "STUMBLE" | null>(null);
const ratingTimer = ref<ReturnType<typeof setTimeout> | null>(null);

// Anti-spam tracker: set of gateIndices answered by this client during current race
const answeredGateIndices = ref<Set<number>>(new Set());

// Keyboard controls
function handleKeyDown(e: KeyboardEvent) {
  if (!props.isOpen) return;

  if (e.key === "Escape") {
    if (isSongPickerOpen.value) {
      isSongPickerOpen.value = false;
      return;
    }
    emit("close");
    return;
  }

  if (bsState.value?.status !== "racing") return;

  if (e.key === "a" || e.key === "A" || e.key === "ArrowLeft") {
    chooseLane(0);
  } else if (e.key === "s" || e.key === "S" || e.key === "ArrowDown") {
    chooseLane(1);
  } else if (e.key === "d" || e.key === "D" || e.key === "ArrowRight") {
    chooseLane(2);
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeyDown);
  try {
    const savedChoice = localStorage.getItem("beatsprinter_speaker_choice") as "host" | "self" | null;
    if (savedChoice === "self" || savedChoice === "host") {
      speakerChoice.value = savedChoice;
      showSpeakerPrompt.value = false;
      jukeboxClient.setBeatSprinterAudioMode(savedChoice);
    } else if (!isHost.value) {
      showSpeakerPrompt.value = true;
    }
  } catch {}
});

watch(
  () => myPlayer.value?.id,
  (id) => {
    if (id && speakerChoice.value) {
      jukeboxClient.setBeatSprinterAudioMode(speakerChoice.value);
    }
  },
  { immediate: true }
);

function handleCreateLobby() {
  primeAudio();
  creationTimedOut.value = false;
  isCreating.value = true;
  if (creationTimer) clearTimeout(creationTimer);
  creationTimer = setTimeout(() => {
    creationTimedOut.value = true;
    isCreating.value = false;
  }, 4000);
  jukeboxClient.createBeatSprinter();
}

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeyDown);
  stopAudio();
  if (creationTimer) {
    clearTimeout(creationTimer);
    creationTimer = null;
  }
});

watch(
  () => props.isOpen,
  (open) => {
    if (!open) {
      stopAudio();
      isCreating.value = false;
      creationTimedOut.value = false;
      if (creationTimer) {
        clearTimeout(creationTimer);
        creationTimer = null;
      }
    } else {
      if (!isHost.value) {
        try {
          const saved = localStorage.getItem("beatsprinter_speaker_choice");
          if (!saved) {
            showSpeakerPrompt.value = true;
          }
        } catch {}
      }
      if (!bsState.value || bsState.value.status === "idle") {
        if (isHost.value) {
          isCreating.value = true;
          creationTimedOut.value = false;
          if (creationTimer) clearTimeout(creationTimer);
          creationTimer = setTimeout(() => {
            creationTimedOut.value = true;
            isCreating.value = false;
          }, 4000);
        }
      }
    }
  }
);

// Watch for song loading & audio playback transitions
watch(
  [() => bsState.value?.status, () => bsState.value?.currentTrack?.song.videoId],
  ([status, vid], [oldStatus, oldVid]) => {
    if (status && status !== "idle") {
      isCreating.value = false;
      creationTimedOut.value = false;
      if (creationTimer) {
        clearTimeout(creationTimer);
        creationTimer = null;
      }
    }

    if (status === "song_loading") {
      if (vid) {
        setupAudioBuffer();
      }
    } else if (status === "countdown") {
      if (vid && shouldPlayAudio.value && currentLoadedVideoId.value !== vid) {
        setupAudioBuffer();
      }
      if (oldStatus !== "countdown") {
        personaAudio.playTick(true);
      }
    } else if (status === "racing") {
      if (oldStatus !== "racing") {
        startRacingLoop();
      }
    } else if (
      status === "race_result" ||
      status === "game_over" ||
      status === "picking_song" ||
      status === "lobby"
    ) {
      stopAudio();
    }
  }
);

watch(
  () => bsState.value?.countdownLeft,
  (count) => {
    if (count !== null && count !== undefined && bsState.value?.status === "countdown") {
      personaAudio.playTick(true);
    }
  }
);

let audioReadyTimeout: ReturnType<typeof setTimeout> | null = null;

function setupAudioBuffer() {
  if (audioReadyTimeout) {
    clearTimeout(audioReadyTimeout);
    audioReadyTimeout = null;
  }

  const track = bsState.value?.currentTrack;
  if (!track?.song.videoId) {
    return;
  }

  if (shouldPlayAudio.value) {
    const vid = track.song.videoId;
    const streamUrl = getStreamUrl(vid, "yt");
    const targetStart = track.startTimeSec || 0;

    if (audioPlayer.value) {
      audioPlayer.value.volume = 1.0;
      let hasReported = false;
      const markReady = () => {
        if (hasReported) return;
        hasReported = true;
        if (audioReadyTimeout) {
          clearTimeout(audioReadyTimeout);
          audioReadyTimeout = null;
        }
        jukeboxClient.reportBeatSprinterAudioReady();
      };

      const onCanPlay = () => {
        if (!audioPlayer.value || currentLoadedVideoId.value !== vid) return;
        try {
          if (targetStart > 0 && Math.abs(audioPlayer.value.currentTime - targetStart) > 0.3) {
            audioPlayer.value.currentTime = targetStart;
          }
        } catch (e) {
          console.warn("[BeatSprinter] Seek error:", e);
        }
        markReady();
      };

      audioPlayer.value.addEventListener("canplay", onCanPlay, { once: true });
      audioPlayer.value.addEventListener(
        "loadedmetadata",
        () => {
          try {
            if (targetStart > 0 && audioPlayer.value) {
              audioPlayer.value.currentTime = targetStart;
            }
          } catch {}
        },
        { once: true }
      );
      audioPlayer.value.onerror = (e) => {
        console.warn("[BeatSprinter] Audio stream error, proceeding without blocking:", e);
        markReady();
      };

      // 4s timeout fallback so balapan never gets stuck
      audioReadyTimeout = setTimeout(() => {
        console.warn("[BeatSprinter] Audio buffer timeout fallback triggered");
        markReady();
      }, 4000);

      currentLoadedVideoId.value = vid;
      audioPlayer.value.src = streamUrl;
      audioPlayer.value.load();

      if (audioPlayer.value.readyState >= 2) {
        onCanPlay();
      }
    } else {
      jukeboxClient.reportBeatSprinterAudioReady();
    }
  } else {
    // Non-host speaker mode: immediately report ready
    jukeboxClient.reportBeatSprinterAudioReady();
  }
}

let raceAnimFrame: number | null = null;
let raceStartTimestamp = 0;

function startRacingLoop() {
  answeredGateIndices.value.clear();
  raceStartTimestamp = performance.now();

  if (shouldPlayAudio.value && audioPlayer.value) {
    audioPlayer.value.volume = 1.0;
    const vid = bsState.value?.currentTrack?.song.videoId;
    const startSec = bsState.value?.currentTrack?.startTimeSec || 0;

    // Safety fallback: ensure src is set and loaded if setupAudioBuffer was missed
    if (vid && (currentLoadedVideoId.value !== vid || !audioPlayer.value.src || audioPlayer.value.src.startsWith("data:"))) {
      currentLoadedVideoId.value = vid;
      audioPlayer.value.src = getStreamUrl(vid, "yt");
      audioPlayer.value.load();
    }

    try {
      if (Math.abs(audioPlayer.value.currentTime - startSec) > 0.4) {
        audioPlayer.value.currentTime = startSec;
      }
    } catch {}

    const playPromise = audioPlayer.value.play();
    if (playPromise) {
      playPromise
        .then(() => {
          isAutoplayBlocked.value = false;
        })
        .catch((err) => {
          console.warn("[BeatSprinter] Autoplay blocked, user gesture required:", err);
          isAutoplayBlocked.value = true;
        });
    }
  }

  const loop = () => {
    if (bsState.value?.status !== "racing") return;

    let elapsed: number;
    const startSec = bsState.value?.currentTrack?.startTimeSec || 0;
    if (
      shouldPlayAudio.value &&
      audioPlayer.value &&
      !audioPlayer.value.paused &&
      !isNaN(audioPlayer.value.currentTime)
    ) {
      elapsed = Math.max(0, audioPlayer.value.currentTime - startSec);
    } else {
      elapsed = (performance.now() - raceStartTimestamp) / 1000;
    }
    localAudioTime.value = elapsed;

    // Determine nearest active gate
    if (bsState.value?.currentTrack?.gates) {
      const gates = bsState.value.currentTrack.gates;
      const found = gates.find(
        (g) => elapsed >= g.windowStartSec && elapsed <= g.windowEndSec
      );
      activeGateIndex.value = found ? found.gateIndex : null;
    }

    raceAnimFrame = requestAnimationFrame(loop);
  };

  raceAnimFrame = requestAnimationFrame(loop);
}

function stopAudio() {
  if (raceAnimFrame) {
    cancelAnimationFrame(raceAnimFrame);
    raceAnimFrame = null;
  }
  if (audioReadyTimeout) {
    clearTimeout(audioReadyTimeout);
    audioReadyTimeout = null;
  }
  if (audioPlayer.value) {
    audioPlayer.value.pause();
    audioPlayer.value.removeAttribute("src");
    audioPlayer.value.load();
  }
  currentLoadedVideoId.value = null;
  isAutoplayBlocked.value = false;
}

function unblockAudio() {
  personaAudio.playCursor();
  if (audioPlayer.value) {
    audioPlayer.value.volume = 1.0;
    isAutoplayBlocked.value = false;
    const vid = bsState.value?.currentTrack?.song.videoId;
    const startSec = bsState.value?.currentTrack?.startTimeSec || 0;
    if (vid && (!audioPlayer.value.src || audioPlayer.value.src.startsWith("data:"))) {
      currentLoadedVideoId.value = vid;
      audioPlayer.value.src = getStreamUrl(vid, "yt");
      audioPlayer.value.load();
    }
    try {
      const targetTime = startSec + localAudioTime.value;
      if (Math.abs(audioPlayer.value.currentTime - targetTime) > 0.5) {
        audioPlayer.value.currentTime = targetTime;
      }
    } catch {}
    audioPlayer.value.play().catch((err) => {
      console.warn("[BeatSprinter] Unblock audio failed:", err);
    });
  }
}

function setAudioMode(mode: "host" | "self") {
  speakerChoice.value = mode;
  primeAudio();
  try {
    localStorage.setItem("beatsprinter_speaker_choice", mode);
  } catch {}
  jukeboxClient.setBeatSprinterAudioMode(mode);

  if (mode === "self" || (mode === "host" && isHost.value)) {
    if (
      bsState.value?.status === "racing" &&
      bsState.value.currentTrack?.song.videoId &&
      audioPlayer.value
    ) {
      audioPlayer.value.volume = 1.0;
      if (!audioPlayer.value.src || audioPlayer.value.src.startsWith("data:") || currentLoadedVideoId.value !== bsState.value.currentTrack.song.videoId) {
        currentLoadedVideoId.value = bsState.value.currentTrack.song.videoId;
        audioPlayer.value.src = getStreamUrl(bsState.value.currentTrack.song.videoId, "yt");
        const startSec = bsState.value.currentTrack.startTimeSec || 0;
        audioPlayer.value.currentTime = startSec + localAudioTime.value;
      }
      audioPlayer.value
        .play()
        .then(() => {
          isAutoplayBlocked.value = false;
        })
        .catch(() => {
          isAutoplayBlocked.value = true;
        });
    }
  } else if (!isHost.value && audioPlayer.value) {
    audioPlayer.value.pause();
    isAutoplayBlocked.value = false;
  }
}

function selectSpeakerMode(choice: "host" | "self") {
  showSpeakerPrompt.value = false;
  setAudioMode(choice);
}

function handleReportAudioIssue() {
  primeAudio();
  personaAudio.playCursor();
  jukeboxClient.reportBeatSprinterAudioIssue();
}

function handleSkipSongByHost() {
  primeAudio();
  personaAudio.playCursor();
  jukeboxClient.skipBeatSprinterSong();
}

// Player taps lane (0, 1, or 2)
function chooseLane(laneIndex: 0 | 1 | 2) {
  if (bsState.value?.status !== "racing" || !bsState.value.currentTrack) return;

  const gates = bsState.value.currentTrack.gates;
  const currentElapsed = localAudioTime.value;
  const gate = gates.find(
    (g) => currentElapsed >= g.windowStartSec && currentElapsed <= g.windowEndSec + 0.15
  );

  if (!gate) return;

  // Anti-spam: check if already answered for this gate
  if (answeredGateIndices.value.has(gate.gateIndex)) return;
  answeredGateIndices.value.add(gate.gateIndex);

  const reactionMs = Math.max(50, Math.round((currentElapsed - gate.windowStartSec) * 600));

  jukeboxClient.submitBeatSprinterGateResult({
    gateIndex: gate.gateIndex,
    chosenLane: laneIndex,
    reactionMs,
    clientAudioTime: currentElapsed,
  });

  const isCorrect = laneIndex === gate.correctLane;
  if (isCorrect) {
    personaAudio.playCriticalHit();
    triggerRating(reactionMs < 350 ? "PERFECT" : reactionMs < 650 ? "GREAT" : "GOOD");
  } else {
    personaAudio.playMiss();
    triggerRating("STUMBLE");
  }
}

function triggerRating(rating: "PERFECT" | "GREAT" | "GOOD" | "STUMBLE") {
  lastRating.value = rating;
  if (ratingTimer.value) clearTimeout(ratingTimer.value);
  ratingTimer.value = setTimeout(() => {
    lastRating.value = null;
  }, 900);
}

// Current active or upcoming gate info
const currentGate = computed<BeatSprinterGate | null>(() => {
  if (!bsState.value?.currentTrack) return null;
  const gates = bsState.value.currentTrack.gates;
  const elapsed = localAudioTime.value;
  return gates.find((g) => elapsed <= g.windowEndSec) || gates[0] || null;
});

// Relative position of approaching gate (0% = at top, 100% = right at the player)
const gateApproachPercent = computed(() => {
  if (!currentGate.value) return 0;
  const elapsed = localAudioTime.value;
  const totalWindow = currentGate.value.windowEndSec - currentGate.value.windowStartSec;
  if (totalWindow <= 0) return 0;
  const progress = (elapsed - currentGate.value.windowStartSec) / totalWindow;
  return Math.max(0, Math.min(100, progress * 100));
});

// Active lyric line in window
const currentLyricLine = computed(() => {
  if (!bsState.value?.currentTrack) return null;
  const lines = bsState.value.currentTrack.lyricsLines;
  const elapsed = localAudioTime.value;
  const line = [...lines].reverse().find((l) => elapsed >= l.time);
  return line || lines[0] || null;
});

// Ranking list for race progress bar
const raceSortedRacers = computed(() => {
  if (!bsState.value) return [];
  return Object.values(bsState.value.players).sort(
    (a, b) => b.distanceMeters - a.distanceMeters
  );
});
</script>

<template>
  <Teleport to="body">
    <transition name="zz-modal">
      <div
        v-if="isOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 select-none overflow-y-auto"
        @click="primeAudio"
      >
        <!-- Backdrop -->
        <div class="fixed inset-0 bg-[#090b10]/90 backdrop-blur-md" @click="emit('close')">
          <div class="absolute inset-0 opacity-20 zz-grid-bg"></div>
        </div>

        <!-- Hidden Audio Player for Room / Headset Audio -->
        <audio ref="audioPlayer" class="hidden" preload="auto"></audio>

        <!-- Main Modal Window (0° Un-skewed) -->
        <div
          ref="modalRef"
          role="dialog"
          class="relative z-10 w-full max-w-4xl min-h-[380px] sm:min-h-[460px] rounded-2xl bg-[#11141d] border border-white/15 p-3.5 sm:p-5 flex flex-col gap-3 shadow-[0_24px_64px_rgba(0,0,0,0.85)] max-h-[92vh] my-auto overflow-visible"
        >
          <!-- Corner Badge -->
          <div
            class="absolute -top-3.5 left-4 bg-[#00f0ff] text-[#090b10] border border-[#090b10] px-3 py-1 rounded-md font-mono font-black text-[10px] sm:text-xs uppercase tracking-widest shadow-[0_4px_14px_rgba(0,240,255,0.3)] z-20 pointer-events-none"
          >
            🏎️ BEAT SPRINTER // GRAND PRIX
          </div>

          <!-- Top Navigation Bar -->
          <div class="flex items-center justify-between border-b border-white/10 pb-2.5 pt-2">
            <div class="flex items-center gap-2.5">
              <span class="w-2.5 h-2.5 rounded-full bg-[#00f0ff] animate-ping"></span>
              <div class="flex flex-col">
                <div class="flex items-baseline gap-2">
                  <h2 class="text-base sm:text-xl font-black uppercase text-white tracking-wide font-display">
                    BEAT SPRINTER
                  </h2>
                  <span class="text-xs font-mono text-[#00f0ff]">
                    [RACE {{ bsState?.currentRace || 1 }}/{{ bsState?.totalRaces || 3 }}]
                  </span>
                </div>
                <span class="text-[10px] font-mono text-slate-400">
                  3-LANE NITRO LYRIC GRAND PRIX
                </span>
              </div>
            </div>

            <!-- Right Controls: Audio Mode Switcher, Skip Song, Report Audio & Close -->
            <div class="flex items-center gap-1.5 sm:gap-2">
              <!-- Quick Audio Output Switcher (Host Speaker vs HP Audio) -->
              <button
                type="button"
                @click="setAudioMode(myPlayer?.audioOutputMode === 'self' ? 'host' : 'self')"
                class="px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                :class="
                  myPlayer?.audioOutputMode === 'self'
                    ? 'bg-[#00f0ff] text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
                    : 'bg-[#090b10] hover:bg-white/10 text-slate-300 border-white/15'
                "
                :title="
                  isHost
                    ? 'Host acts as the main room speaker (Click to play on this device)'
                    : myPlayer?.audioOutputMode === 'self'
                    ? 'Self Speaker ON: Audio playing on this device (Click to switch to Room Speakers)'
                    : 'Listening via Room Speakers (Click to switch to Self Speaker)'
                "
              >
                <span>{{ myPlayer?.audioOutputMode === 'self' ? '🎧' : '🔊' }}</span>
                <span class="uppercase text-[10px] tracking-wider">
                  {{ myPlayer?.audioOutputMode === 'self' ? 'SELF SPEAKER' : 'ROOM AUDIO' }}
                </span>
              </button>

              <!-- Host Only: Skip Broken/Missing Audio Song Button -->
              <button
                v-if="isHost && isActiveSongPhase"
                type="button"
                @click="handleSkipSongByHost"
                class="px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-mono font-black flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                :class="
                  audioIssueReports.length > 0
                    ? 'bg-[#ffb800] hover:bg-white text-[#090b10] border-[#ffb800] animate-pulse'
                    : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
                "
                title="No audio or broken clip? Skip this track and pick a new one without penalty"
              >
                <span>⏭️</span>
                <span class="uppercase text-[10px] tracking-wider">SKIP SONG</span>
                <span
                  v-if="audioIssueReports.length > 0"
                  class="px-1.5 py-0.2 rounded-full bg-[#ff3366] text-white text-[9px] font-black"
                >
                  {{ audioIssueReports.length }}!
                </span>
              </button>

              <!-- Player Only: Report Audio Issue Button -->
              <button
                v-else-if="!isHost && isActiveSongPhase"
                type="button"
                :disabled="hasReportedAudioIssue"
                @click="handleReportAudioIssue"
                class="px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                :class="
                  hasReportedAudioIssue
                    ? 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/50 cursor-default'
                    : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
                "
                :title="hasReportedAudioIssue ? 'Report sent to Host' : 'Let the Host know the music isn\'t playing'"
              >
                <span>{{ hasReportedAudioIssue ? '✓' : '🔇' }}</span>
                <span class="uppercase text-[10px] tracking-wider">
                  {{ hasReportedAudioIssue ? 'REPORTED' : 'NO AUDIO?' }}
                </span>
              </button>

              <!-- Controller Back / Close Button -->
              <button
                type="button"
                class="h-8 px-3 rounded-lg bg-[#ff3366]/15 hover:bg-[#ff3366] text-[#ff3366] hover:text-white border border-[#ff3366]/40 font-black text-xs uppercase flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                @click="emit('close')"
              >
                <span>CLOSE</span>
                <span class="text-[10px] bg-[#090b10] text-slate-300 px-1 rounded">ESC</span>
              </button>
            </div>
          </div>

          <!-- Host Alert Banner when Players report missing audio -->
          <div
            v-if="isHost && isActiveSongPhase && audioIssueReports.length > 0"
            class="p-2.5 rounded-xl bg-[#ffb800] text-[#090b10] flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0"
          >
            <div class="flex items-center gap-2 text-xs font-black">
              <span class="text-base">🔇</span>
              <span>
                Player Alert ({{ audioIssueReports.map((r) => r.nickname).join(', ') }}): Audio isn't playing!
              </span>
            </div>
            <button
              type="button"
              class="px-3 py-1 rounded-lg bg-[#090b10] hover:bg-white text-white hover:text-[#090b10] font-black text-xs uppercase cursor-pointer active:scale-95 shrink-0"
              @click="handleSkipSongByHost"
            >
              ⏭️ Skip Track Now
            </button>
          </div>

          <!-- Autoplay Blocked Banner if applicable -->
          <div
            v-if="isAutoplayBlocked && shouldPlayAudio"
            class="p-2.5 rounded-xl bg-[#ff3366] text-white flex items-center justify-between gap-2 animate-bounce shrink-0"
          >
            <div class="flex items-center gap-2 text-xs font-black">
              <span>🔊</span>
              <span>Browser blocked autoplay! Tap to unmute the track:</span>
            </div>
            <button
              type="button"
              class="px-3 py-1 rounded-lg bg-white text-[#090b10] font-black text-xs uppercase cursor-pointer active:scale-95 shrink-0"
              @click="unblockAudio"
            >
              Unmute Audio 🎵
            </button>
          </div>

          <!-- VIEW 0: INITIALIZING / IDLE / CONNECTING -->
          <div
            v-if="!bsState || bsState.status === 'idle'"
            class="flex-1 flex flex-col items-center justify-center gap-5 py-8 text-center"
          >
            <!-- Animated Icon / Spinner -->
            <div class="relative flex items-center justify-center">
              <div
                class="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-4 border-[#00f0ff] border-t-transparent animate-spin shadow-[0_0_20px_rgba(0,240,255,0.35)]"
              ></div>
              <span class="absolute text-2xl sm:text-3xl animate-bounce">🏎️</span>
            </div>

            <!-- Status Text -->
            <div class="flex flex-col gap-1.5 max-w-md px-4">
              <h3 class="text-lg sm:text-2xl font-black uppercase text-white tracking-wider font-display">
                {{
                  creationTimedOut
                    ? 'LOBBY TAKING TOO LONG TO RESPOND'
                    : isHost
                    ? 'SETTING UP GRAND PRIX LOBBY...'
                    : 'WAITING FOR RACE LOBBY...'
                }}
              </h3>
              <p class="text-xs sm:text-sm font-mono text-slate-300">
                <template v-if="creationTimedOut">
                  Server didn't respond in time. Make sure your connection is active and you have Host or DJ access.
                </template>
                <template v-else-if="isHost">
                  Connecting to the race server and setting up the 3-lane track for the room...
                </template>
                <template v-else>
                  No Beat Sprinter tournament is open yet. Ask the Host or DJ to start one!
                </template>
              </p>
            </div>

            <!-- Action Buttons -->
            <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                v-if="isHost"
                type="button"
                class="px-5 py-2.5 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                @click="handleCreateLobby"
              >
                <span>{{ creationTimedOut ? '⚡ RETRY OPENING LOBBY' : '🏁 OPEN LOBBY NOW' }}</span>
              </button>

              <button
                type="button"
                class="px-4 py-2 rounded-xl bg-[#161a25] hover:bg-[#ff3366] hover:text-white text-slate-300 border border-white/15 font-black text-xs uppercase cursor-pointer transition-all active:scale-95"
                @click="emit('close')"
              >
                CLOSE (ESC)
              </button>
            </div>
          </div>

          <!-- VIEW 1: LOBBY -->
          <div
            v-else-if="bsState?.status === 'lobby'"
            class="flex flex-col gap-4 overflow-y-auto max-h-[75vh] py-1"
          >
            <!-- Grand Prix Config Box -->
            <div class="p-3.5 rounded-xl bg-[#090b10] border border-white/15 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div class="flex flex-col">
                <span class="text-xs font-black uppercase text-white">TOURNAMENT FORMAT</span>
                <span class="text-[10px] font-mono text-slate-400">Pick how many races to decide the Room Trophy winner</span>
              </div>

              <!-- Total Races Selector (Host Only) -->
              <div class="flex items-center gap-1.5">
                <button
                  v-for="races in [1, 3, 5]"
                  :key="races"
                  type="button"
                  :disabled="!isHost"
                  :class="[
                    'px-3 py-1.5 rounded-lg font-black text-xs border uppercase transition-all font-mono',
                    bsState.totalRaces === races
                      ? 'bg-[#00f0ff] text-[#090b10] border-[#00f0ff]'
                      : 'bg-[#161a25] text-slate-400 border-white/15 hover:text-white',
                    !isHost ? 'opacity-80 cursor-default' : 'cursor-pointer'
                  ]"
                  @click="primeAudio(); jukeboxClient.setBeatSprinterTotalRaces(races)"
                >
                  {{ races }} RACE{{ races > 1 ? 'S' : '' }}
                </button>
              </div>
            </div>

            <!-- Audio Output Mode Toggle -->
            <div class="p-3.5 rounded-xl bg-[#090b10] border border-white/15 flex items-center justify-between gap-2">
              <div class="flex flex-col">
                <span class="text-xs font-black uppercase text-white">AUDIO OUTPUT</span>
                <span class="text-[10px] font-mono text-slate-400">
                  {{
                    isHost
                      ? 'Host computer acts as the main room speaker'
                      : myPlayer?.audioOutputMode === 'self'
                      ? 'Audio plays directly on your phone or laptop'
                      : 'Listen together via the main room speakers (Instant)'
                  }}
                </span>
              </div>

              <div class="flex gap-1.5">
                <button
                  type="button"
                  :class="[
                    'px-2.5 py-1.5 rounded-lg text-xs font-black uppercase border cursor-pointer',
                    myPlayer?.audioOutputMode === 'host' ? 'bg-[#00f0ff] text-[#090b10] border-[#00f0ff]' : 'bg-[#161a25] text-slate-400 border-white/15'
                  ]"
                  @click="setAudioMode('host')"
                >
                  ROOM SPEAKERS
                </button>
                <button
                  type="button"
                  :class="[
                    'px-2.5 py-1.5 rounded-lg text-xs font-black uppercase border cursor-pointer',
                    myPlayer?.audioOutputMode === 'self' ? 'bg-[#00f0ff] text-[#090b10] border-white shadow-[2px_2px_0px_#000]' : 'bg-[#161a25] text-slate-400 border-white/15'
                  ]"
                  @click="setAudioMode('self')"
                >
                  🎧 SELF SPEAKER
                </button>
              </div>
            </div>

            <!-- Racers Roster Grid -->
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-black text-slate-300 uppercase">
                  REGISTERED RACERS ({{ sortedPlayers.length }})
                </span>
                <span class="text-[10px] font-mono text-[#00f0ff]">
                  Race 1: Random Pick // Race 2+: Last Place Picks the Track
                </span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                <div
                  v-for="p in sortedPlayers"
                  :key="p.id"
                  class="p-2.5 rounded-xl bg-[#161a25] border flex items-center justify-between gap-2"
                  :class="p.audioOutputMode === 'self' ? 'border-[#00f0ff]/80 bg-[#00f0ff]/10 shadow-[0_0_14px_rgba(0,240,255,0.14)]' : 'border-white/15'"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-base">🏎️</span>
                    <div class="flex flex-col min-w-0 gap-0.5">
                      <span class="text-xs font-black text-white truncate">
                        {{ p.nickname }}
                      </span>
                      <div class="flex items-center gap-1 flex-wrap">
                        <span v-if="p.isHost" class="text-[9px] font-mono text-[#ffb800] font-bold">HOST DJ</span>
                        <span
                          v-if="p.audioOutputMode === 'self'"
                          class="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] border border-white text-[9px] font-mono font-black uppercase tracking-wider"
                        >
                          <span>🎧</span>
                          <span>SELF SPEAKER</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <span
                    :class="[
                      'px-2 py-0.5 rounded text-[9px] font-mono font-black uppercase shrink-0',
                      p.isReady ? 'bg-[#d4ff00] text-[#090b10]' : 'bg-[#ff3366]/15 text-[#ff3366] border border-[#ff3366]/40'
                    ]"
                  >
                    {{ p.isReady ? 'READY' : 'WAITING' }}
                  </span>
                </div>
              </div>
            </div>

            <!-- Lobby Action Footer -->
            <div class="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                :class="[
                  'flex-1 h-11 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all',
                  myPlayer?.isReady ? 'bg-[#d4ff00] text-[#090b10] hover:bg-white' : 'bg-[#ffb800] text-[#090b10] hover:bg-white'
                ]"
                @click="primeAudio(); jukeboxClient.setBeatSprinterReady(!myPlayer?.isReady)"
              >
                <span>{{ myPlayer?.isReady ? 'UNREADY' : 'READY TO RACE! ⚡' }}</span>
              </button>

              <button
                v-if="isHost"
                type="button"
                class="flex-1 h-11 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); jukeboxClient.startBeatSprinter()"
              >
                <span>START GRAND PRIX 🏁</span>
              </button>
            </div>
          </div>

          <!-- VIEW 2: PICKING SONG -->
          <div
            v-else-if="bsState?.status === 'picking_song'"
            class="flex flex-col items-center justify-center gap-4 py-8 text-center"
          >
            <!-- Badge: Loser Picks Next Comeback Highlight -->
            <div
              v-if="bsState.currentRace > 1"
              class="px-3 py-1 rounded-lg bg-[#ffb800] text-[#090b10] font-black text-xs uppercase animate-bounce"
            >
              🔥 COMEBACK ADVANTAGE (LAST PLACE PICKS)!
            </div>

            <div class="flex flex-col gap-1">
              <h3 class="text-xl sm:text-2xl font-black uppercase text-white font-display">
                {{ isPicker ? "IT'S YOUR TURN TO PICK A TRACK!" : `WAITING FOR ${pickerPlayer?.nickname || 'RACER'} TO PICK A TRACK...` }}
              </h3>
              <span class="text-xs font-mono text-[#00f0ff]">
                RACE {{ bsState.currentRace }} OF {{ bsState.totalRaces }}
              </span>
            </div>

            <!-- Picker Actions -->
            <div v-if="isPicker" class="flex flex-wrap items-center gap-3 w-full max-w-md pt-2">
              <button
                type="button"
                class="flex-1 h-12 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); isSongPickerOpen = true"
              >
                <span>🎵 PICK A SONG FROM CATALOG</span>
              </button>
              <button
                type="button"
                class="h-12 px-4 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider flex items-center justify-center cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); jukeboxClient.randomBeatSprinterSong()"
              >
                <span>🎲 RANDOM</span>
              </button>
            </div>

            <!-- Host Fallback Action if picker is AFK -->
            <div v-else-if="isHost" class="flex flex-col items-center gap-2 pt-2">
              <span class="text-xs font-mono text-slate-400">
                Racer is choosing a song. Host can pick one randomly if needed:
              </span>
              <button
                type="button"
                class="px-4 py-2 rounded-xl bg-[#ffb800] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); jukeboxClient.randomBeatSprinterSong()"
              >
                <span>🎲 RANDOMIZE SONG (HOST)</span>
              </button>
            </div>

            <div v-else class="text-xs font-mono text-slate-400 animate-pulse">
              Line up at the starting grid... Music starts any second!
            </div>
          </div>

          <!-- VIEW 3: SONG LOADING (AUDIO BUFFER BARRIER) -->
          <div
            v-else-if="bsState?.status === 'song_loading'"
            class="flex flex-col items-center justify-center gap-4 py-8 text-center"
          >
            <div class="w-12 h-12 border-4 border-[#00f0ff] border-t-transparent rounded-full animate-spin"></div>
            <div class="flex flex-col gap-1">
              <h3 class="text-lg font-black uppercase text-white font-display">
                SETTING UP THE 3-LANE ARENA...
              </h3>
              <span class="text-xs font-mono text-slate-400">
                {{ bsState.currentTrack?.song.title }} — {{ bsState.currentTrack?.song.artist }}
              </span>
            </div>
          </div>

          <!-- VIEW 4: COUNTDOWN (3.. 2.. 1.. GO!) -->
          <div
            v-else-if="bsState?.status === 'countdown'"
            class="flex flex-col items-center justify-center gap-4 py-12 text-center"
          >
            <div class="text-7xl sm:text-9xl font-black text-[#d4ff00] drop-shadow-[0_0_24px_rgba(212,255,0,0.45)] animate-ping font-mono">
              {{ bsState.countdownLeft }}
            </div>
            <span class="text-sm font-mono text-[#00f0ff] tracking-widest uppercase">
              THUMBS READY // TAKE YOUR LANES!
            </span>
          </div>

          <!-- VIEW 5: ACTIVE RACING ARENA (NO SPOILERS, ANTI-SPAM PROTECTED) -->
          <div
            v-else-if="bsState?.status === 'racing'"
            class="flex flex-col gap-2.5 flex-1 min-h-0"
          >
            <!-- 1. Top Section: Live Race Overview & Lyric Banner (MASKED NO SPOILER) -->
            <div class="bg-[#090b10] border border-white/15 rounded-xl p-2.5 flex flex-col gap-1.5 shrink-0">
              <!-- Racers Mini Progress Bar -->
              <div class="flex items-center gap-2">
                <span class="text-[10px] font-mono text-slate-400 shrink-0">TRACK</span>
                <div class="relative flex-1 h-3.5 bg-[#161a25] border border-white/20 rounded-full overflow-hidden">
                  <div
                    v-for="racer in raceSortedRacers"
                    :key="racer.id"
                    class="absolute top-0 bottom-0 w-2.5 rounded-full transition-all duration-200"
                    :style="{
                      left: `${Math.min(96, (racer.distanceMeters / (bsState.currentTrack?.trackLengthMeters || 1000)) * 100)}%`,
                      backgroundColor: racer.id === currentClientId ? '#00f0ff' : '#ff3366',
                      border: '1px solid white'
                    }"
                    :title="racer.nickname"
                  ></div>
                </div>
                <span class="text-[10px] font-mono text-[#00f0ff] shrink-0">FINISH 🏁</span>
              </div>

              <!-- Live Lyric Banner with Target MASKED: [ _____ ] -->
              <div class="flex flex-col items-center text-center px-1">
                <span class="text-[11px] sm:text-xs text-white font-medium">
                  <span v-if="currentGate">
                    {{ currentGate.contextBefore }}
                    <span class="px-2.5 py-0.5 bg-[#d4ff00]/15 text-[#d4ff00] font-black border border-[#d4ff00]/45 rounded font-mono tracking-widest">
                      [ _____ ]
                    </span>
                    {{ currentGate.contextAfter }}
                  </span>
                  <span v-else>
                    {{ currentLyricLine?.text || 'Feeling the rhythm...' }}
                  </span>
                </span>
              </div>

              <!-- HUD Stats: Speedometer, Combo, Score -->
              <div class="flex items-center justify-between text-[10px] font-mono pt-1 border-t border-white/10">
                <span class="text-[#ffb800] font-bold">
                  🔥 COMBO: {{ myPlayer?.combo || 0 }}x
                </span>
                <span v-if="myPlayer?.isSlipstreamActive" class="text-[#00f0ff] font-bold animate-pulse">
                  💨 SLIPSTREAM (+25% SPEED)
                </span>
                <span class="text-[#d4ff00] font-bold">
                  SCORE: {{ myPlayer?.raceScore || 0 }}
                </span>
              </div>
            </div>

            <!-- 2. Center Section: 3-Lane Highway Visualizer -->
            <div class="relative flex-1 bg-gradient-to-b from-[#090b10] to-[#161a25] border border-white/20 rounded-xl overflow-hidden flex flex-col justify-between p-3 min-h-[160px] sm:min-h-[220px]">
              <!-- 3 Lane Road Lines -->
              <div class="absolute inset-0 grid grid-cols-3 pointer-events-none">
                <div class="border-r border-dashed border-white/15"></div>
                <div class="border-r border-dashed border-white/15"></div>
                <div></div>
              </div>

              <!-- Rating Popup Alert -->
              <div
                v-if="lastRating"
                class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 font-black text-2xl sm:text-4xl tracking-wider animate-ping pointer-events-none font-display"
                :class="{
                  'text-[#d4ff00] drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]': lastRating === 'PERFECT',
                  'text-[#00f0ff] drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]': lastRating === 'GREAT',
                  'text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]': lastRating === 'GOOD',
                  'text-[#ff3366] drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]': lastRating === 'STUMBLE',
                }"
              >
                {{ lastRating }}!
              </div>

              <!-- Approaching Gate on 3 Lanes (Neutral styling, no spoilers) -->
              <div
                v-if="currentGate"
                class="absolute left-0 right-0 grid grid-cols-3 gap-2 px-2 transition-all duration-100 z-10"
                :style="{ top: `${Math.min(75, gateApproachPercent)}%` }"
              >
                <div
                  v-for="(word, laneIdx) in currentGate.lanes"
                  :key="laneIdx"
                  class="p-1.5 sm:p-2 bg-[#090b10]/90 border border-white/25 text-slate-100 text-center rounded-lg shadow-sm"
                >
                  <span class="text-xs sm:text-sm font-black uppercase truncate block">
                    {{ word }}
                  </span>
                </div>
              </div>

              <!-- Player Runner Indicator at Bottom of Chosen Lane -->
              <div class="relative z-10 grid grid-cols-3 gap-2 px-2 mt-auto">
                <div
                  v-for="laneIdx in [0, 1, 2]"
                  :key="laneIdx"
                  class="flex flex-col items-center justify-center py-1"
                >
                  <div
                    v-if="myPlayer?.lane === laneIdx"
                    class="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-[#00f0ff] text-[#090b10] flex items-center justify-center font-black text-xl shadow-[0_0_20px_rgba(0,240,255,0.4)] animate-bounce"
                  >
                    🏎️
                  </div>
                  <div v-else class="w-2 h-2 rounded-full bg-white/20"></div>
                </div>
              </div>
            </div>

            <!-- 3. Bottom Section: 3 Huge Thumb Buttons (A / S / D) with Anti-Spam Gate Lock -->
            <div class="grid grid-cols-3 gap-2 shrink-0">
              <button
                v-for="(laneIdx, i) in ([0, 1, 2] as const)"
                :key="laneIdx"
                type="button"
                :disabled="Boolean(currentGate && answeredGateIndices.has(currentGate.gateIndex))"
                :class="[
                  'h-14 sm:h-16 rounded-xl font-black flex flex-col items-center justify-center transition-all border',
                  currentGate && answeredGateIndices.has(currentGate.gateIndex)
                    ? myPlayer?.lane === laneIdx
                      ? 'bg-[#00f0ff] text-[#090b10] border-[#00f0ff] scale-[0.98]'
                      : 'bg-[#090b10] text-slate-500 border-white/10 opacity-50 cursor-not-allowed'
                    : 'bg-[#161a25] hover:bg-[#00f0ff] hover:text-[#090b10] text-white border-white/20 cursor-pointer active:scale-95'
                ]"
                @click="chooseLane(laneIdx)"
              >
                <span class="text-xs sm:text-sm uppercase truncate px-1">
                  {{ currentGate ? currentGate.lanes[laneIdx] : (['LEFT', 'CENTER', 'RIGHT'][laneIdx]) }}
                </span>
                <span
                  class="text-[9px] font-mono opacity-80"
                  :class="myPlayer?.lane === laneIdx ? 'text-[#090b10]' : 'text-[#00f0ff]'"
                >
                  [{{ ['A', 'S', 'D'][laneIdx] }}] / {{ ['⬅️', '⬇️', '➡️'][laneIdx] }}
                </span>
              </button>
            </div>
          </div>

          <!-- VIEW 6: RACE RESULT -->
          <div
            v-else-if="bsState?.status === 'race_result'"
            class="flex flex-col gap-3 py-2 overflow-y-auto max-h-[75vh]"
          >
            <div class="text-center">
              <h3 class="text-xl sm:text-2xl font-black uppercase text-[#d4ff00] font-display">
                RACE {{ bsState.currentRace }} RESULTS // GRAND PRIX
              </h3>
              <span class="text-xs font-mono text-slate-400">Race points have been added to the Trophy standings</span>
            </div>

            <!-- Standings Table -->
            <div class="flex flex-col gap-2">
              <div
                v-for="racer in raceSortedRacers"
                :key="racer.id"
                class="p-3 rounded-xl bg-[#161a25] border border-white/10 flex items-center justify-between gap-2"
              >
                <div class="flex items-center gap-3">
                  <span class="w-6 text-center font-black font-mono text-base text-[#ffb800]">
                    #{{ racer.raceRank || '-' }}
                  </span>
                  <div class="flex flex-col">
                    <span class="text-xs font-black text-white">{{ racer.nickname }}</span>
                    <span class="text-[10px] font-mono text-slate-400">
                      Perfect: {{ racer.perfectCount }} | Great: {{ racer.greatCount }} | Miss: {{ racer.missCount }}
                    </span>
                  </div>
                </div>

                <div class="flex items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-black font-mono text-xs">
                    +{{ racer.cupScore }} PTS
                  </span>
                </div>
              </div>
            </div>

            <!-- Host Next Race Button -->
            <div v-if="isHost" class="pt-2">
              <button
                type="button"
                class="w-full h-11 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); jukeboxClient.nextBeatSprinterRace()"
              >
                NEXT RACE 🏁
              </button>
            </div>
          </div>

          <!-- VIEW 7: GAME OVER / FINAL PODIUM -->
          <div
            v-else-if="bsState?.status === 'game_over'"
            class="flex flex-col items-center justify-center gap-4 py-4 text-center overflow-y-auto max-h-[75vh]"
          >
            <div class="flex flex-col">
              <span class="text-4xl animate-bounce">🏆</span>
              <h3 class="text-2xl sm:text-3xl font-black uppercase text-[#ffb800] font-display">
                GRAND PRIX CHAMPIONS!
              </h3>
              <span class="text-xs font-mono text-[#00f0ff]">FINAL TOURNAMENT PODIUM</span>
            </div>

            <!-- Top 3 Podium Cards -->
            <div class="flex items-end justify-center gap-2 sm:gap-4 w-full max-w-lg pt-4">
              <!-- 2nd Place -->
              <div
                v-if="bsState.podium && bsState.podium[1]"
                class="flex-1 bg-[#161a25] border border-slate-400/50 p-3 flex flex-col items-center gap-1 rounded-t-xl"
              >
                <span class="text-2xl">🥈</span>
                <span class="text-xs font-black text-white truncate max-w-[100px]">
                  {{ bsState.podium[1].nickname }}
                </span>
                <span class="text-[10px] font-mono text-[#00f0ff]">
                  {{ bsState.podium[1].cupScore }} PTS
                </span>
                <div class="h-12 w-full bg-slate-400/15 border-t border-slate-300/40 flex items-center justify-center font-black">
                  #2
                </div>
              </div>

              <!-- 1st Place (Center & Highest) -->
              <div
                v-if="bsState.podium && bsState.podium[0]"
                class="flex-1 bg-[#ffb800]/15 border border-[#ffb800] p-4 flex flex-col items-center gap-1 rounded-t-xl shadow-[0_0_24px_rgba(255,184,0,0.2)]"
              >
                <span class="text-3xl animate-bounce">👑</span>
                <span class="text-sm font-black text-[#ffb800] truncate max-w-[120px]">
                  {{ bsState.podium[0].nickname }}
                </span>
                <span class="text-xs font-mono text-[#d4ff00] font-bold">
                  {{ bsState.podium[0].cupScore }} PTS
                </span>
                <div class="h-20 w-full bg-[#ffb800]/20 border-t border-[#ffb800] flex items-center justify-center font-black text-lg text-[#ffb800]">
                  #1
                </div>
              </div>

              <!-- 3rd Place -->
              <div
                v-if="bsState.podium && bsState.podium[2]"
                class="flex-1 bg-[#161a25] border border-amber-700/60 p-3 flex flex-col items-center gap-1 rounded-t-xl"
              >
                <span class="text-2xl">🥉</span>
                <span class="text-xs font-black text-white truncate max-w-[100px]">
                  {{ bsState.podium[2].nickname }}
                </span>
                <span class="text-[10px] font-mono text-[#ff3366]">
                  {{ bsState.podium[2].cupScore }} PTS
                </span>
                <div class="h-8 w-full bg-amber-700/15 border-t border-amber-700/50 flex items-center justify-center font-black">
                  #3
                </div>
              </div>
            </div>

            <!-- Rematch Actions -->
            <div v-if="isHost" class="flex gap-2 w-full max-w-md pt-2">
              <button
                type="button"
                class="flex-1 h-11 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                @click="primeAudio(); jukeboxClient.rematchBeatSprinter()"
              >
                RACE AGAIN ⚡
              </button>
              <button
                type="button"
                class="h-11 px-4 rounded-xl bg-[#ff3366] hover:bg-white hover:text-[#090b10] text-white font-black text-xs uppercase cursor-pointer active:scale-95 transition-all"
                @click="jukeboxClient.closeBeatSprinter()"
              >
                FINISH
              </button>
            </div>
          </div>

          <!-- First Time Speaker Prompt Modal for Clients -->
          <div
            v-if="showSpeakerPrompt && !isHost"
            class="absolute inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#090b10]/90 backdrop-blur-md"
          >
            <div
              class="w-full max-w-md p-5 sm:p-6 rounded-2xl bg-[#11141d] border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.85)] flex flex-col text-center space-y-4"
            >
              <div class="flex flex-col items-center">
                <span class="text-3xl mb-1">🎧</span>
                <h3 class="text-lg sm:text-xl font-black uppercase text-white tracking-wide font-display">
                  CHOOSE AUDIO OUTPUT
                </h3>
                <p class="text-xs font-mono text-slate-400 mt-1">
                  How would you like to listen to Beat Sprinter?
                </p>
              </div>

              <div class="flex flex-col gap-2.5">
                <button
                  type="button"
                  class="w-full py-3 px-4 rounded-xl bg-[#161a25] hover:bg-white hover:text-[#090b10] text-white border border-white/15 font-black text-xs uppercase flex items-center justify-between cursor-pointer transition-all active:scale-95"
                  @click="selectSpeakerMode('host')"
                >
                  <div class="flex items-center gap-2 text-left">
                    <span class="text-lg">🔊</span>
                    <div class="flex flex-col">
                      <span>ROOM SPEAKERS</span>
                      <span class="text-[9px] font-normal opacity-70">Listen together via the Host speakers</span>
                    </div>
                  </div>
                  <span class="text-[10px] font-mono">SELECT</span>
                </button>

                <button
                  type="button"
                  class="w-full py-3 px-4 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase flex items-center justify-between cursor-pointer transition-all active:scale-95"
                  @click="selectSpeakerMode('self')"
                >
                  <div class="flex items-center gap-2 text-left">
                    <span class="text-lg">🎧</span>
                    <div class="flex flex-col">
                      <span>SELF SPEAKER</span>
                      <span class="text-[9px] font-normal opacity-80">Play audio directly on your phone or headphones</span>
                    </div>
                  </div>
                  <span class="text-[10px] font-mono">SELECT</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Child Modal: Song Picker Modal -->
        <BeatSprinterSongPickerModal
          :isOpen="isSongPickerOpen"
          @close="isSongPickerOpen = false"
          @selectSong="primeAudio(); jukeboxClient.selectBeatSprinterSong($event)"
          @randomSong="primeAudio(); jukeboxClient.randomBeatSprinterSong()"
        />
      </div>
    </transition>
  </Teleport>
</template>

<style scoped>
.zz-modal-enter-active,
.zz-modal-leave-active {
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.zz-modal-enter-from,
.zz-modal-leave-to {
  opacity: 0;
  transform: scale(0.96) translateY(12px);
}
</style>
