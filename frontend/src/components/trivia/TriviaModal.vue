<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { getStreamUrl } from "../../shared/api.ts";
import type { TriviaOption, TriviaPlayer } from "../../shared/types.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import UiIcon from "../UiIcon.vue";
import JukeChanMini from "../mascot/JukeChanMini.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

const triviaState = computed(() => jukeboxClient.triviaState.value);
const myClientId = computed(() => jukeboxClient.clientId.value);
const isHost = computed(() => {
  return jukeboxClient.isAdmin.value || triviaState.value?.hostClientId === myClientId.value;
});

// Status apakah Host ikut bermain sebagai peserta
const isHostPlaying = computed(() => Boolean(triviaState.value?.isHostPlaying));

// Status apakah pengguna saat ini berpartisipasi sebagai pemain yang menjawab soal
const isPlayerParticipating = computed(() => {
  if (isHost.value) {
    return isHostPlaying.value;
  }
  return true;
});

const myPlayer = computed<TriviaPlayer | undefined>(() => {
  if (!triviaState.value || !myClientId.value) return undefined;
  return triviaState.value.players[myClientId.value];
});

const isReady = computed(() => Boolean(myPlayer.value?.isReady));
const hasAnswered = computed(() => Boolean(myPlayer.value?.hasAnswered));
const selectedOptionId = computed(() => myPlayer.value?.selectedOptionId);

const playersList = computed(() => {
  if (!triviaState.value) return [];
  return Object.values(triviaState.value.players);
});

// Hitung berapa pemain yang telah menjawab pada ronde ini
const answeredCount = computed(() => {
  return playersList.value.filter((p) => p.hasAnswered).length;
});

const currentRound = computed(() => triviaState.value?.currentRound);
const roundResult = computed(() => triviaState.value?.roundResult);
const podium = computed(() => triviaState.value?.podium || []);

const audioIssueReports = computed(() => {
  return triviaState.value?.audioIssueReports || [];
});

const hasReportedAudioIssue = computed(() => {
  if (!myClientId.value) return false;
  return audioIssueReports.value.some((r) => r.playerId === myClientId.value);
});

// Category label helper
const categoryLabel = computed(() => {
  const cat = triviaState.value?.settings.categoryId;
  switch (cat) {
    case "room-vibe": return "Room Queue & Vibe";
    case "pop-indo": return "2000s Indo Pop";
    case "indie-indo": return "Modern Indo Hits & Indie";
    case "rock-indo": return "Indonesian Rock";
    case "western-hits":
    case "western-classics": return "Western Classics";
    case "hits-00s": return "2000s Global Throwbacks";
    case "anime-jp": return "Anime OST & J-Pop";
    case "kpop": return "K-Pop Super Hits";
    case "office-history": return "Room Favorites";
    default: return "Top Hits";
  }
});

// Timer countdown animation state
const remainingSeconds = ref(20);
const timerProgressPercent = ref(100);
const isListeningPhase = ref(false);
const listeningSecondsLeft = ref(3);
let timerInterval: ReturnType<typeof setInterval> | null = null;
let lastTickSecond: number | null = null;

// Audio & Autoplay state
const isAutoplayBlocked = ref(false);
const isAudioBuffering = ref(false);
const isHeadsetEnabled = ref(false);
const headsetVolume = ref(85);
let localAudio: HTMLAudioElement | null = null;
let prebufferAudio: HTMLAudioElement | null = null;
let currentLoadedRoundIndex: number | null = null;
let unsubTimerStart: (() => void) | null = null;

// Audio source choice: 'host' (Room Speakers) vs 'self' (This Device)
const speakerChoice = ref<"host" | "self" | null>(null);
const showSpeakerPrompt = ref(false);

// Interactive notice when user taps an option before audio is ready
const showWaitingAudioNotice = ref(false);
let waitingNoticeTimer: ReturnType<typeof setTimeout> | null = null;

// Micro silent WAV (44 bytes) to safely unlock AudioContext on Mobile Safari & Chrome Android
const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

// Auto-countdown for podium close
const podiumCountdown = ref(15);
let podiumInterval: ReturnType<typeof setInterval> | null = null;

// Navigator Juke-chan Reactive Dialogue Text
const navigatorSpeech = computed(() => {
  if (!triviaState.value) return "All systems ready! Let's get Guess the Song started!";

  const status = triviaState.value.status;
  if (status === "lobby") {
    if (isReady.value) {
      return "You're locked in! Waiting for the rest of the room to ready up...";
    }
    return "Match lobby is open! Hit READY when you're set to play!";
  }

  if (status === "question") {
    if (isListeningPhase.value) {
      return `Shhh... Tune in and listen closely! Answer choices unlock in ${listeningSecondsLeft.value}s!`;
    }
    if (hasAnswered.value) {
      return "Answer locked in! Fingers crossed for those speed bonus points!";
    }
    return "OPTIONS UNLOCKED! Pick the right track fast for maximum speed points!";
  }

  if (status === "recap") {
    if (isPlayerParticipating.value && myPlayer.value) {
      if (myPlayer.value.lastAnswerCorrect) {
        return `NAILED IT!! Spot-on guess — +${myPlayer.value.lastAnswerPoints} pts speed bonus! 🔥`;
      }
      return "Ooh, just missed that one! Shake it off — next round's yours!";
    }
    return `Round ${currentRound.value?.roundIndex} complete! The live standings just updated! 🎤`;
  }

  if (status === "podium") {
    return "MATCH COMPLETE!! What a showdown — give it up for tonight's podium winners!";
  }

  return "Ready on standby!";
});

// Inisialisasi audio element lokal
function initLocalAudio() {
  if (!localAudio) {
    localAudio = new Audio();
    localAudio.preload = "auto";
  }
  localAudio.volume = isHost.value ? 1.0 : Math.max(0, Math.min(1, headsetVolume.value / 100));
}

// Buka kunci autoplay peramban dengan gestur interaksi pengguna awal
function primeAudio() {
  initLocalAudio();
  if (localAudio && localAudio.paused && (!localAudio.src || localAudio.src.startsWith("data:"))) {
    localAudio.src = SILENT_WAV;
    localAudio.play().catch((e) => {
      console.warn("[trivia-audio] primeAudio note:", e);
    });
  }
}

let hasAttemptedRetry = false;

function stopLocalAudio() {
  if (localAudio) {
    localAudio.pause();
    localAudio.currentTime = 0;
  }
  if (prebufferAudio) {
    prebufferAudio.pause();
    prebufferAudio.src = "";
  }
  isAutoplayBlocked.value = false;
  isAudioBuffering.value = false;
  currentLoadedRoundIndex = null;
}

function prebufferNextSnippet(trackId: string, provider: "yt" | "sc", startSec: number) {
  if (!isHost.value && !isHeadsetEnabled.value) return;
  console.log(`[trivia-audio] Pre-buffering cuplikan lagu berikutnya (${trackId}) di latar belakang...`);
  try {
    if (!prebufferAudio) {
      prebufferAudio = new Audio();
      prebufferAudio.preload = "auto";
    }
    const streamUrl = getStreamUrl(trackId, provider);
    prebufferAudio.src = streamUrl;
    prebufferAudio.load();
  } catch (err) {
    console.warn("[trivia-audio] Error pre-buffering next snippet:", err);
  }
}

function playSnippetAudio(trackId: string, provider: "yt" | "sc", startSec: number, roundIdx: number) {
  if (!isHost.value && !isHeadsetEnabled.value) {
    stopLocalAudio();
    return;
  }

  initLocalAudio();
  if (!localAudio) return;

  currentLoadedRoundIndex = roundIdx;
  isAudioBuffering.value = true;
  isAutoplayBlocked.value = false;
  hasAttemptedRetry = false;

  const streamUrl = getStreamUrl(trackId, provider);
  localAudio.src = streamUrl;

  let hasSignaledReady = false;

  const onCanPlay = () => {
    if (!localAudio || currentLoadedRoundIndex !== roundIdx) return;

    try {
      if (startSec > 0 && Math.abs(localAudio.currentTime - startSec) > 0.5) {
        localAudio.currentTime = startSec;
      }
    } catch (e) {
      console.warn("[trivia-audio] Seek position error:", e);
    }

    if (!hasSignaledReady) {
      hasSignaledReady = true;
      isAudioBuffering.value = false;
      console.log(`[trivia-audio] Audio ronde ${roundIdx} ter-buffer di detik ${startSec}s. Mengirim sinyal audioReady.`);
      jukeboxClient.signalTriviaAudioReady(roundIdx);
    }

    if (currentRound.value?.isAudioReady && localAudio.paused) {
      startAudiblePlayback(roundIdx);
    }
  };

  localAudio.addEventListener("canplay", onCanPlay, { once: true });
  localAudio.addEventListener("loadedmetadata", () => {
    try {
      if (startSec > 0 && localAudio) {
        localAudio.currentTime = startSec;
      }
    } catch {}
  }, { once: true });

  localAudio.addEventListener(
    "error",
    (e) => {
      console.warn("[trivia-audio] Error loading audio stream:", e, localAudio?.error);
      if (!hasAttemptedRetry && localAudio && currentLoadedRoundIndex === roundIdx) {
        hasAttemptedRetry = true;
        console.log(`[trivia-audio] Mencoba reload stream ronde ${roundIdx}...`);
        setTimeout(() => {
          if (currentLoadedRoundIndex === roundIdx && localAudio) {
            localAudio.load();
          }
        }, 500);
      } else {
        isAudioBuffering.value = false;
      }
    },
    { once: true }
  );

  if (localAudio.readyState >= 2) {
    onCanPlay();
  } else {
    localAudio.load();
  }
}

function startAudiblePlayback(roundIdx: number) {
  if (!localAudio || currentLoadedRoundIndex !== roundIdx) return;

  const playPromise = localAudio.play();
  if (playPromise) {
    playPromise
      .then(() => {
        isAudioBuffering.value = false;
        isAutoplayBlocked.value = false;
        console.log(`[trivia-audio] Pemutaran serempak ronde ${roundIdx} BERJALAN di detik ${localAudio?.currentTime}s!`);
      })
      .catch((err) => {
        console.warn("[trivia-audio] Autoplay prevented, menunggu ketukan layar pengguna:", err);
        isAudioBuffering.value = false;
        isAutoplayBlocked.value = true;
      });
  }
}

function unblockAudio() {
  personaAudio.playCursor();
  if (localAudio && currentRound.value) {
    try {
      if (currentRound.value.snippetStartSec > 0 && Math.abs(localAudio.currentTime - currentRound.value.snippetStartSec) > 0.5) {
        localAudio.currentTime = currentRound.value.snippetStartSec;
      }
    } catch {}

    startAudiblePlayback(currentRound.value.roundIndex);
  }
}

// Watch status perubahan game untuk sinkronisasi audio, sfx P5, dan timer
watch(
  () => triviaState.value?.status,
  (newStatus) => {
    if (newStatus && newStatus !== "idle" && !isHost.value && !myPlayer.value) {
      jukeboxClient.joinTriviaLobby();
    }

    if (newStatus === "question" && currentRound.value) {
      stopRoundTimer();
      const q = currentRound.value;
      remainingSeconds.value = q.durationSec || 20;
      timerProgressPercent.value = 100;
      lastTickSecond = null;

      playSnippetAudio(
        q.trackId,
        q.provider,
        q.snippetStartSec,
        q.roundIndex
      );

      if (q.isAudioReady) {
        startRoundTimer(
          q.startTime,
          q.endTime,
          q.durationSec,
          q.listenStartTime,
          q.listenDurationSec
        );
      }
    } else if (newStatus === "recap") {
      stopRoundTimer();
      stopLocalAudio();

      // Trigger P5 Result Sound Effect
      if (isPlayerParticipating.value && myPlayer.value) {
        if (myPlayer.value.lastAnswerCorrect) {
          personaAudio.playCriticalHit();
        } else {
          personaAudio.playMiss();
        }
      } else {
        personaAudio.playCursor();
      }
    } else if (newStatus === "podium") {
      stopRoundTimer();
      stopLocalAudio();
      personaAudio.playAllOutAttack();
      startPodiumCountdown();
    } else if (newStatus === "idle") {
      stopRoundTimer();
      stopLocalAudio();
      stopPodiumCountdown();
      emit("close");
    }

    if (newStatus !== "podium") {
      stopPodiumCountdown();
    }
  }
);

// Auto-join & Reconnect guard
watch(
  () => [props.isOpen, triviaState.value?.status, triviaState.value?.players] as const,
  ([open, status, players]) => {
    if (open && status && status !== "idle" && !isHost.value && myClientId.value) {
      if (!players || !players[myClientId.value]) {
        jukeboxClient.joinTriviaLobby();
      }
    }
  },
  { immediate: true }
);

// Watch jika server mengonfirmasi audioReady
watch(
  () => currentRound.value?.isAudioReady,
  (ready) => {
    if (ready && triviaState.value?.status === "question") {
      const q = currentRound.value;
      if (q) {
        startRoundTimer(
          q.startTime,
          q.endTime,
          q.durationSec,
          q.listenStartTime,
          q.listenDurationSec
        );
        if (localAudio && localAudio.paused) {
          startAudiblePlayback(q.roundIndex);
        }
      }
    }
  }
);

// Pre-buffer cuplikan berikutnya saat recap
watch(
  () => triviaState.value?.roundResult,
  (res) => {
    if (res?.nextSnippet) {
      prebufferNextSnippet(res.nextSnippet.trackId, res.nextSnippet.provider, res.nextSnippet.snippetStartSec);
    }
  }
);

// Watch player audio issue reports so Host hears an alert sound
watch(
  () => triviaState.value?.audioIssueReports?.length || 0,
  (newCount, oldCount) => {
    if (isHost.value && newCount > (oldCount || 0)) {
      personaAudio.playMiss();
    }
  }
);

function handleReportTriviaAudioIssue() {
  if (isHost.value || hasReportedAudioIssue.value) return;
  jukeboxClient.reportTriviaAudioIssue();
  personaAudio.playCursor();
}

function handleSkipTriviaQuestionByHost() {
  if (!isHost.value) return;
  stopLocalAudio();
  jukeboxClient.skipTriviaQuestion();
  personaAudio.playSelect();
}

function startRoundTimer(
  startTime?: number,
  endTime?: number,
  durationSec?: number,
  listenStartTime?: number,
  listenDurationSec?: number
) {
  stopRoundTimer();
  const q = currentRound.value;
  if (!q) return;

  const totalDuration = durationSec || q.durationSec || 20;
  const start = startTime || q.startTime || Date.now();
  const end = endTime || q.endTime || (start + totalDuration * 1000);

  const now = Date.now();
  if (start > now) {
    isListeningPhase.value = true;
    const diffMs = start - now;
    listeningSecondsLeft.value = Math.max(1, Math.ceil(diffMs / 1000));
    remainingSeconds.value = totalDuration;
    timerProgressPercent.value = 100;
  } else {
    isListeningPhase.value = false;
    const initialLeftMs = Math.max(0, end - now);
    remainingSeconds.value = Math.ceil(initialLeftMs / 1000);
    timerProgressPercent.value = Math.max(0, Math.min(100, (initialLeftMs / (totalDuration * 1000)) * 100));
  }

  timerInterval = setInterval(() => {
    const currentNow = Date.now();
    if (start > currentNow) {
      isListeningPhase.value = true;
      const leftListenMs = start - currentNow;
      listeningSecondsLeft.value = Math.max(1, Math.ceil(leftListenMs / 1000));
      remainingSeconds.value = totalDuration;
      timerProgressPercent.value = 100;
    } else {
      if (isListeningPhase.value) {
        isListeningPhase.value = false;
        personaAudio.playSelect();
      }
      const leftMs = Math.max(0, end - currentNow);
      const secs = Math.ceil(leftMs / 1000);
      remainingSeconds.value = secs;
      timerProgressPercent.value = Math.max(0, Math.min(100, (leftMs / (totalDuration * 1000)) * 100));

      // Ticking sound when <= 5 seconds remain
      if (secs <= 5 && secs > 0 && secs !== lastTickSecond) {
        lastTickSecond = secs;
        personaAudio.playTick();
      }

      if (leftMs <= 0) {
        stopRoundTimer();
      }
    }
  }, 100);
}

function stopRoundTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  isListeningPhase.value = false;
  lastTickSecond = null;
}

function startPodiumCountdown() {
  stopPodiumCountdown();
  podiumCountdown.value = 15;
  podiumInterval = setInterval(() => {
    podiumCountdown.value--;
    if (podiumCountdown.value <= 0) {
      stopPodiumCountdown();
      emit("close");
    }
  }, 1000);
}

function stopPodiumCountdown() {
  if (podiumInterval) {
    clearInterval(podiumInterval);
    podiumInterval = null;
  }
}

// Aksi Pemain & Host
function toggleReady() {
  personaAudio.playReady();
  if (!isHost.value && !myPlayer.value) {
    jukeboxClient.joinTriviaLobby();
  }
  primeAudio();
  jukeboxClient.setTriviaReady(!isReady.value);
}

function toggleHostPlaying() {
  if (!isHost.value) return;
  personaAudio.playCursor();
  jukeboxClient.setTriviaHostPlaying(!isHostPlaying.value);
}

function forceStart() {
  personaAudio.playSelect();
  primeAudio();
  jukeboxClient.forceStartTrivia();
}

function triggerWaitingNotice() {
  personaAudio.playMiss();
  showWaitingAudioNotice.value = true;
  if (waitingNoticeTimer) clearTimeout(waitingNoticeTimer);
  waitingNoticeTimer = setTimeout(() => {
    showWaitingAudioNotice.value = false;
  }, 2200);
}

function selectAnswer(optionId: string) {
  if (!isPlayerParticipating.value) return;
  if (hasAnswered.value || triviaState.value?.status !== "question") return;

  if (!currentRound.value?.isAudioReady || isListeningPhase.value) {
    triggerWaitingNotice();
    return;
  }

  const roundIdx = currentRound.value?.roundIndex;
  if (!roundIdx) return;

  personaAudio.playSelect();
  jukeboxClient.submitTriviaAnswer(roundIdx, optionId);
}

function setSpeakerChoice(choice: "host" | "self") {
  personaAudio.playCursor();
  speakerChoice.value = choice;
  try {
    localStorage.setItem("trivia_speaker_choice", choice);
  } catch {}
  showSpeakerPrompt.value = false;

  jukeboxClient.setTriviaAudioMode(choice);

  if (choice === "self") {
    isHeadsetEnabled.value = true;
    primeAudio();
    if (triviaState.value?.status === "question" && currentRound.value) {
      playSnippetAudio(
        currentRound.value.trackId,
        currentRound.value.provider,
        currentRound.value.snippetStartSec,
        currentRound.value.roundIndex
      );
    }
  } else {
    isHeadsetEnabled.value = false;
    if (!isHost.value) {
      stopLocalAudio();
    }
  }
}

function toggleSpeakerChoice() {
  const nextChoice = isHeadsetEnabled.value ? "host" : "self";
  setSpeakerChoice(nextChoice);
}

function closeOrLeave() {
  personaAudio.playCursor();
  if (isHost.value && triviaState.value?.status !== "idle") {
    jukeboxClient.closeTriviaGame();
  } else {
    jukeboxClient.leaveTriviaLobby();
  }
  stopLocalAudio();
  emit("close");
}

// Shortcut Keyboard (PC / Desktop Friendly)
function handleKeydown(e: KeyboardEvent) {
  if (!props.isOpen || !triviaState.value) return;
  const key = e.key.toUpperCase();

  if (e.key === "Escape") {
    closeOrLeave();
    return;
  }

  if (e.key === " " && triviaState.value.status === "lobby") {
    if (isPlayerParticipating.value) {
      e.preventDefault();
      toggleReady();
    }
    return;
  }

  if (
    isPlayerParticipating.value &&
    triviaState.value.status === "question" &&
    currentRound.value &&
    currentRound.value.isAudioReady &&
    !isListeningPhase.value &&
    !hasAnswered.value
  ) {
    const opts = currentRound.value.options;
    let targetOpt: TriviaOption | undefined = undefined;

    if (key === "1" || key === "A") targetOpt = opts[0];
    else if (key === "2" || key === "B") targetOpt = opts[1];
    else if (key === "3" || key === "C") targetOpt = opts[2];
    else if (key === "4" || key === "D") targetOpt = opts[3];

    if (targetOpt) {
      e.preventDefault();
      selectAnswer(targetOpt.id);
    }
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
  const savedVol = localStorage.getItem("trivia_headset_vol");
  if (savedVol) headsetVolume.value = Number(savedVol);

  const savedChoice = localStorage.getItem("trivia_speaker_choice") as "host" | "self" | null;
  if (savedChoice === "self") {
    speakerChoice.value = "self";
    isHeadsetEnabled.value = true;
    showSpeakerPrompt.value = false;
    jukeboxClient.setTriviaAudioMode("self");
  } else if (savedChoice === "host") {
    speakerChoice.value = "host";
    isHeadsetEnabled.value = false;
    showSpeakerPrompt.value = false;
    jukeboxClient.setTriviaAudioMode("host");
  } else if (!isHost.value) {
    showSpeakerPrompt.value = true;
    jukeboxClient.setTriviaAudioMode("host");
  }

  unsubTimerStart = jukeboxClient.onTriviaTimerStart((payload) => {
    if (currentRound.value && currentRound.value.roundIndex === payload.roundIndex) {
      startRoundTimer(
        payload.startTime,
        payload.endTime,
        payload.durationSec,
        payload.listenStartTime,
        payload.listenDurationSec
      );
      if (localAudio && localAudio.paused) {
        startAudiblePlayback(payload.roundIndex);
      }
    }
  });

  if (triviaState.value?.status && triviaState.value.status !== "idle" && !isHost.value && !myPlayer.value) {
    jukeboxClient.joinTriviaLobby();
  }

  if (triviaState.value?.status === "question" && currentRound.value) {
    if (currentRound.value.isAudioReady) {
      startRoundTimer(
        currentRound.value.startTime,
        currentRound.value.endTime,
        currentRound.value.durationSec,
        currentRound.value.listenStartTime,
        currentRound.value.listenDurationSec
      );
    }
    playSnippetAudio(
      currentRound.value.trackId,
      currentRound.value.provider,
      currentRound.value.snippetStartSec,
      currentRound.value.roundIndex
    );
  }
});

watch(
  () => props.isOpen,
  (open) => {
    if (open && !isHost.value) {
      const saved = localStorage.getItem("trivia_speaker_choice");
      if (!saved) {
        showSpeakerPrompt.value = true;
      }
    }
  }
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
  if (unsubTimerStart) unsubTimerStart();
  stopRoundTimer();
  stopPodiumCountdown();
  stopLocalAudio();
});
</script>

<template>
  <div
    v-if="isOpen && triviaState && triviaState.status !== 'idle'"
    class="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6 md:p-8 bg-[#090b10]/90 backdrop-blur-2xl select-none overflow-y-auto animate-in fade-in duration-200"
  >
    <!-- Background Urban Grid & Subtle Radial Glow -->
    <div class="fixed inset-0 pointer-events-none opacity-25 zz-grid-bg"></div>
    <div class="fixed inset-0 pointer-events-none bg-radial from-[#d4ff00]/10 via-transparent to-[#090b10]/85"></div>

    <!-- Main Urban Broadcast Battle Stage Container (0° Un-skewed) -->
    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Song Guess Arena"
      class="relative z-10 w-full max-w-4xl lg:max-w-5xl min-h-[100dvh] sm:min-h-0 sm:my-auto flex flex-col rounded-none sm:rounded-2xl bg-[#11141d] border-y sm:border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.8)] text-slate-100 overflow-visible"
    >
      <!-- Top Signal Tag (Unclipped) -->
      <div
        class="hidden sm:flex items-center gap-1.5 absolute -top-3.5 left-5 bg-[#d4ff00] text-[#090b10] border border-[#090b10] px-3 py-1 rounded-md font-mono font-black text-[11px] uppercase tracking-widest shadow-[0_4px_14px_rgba(212,255,0,0.3)] z-30 pointer-events-none"
      >
        <span class="w-1.5 h-1.5 rounded-full bg-[#ff3366] animate-pulse"></span>
        <span>ARCADE // SONG GUESS ARENA</span>
      </div>

      <!-- Header Navigation & Status Bar -->
      <header
        class="px-3.5 sm:px-6 pt-4 sm:pt-6 pb-3.5 border-b border-white/10 flex items-center justify-between gap-2.5 bg-[#161a25] sm:rounded-t-2xl shrink-0 relative z-20"
      >
        <div class="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div
            class="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[#d4ff00]/15 border border-[#d4ff00]/40 text-[#d4ff00] flex items-center justify-center text-lg sm:text-xl shrink-0"
          >
            🎵
          </div>

          <div class="flex flex-col min-w-0 leading-tight">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#d4ff00] text-[9px] sm:text-[11px] font-mono font-black uppercase tracking-wider">
                {{ categoryLabel }}
              </span>
              <span v-if="triviaState.status === 'question'" class="text-[#00f0ff] text-[10px] sm:text-xs font-mono font-bold">
                ROUND {{ currentRound?.roundIndex }} / {{ triviaState.settings.roundCount }}
              </span>
            </div>
            <h1 class="text-sm sm:text-xl font-black uppercase text-white tracking-wider truncate mt-0.5 font-display">
              {{ triviaState.status === 'lobby' ? 'MATCH LOBBY // PLAYERS' : triviaState.status === 'question' ? 'LIVE STAGE // GUESS THE SONG' : triviaState.status === 'recap' ? 'ROUND RESULTS // RECAP' : 'FINAL PODIUM // WINNERS' }}
            </h1>
          </div>
        </div>

        <!-- Controls: Audio Feedback / Skip, Sound Toggle, Speaker Choice, Exit Button -->
        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <!-- Host Only: Skip Broken/Missing Audio Question Button -->
          <button
            v-if="isHost && triviaState.status === 'question'"
            type="button"
            class="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border font-black text-[10px] sm:text-xs uppercase flex items-center gap-1 cursor-pointer transition-all active:scale-95"
            :class="
              audioIssueReports.length > 0
                ? 'bg-[#ffb800] border-[#ffb800] text-[#090b10] animate-pulse'
                : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
            "
            title="Audio not playing or broken? Skip this question"
            @click="handleSkipTriviaQuestionByHost"
          >
            <span>⏭️</span>
            <span class="font-mono">Skip Audio</span>
            <span
              v-if="audioIssueReports.length > 0"
              class="px-1 rounded bg-[#ff3366] text-white text-[9px] font-black"
            >
              {{ audioIssueReports.length }}!
            </span>
          </button>

          <!-- Player Only: Alert Host about Missing Audio -->
          <button
            v-else-if="!isHost && triviaState.status === 'question'"
            type="button"
            :disabled="hasReportedAudioIssue"
            class="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border font-black text-[10px] sm:text-xs uppercase flex items-center gap-1 cursor-pointer transition-all active:scale-95"
            :class="
              hasReportedAudioIssue
                ? 'bg-[#d4ff00]/15 border-[#d4ff00]/50 text-[#d4ff00] cursor-default'
                : 'bg-[#090b10] hover:bg-[#ffb800] text-[#ffb800] hover:text-[#090b10] border-[#ffb800]/50'
            "
            :title="hasReportedAudioIssue ? 'Alert already sent to Host' : 'Let the Host know the clip is not playing'"
            @click="handleReportTriviaAudioIssue"
          >
            <span>{{ hasReportedAudioIssue ? '✓' : '🔇' }}</span>
            <span class="font-mono">{{ hasReportedAudioIssue ? 'REPORTED' : 'NO AUDIO?' }}</span>
          </button>

          <!-- SFX Sound Toggle -->
          <button
            type="button"
            class="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg bg-[#090b10] hover:bg-white/10 text-slate-200 hover:text-white border border-white/15 font-black text-[10px] sm:text-xs uppercase flex items-center gap-1 cursor-pointer transition-all active:scale-95"
            :title="personaAudio.isSoundEnabled.value ? 'Mute Game SFX' : 'Unmute Game SFX'"
            @click="personaAudio.toggleSound()"
          >
            <span>{{ personaAudio.isSoundEnabled.value ? '🔊' : '🔇' }}</span>
            <span class="hidden sm:inline font-mono">{{ personaAudio.isSoundEnabled.value ? 'SFX ON' : 'SFX OFF' }}</span>
          </button>

          <!-- Headphone / Speaker Toggle (Non-Host Players) -->
          <button
            v-if="!isHost"
            type="button"
            class="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border font-black text-[10px] sm:text-xs uppercase flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
            :class="
              isHeadsetEnabled
                ? 'bg-[#00f0ff] border-white text-[#090b10] shadow-[2px_2px_0px_#000]'
                : 'bg-[#090b10] border-white/15 text-slate-200 hover:bg-white/10'
            "
            :title="isHeadsetEnabled ? 'Self Speaker ON: Playing on your device (Click to switch to Room Speakers)' : 'Listening on Room Speakers (Click to switch to Self Speaker)'"
            @click="toggleSpeakerChoice"
          >
            <span>{{ isHeadsetEnabled ? '🎧' : '📢' }}</span>
            <span class="hidden sm:inline font-mono">{{ isHeadsetEnabled ? 'SELF SPEAKER' : 'ROOM AUDIO' }}</span>
          </button>

          <!-- Close / Back Button -->
          <button
            type="button"
            class="h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-lg bg-[#ff3366]/15 hover:bg-[#ff3366] text-[#ff3366] hover:text-white border border-[#ff3366]/40 font-black text-xs uppercase flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            :title="isHost ? 'Close Game (Esc)' : 'Leave Lobby (Esc)'"
            :aria-label="isHost ? 'Close Game (Esc)' : 'Leave Lobby (Esc)'"
            @click="closeOrLeave"
          >
            <span class="kbd-badge text-[9px] bg-[#090b10] text-slate-300 border-white/20">ESC</span>
            <span>{{ isHost ? 'CLOSE' : 'LEAVE' }}</span>
          </button>
        </div>
      </header>

      <!-- Subheader: Navigator Juke-chan Reactive Panel -->
      <div
        class="bg-[#090b10]/70 border-b border-white/10 px-3 sm:px-6 py-2 flex items-center gap-2.5 sm:gap-3 shrink-0 relative z-10"
      >
        <div class="relative shrink-0">
          <!-- Mini Mascot Portrait -->
          <div
            class="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[#161a25] border border-[#00f0ff]/60 flex items-center justify-center overflow-hidden"
          >
            <JukeChanMini size-classes="w-full h-full" />
          </div>
          <!-- Live dot -->
          <span class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-[#d4ff00] border border-[#090b10] rounded-full animate-ping"></span>
        </div>

        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] text-[8px] sm:text-[9px] font-black uppercase tracking-widest font-mono">
              HOST // JUKE-CHAN
            </span>
          </div>
          <p class="text-[11px] sm:text-xs font-semibold text-slate-200 truncate mt-0.5">
            {{ navigatorSpeech }}
          </p>
        </div>
      </div>

      <!-- Scrollable Main Stage Body -->
      <main class="flex-1 p-3.5 sm:p-6 max-h-[100dvh] sm:max-h-[78vh] overflow-y-auto relative flex flex-col justify-between">

        <!-- ================= STAGE 1: LOBBY SCREEN ================= -->
        <div v-if="triviaState.status === 'lobby'" class="flex flex-col gap-4 w-full my-auto">
          <!-- Match Overview Card -->
          <div
            class="p-4 sm:p-5 rounded-xl bg-[#090b10]/90 border border-white/15 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left"
          >
            <div class="flex flex-col">
              <span class="text-[10px] font-mono text-[#00f0ff] tracking-widest uppercase font-bold">
                MATCH SETTINGS
              </span>
              <h2 class="text-base sm:text-xl font-black text-white uppercase font-display">
                {{ categoryLabel }}
              </h2>
              <p class="text-xs text-slate-300 mt-0.5">
                Rounds: <strong>{{ triviaState.settings.roundCount }} Songs</strong> • Clip Duration: <strong>{{ triviaState.settings.roundDurationSec }}s</strong>
              </p>
            </div>

            <!-- Ready Count Stamp -->
            <div
              class="px-4 py-2 rounded-xl bg-[#d4ff00] text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider font-mono shadow-[0_6px_20px_rgba(212,255,0,0.2)]"
            >
              ★ {{ playersList.filter(p => p.isReady).length }} / {{ playersList.length }} READY
            </div>
          </div>

          <!-- Players Roster Badges Grid -->
          <div class="space-y-2">
            <div class="flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-300">
              <span>PLAYER ROSTER ({{ playersList.length }} JOINED)</span>
              <span class="text-[10px] font-mono text-slate-400">Press [Space] to toggle ready</span>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-2.5 max-h-52 overflow-y-auto pr-1">
              <div
                v-for="p in playersList"
                :key="p.clientId"
                class="p-2.5 rounded-xl border flex flex-col gap-1.5 transition-all"
                :class="
                  p.audioOutputMode === 'self'
                    ? 'bg-[#00f0ff]/12 border-[#00f0ff]/80 text-white shadow-[0_0_14px_rgba(0,240,255,0.14)]'
                    : p.isReady
                    ? 'bg-[#d4ff00]/10 border-[#d4ff00]/60 text-white'
                    : 'bg-[#161a25] border-white/10 text-slate-400'
                "
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="text-xs">{{ (p.role === 'host' || p.clientId === triviaState?.hostClientId) ? '👑' : p.audioOutputMode === 'self' ? '🎧' : '👤' }}</span>
                    <span class="text-xs font-black truncate" :class="p.clientId === myClientId ? 'text-[#d4ff00]' : 'text-white'">
                      {{ p.nickname }}
                    </span>
                  </div>
                  <span
                    class="text-[9px] font-black uppercase font-mono px-1.5 py-0.5 rounded shrink-0"
                    :class="p.isReady ? 'bg-[#d4ff00] text-[#090b10]' : 'bg-[#ff3366]/20 text-[#ff3366] border border-[#ff3366]/40 animate-pulse'"
                  >
                    {{ p.isReady ? 'READY' : 'WAIT' }}
                  </span>
                </div>
                <div v-if="p.audioOutputMode === 'self'" class="flex items-center">
                  <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#00f0ff] text-[#090b10] border border-white text-[9px] font-mono font-black uppercase tracking-wider shadow-[2px_2px_0px_#000]">
                    <span>🎧</span>
                    <span>SELF SPEAKER</span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Lobby Action Panel -->
          <div class="pt-2 flex flex-col sm:flex-row gap-2.5 items-center justify-between">
            <!-- Ready Toggle Button for Players -->
            <button
              v-if="isPlayerParticipating"
              type="button"
              class="w-full sm:flex-1 py-3 sm:py-3.5 rounded-xl border font-black text-sm sm:text-base uppercase tracking-wider transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
              :class="
                isReady
                  ? 'bg-[#00f0ff] border-[#00f0ff] text-[#090b10] shadow-[0_8px_24px_rgba(0,240,255,0.2)]'
                  : 'bg-[#d4ff00] border-[#d4ff00] text-[#090b10] hover:bg-white shadow-[0_8px_24px_rgba(212,255,0,0.25)]'
              "
              @click="toggleReady"
            >
              <span>{{ isReady ? '✅ STATUS: READY TO PLAY (CANCEL?)' : '⚡ LOCK IN (READY)' }}</span>
            </button>

            <!-- Host MC Badge if not playing -->
            <div
              v-else
              class="w-full sm:flex-1 py-3 px-4 rounded-xl bg-[#090b10] border border-white/15 flex items-center justify-between text-xs sm:text-sm"
            >
              <span class="text-[#ffb800] font-black uppercase">🎤 MC / ROOM SCREEN MODE</span>
              <span class="text-slate-400 font-mono text-[11px]">(Ready to start rounds anytime)</span>
            </div>

            <!-- Host Exclusive Start Game Button -->
            <button
              v-if="isHost"
              type="button"
              class="w-full sm:w-auto px-6 py-3 sm:py-3.5 rounded-xl bg-[#ffb800] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider cursor-pointer shadow-[0_8px_24px_rgba(255,184,0,0.25)] active:scale-95 transition-all shrink-0"
              @click="forceStart"
            >
              START NOW ⚡
            </button>
          </div>

          <!-- Host Toggle Mode (Play vs MC Screen) -->
          <div v-if="isHost" class="flex items-center justify-center pt-1">
            <button
              type="button"
              class="text-[11px] font-mono text-[#00f0ff] hover:text-[#d4ff00] cursor-pointer transition-colors"
              @click="toggleHostPlaying"
            >
              {{ isHostPlaying ? '🔄 Switch to MC Mode (TV display only, no guessing)' : '🔄 Switch to Player Mode (Host plays along)' }}
            </button>
          </div>
        </div>

        <!-- ================= STAGE 2: BATTLE STAGE (QUESTION) ================= -->
        <div v-else-if="triviaState.status === 'question' && currentRound" class="flex flex-col justify-between gap-3.5 h-full w-full my-auto">
          <!-- Host Alert Banner when Players report missing audio -->
          <div
            v-if="isHost && audioIssueReports.length > 0"
            class="p-2.5 rounded-xl bg-[#ffb800] text-[#090b10] flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-lg"
          >
            <div class="flex items-center gap-2 text-xs font-black">
              <span>🔇</span>
              <span>
                Player Alert ({{ audioIssueReports.map((r) => r.nickname).join(", ") }}): Audio isn't playing!
              </span>
            </div>
            <button
              type="button"
              class="px-3 py-1 rounded-lg bg-[#090b10] text-white font-black text-xs uppercase cursor-pointer active:scale-95 shrink-0"
              @click="handleSkipTriviaQuestionByHost"
            >
              ⏭️ SKIP QUESTION
            </button>
          </div>

          <!-- Autoplay Blocked Banner if applicable -->
          <div
            v-if="isAutoplayBlocked"
            class="p-2.5 rounded-xl bg-[#ff3366] text-white flex items-center justify-between gap-2 shadow-lg animate-bounce"
          >
            <div class="flex items-center gap-2 text-xs font-black">
              <span>🔊</span>
              <span>Browser blocked autoplay! Tap to unmute the track clip:</span>
            </div>
            <button
              type="button"
              class="px-3 py-1 rounded-lg bg-white text-[#090b10] font-black text-xs uppercase cursor-pointer active:scale-95"
              @click="unblockAudio"
            >
              UNMUTE 🎵
            </button>
          </div>

          <!-- Top Battle Gauge: Round Indicator & Countdown Timer -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs font-black uppercase tracking-wider">
              <div class="flex items-center gap-2">
                <span class="px-2 py-0.5 rounded bg-[#ff3366] text-white text-[11px] font-black font-mono">
                  ROUND {{ currentRound.roundIndex }} / {{ triviaState.settings.roundCount }}
                </span>
                <span v-if="isListeningPhase" class="text-[#ffb800] font-mono animate-pulse">
                  🔒 LISTEN TO INTRO ({{ listeningSecondsLeft }}s)
                </span>
                <span v-else class="text-[#00f0ff] font-mono">
                  ⚡ GUESS THE TRACK NOW!
                </span>
              </div>

              <!-- High Contrast Digital Countdown -->
              <div class="flex items-baseline gap-1 font-mono font-black">
                <span class="text-xs text-slate-400">TIME:</span>
                <span
                  class="text-lg sm:text-2xl"
                  :class="remainingSeconds <= 5 ? 'text-[#ff3366] animate-ping' : 'text-[#d4ff00]'"
                >
                  00:{{ remainingSeconds < 10 ? '0' + remainingSeconds : remainingSeconds }}
                </span>
              </div>
            </div>

            <!-- Energy Timer Gauge -->
            <div class="w-full h-3.5 sm:h-4 rounded-full bg-[#090b10] border border-white/15 p-0.5 overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-100"
                :style="{
                  width: `${timerProgressPercent}%`,
                  backgroundColor: remainingSeconds <= 5 ? '#ff3366' : '#d4ff00'
                }"
              ></div>
            </div>
          </div>

          <!-- Middle Phase Presentation: Listening Mode vs Guess Open -->
          <div class="relative py-2 sm:py-3 text-center">
            <!-- Listening Phase (3s) -->
            <div
              v-if="isListeningPhase"
              class="p-4 sm:p-5 rounded-xl bg-[#090b10]/90 border border-[#ffb800]/40 flex flex-col items-center justify-center gap-2"
            >
              <div class="text-3xl animate-bounce">🎧</div>
              <h3 class="text-base sm:text-lg font-black uppercase tracking-wider text-[#ffb800] font-display">
                LISTEN PHASE // TUNE IN CLOSELY
              </h3>
              <p class="text-xs text-slate-300 max-w-lg mx-auto">
                The audio clip is playing! Answer choices unlock for everyone in <strong>{{ listeningSecondsLeft }}s</strong>!
              </p>
            </div>

            <!-- Guess Phase Prompt -->
            <div
              v-else
              class="px-4 py-2 rounded-xl bg-[#d4ff00]/15 border border-[#d4ff00]/40 inline-block mx-auto"
            >
              <span class="text-xs sm:text-sm font-black uppercase tracking-wider text-[#d4ff00] font-mono">
                ★ ANSWERS OPEN // PICK THE RIGHT TRACK! ★
              </span>
            </div>
          </div>

          <!-- Waiting notice pill -->
          <div
            v-if="showWaitingAudioNotice"
            class="py-1.5 px-4 rounded-lg bg-[#ffb800] text-[#090b10] font-black text-xs uppercase mx-auto animate-bounce"
          >
            ⚠️ {{ isListeningPhase ? 'Listen to the intro first!' : 'Hang on, audio clip is loading...' }}
          </div>

          <!-- 4 Multiple Choice Option Cards -->
          <!-- A. Participating Players -->
          <div
            v-if="isPlayerParticipating"
            class="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2 max-h-[48vh] sm:max-h-none overflow-y-auto pr-1"
          >
            <button
              v-for="(opt, idx) in currentRound.options"
              :key="opt.id"
              type="button"
              :disabled="hasAnswered || isListeningPhase"
              class="group relative min-h-[60px] sm:min-h-[66px] rounded-xl border text-left transition-all duration-150 flex items-center justify-between gap-2.5 sm:gap-3 select-none cursor-pointer overflow-hidden p-3 sm:p-3.5 active:scale-[0.98]"
              :class="[
                selectedOptionId === opt.id
                  ? 'bg-[#00f0ff] border-[#00f0ff] text-[#090b10] font-black shadow-[0_8px_24px_rgba(0,240,255,0.25)]'
                  : hasAnswered
                    ? 'opacity-40 bg-[#090b10]/70 border-white/10 text-slate-400 cursor-not-allowed'
                    : isListeningPhase
                      ? 'opacity-65 bg-[#090b10]/80 border-white/15 text-slate-300 cursor-not-allowed'
                      : 'bg-[#161a25] hover:bg-[#1e2436] border-white/15 hover:border-[#d4ff00]/60 text-white'
              ]"
              @click="selectAnswer(opt.id)"
            >
              <!-- Left Accent Bar -->
              <div
                class="absolute left-0 top-0 bottom-0 w-1.5 transition-colors"
                :class="selectedOptionId === opt.id ? 'bg-[#090b10]' : 'bg-[#d4ff00] group-hover:bg-[#00f0ff]'"
              ></div>

              <!-- Content -->
              <div class="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 pl-2">
                <!-- A, B, C, D Badge -->
                <div
                  class="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border flex items-center justify-center font-mono font-black text-xs sm:text-sm shrink-0"
                  :class="selectedOptionId === opt.id ? 'bg-[#090b10] text-[#00f0ff] border-[#090b10]' : 'bg-[#090b10] text-[#d4ff00] border-white/20'"
                >
                  {{ ['A', 'B', 'C', 'D'][idx] }}
                </div>

                <!-- Option Text -->
                <div v-if="isListeningPhase" class="flex flex-col min-w-0 flex-1 gap-1.5 animate-pulse">
                  <div class="h-3.5 bg-white/20 rounded w-3/4"></div>
                  <div class="h-2.5 bg-white/10 rounded w-1/2"></div>
                </div>
                <div v-else class="flex flex-col min-w-0 leading-tight">
                  <span
                    class="font-black text-xs sm:text-sm truncate uppercase tracking-wide"
                    :class="selectedOptionId === opt.id ? 'text-[#090b10]' : 'text-white'"
                  >
                    {{ opt.title }}
                  </span>
                  <span
                    class="text-[10px] sm:text-[11px] truncate mt-0.5 font-semibold"
                    :class="selectedOptionId === opt.id ? 'text-[#090b10]/80 font-bold' : 'text-[#00f0ff]'"
                  >
                    {{ opt.artist }}
                  </span>
                </div>
              </div>

              <!-- Right Lock / Status Badge -->
              <div class="shrink-0 pr-1">
                <span v-if="selectedOptionId === opt.id" class="px-1.5 py-0.5 rounded bg-[#090b10] text-[#00f0ff] text-[9px] font-black uppercase font-mono">
                  ★ LOCKED
                </span>
                <span v-else-if="isListeningPhase" class="text-xs text-[#ffb800]">🔒</span>
                <span v-else class="text-[10px] font-mono text-slate-400 hidden sm:inline">[{{ idx + 1 }}]</span>
              </div>
            </button>
          </div>

          <!-- B. Host MC Presentation View (Big TV / Projector Screen) -->
          <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2">
            <div
              v-for="(opt, idx) in currentRound.options"
              :key="opt.id"
              class="min-h-[64px] sm:min-h-[72px] p-3.5 sm:p-4 rounded-xl bg-[#161a25] border border-white/15 flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-3 min-w-0 flex-1">
                <div class="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[#d4ff00] text-[#090b10] flex items-center justify-center font-mono font-black text-sm shrink-0">
                  {{ ['A', 'B', 'C', 'D'][idx] }}
                </div>
                <div v-if="isListeningPhase" class="flex flex-col min-w-0 flex-1 gap-1.5 animate-pulse">
                  <div class="h-4 bg-white/20 rounded w-3/4"></div>
                  <div class="h-3 bg-white/10 rounded w-1/2"></div>
                </div>
                <div v-else class="flex flex-col min-w-0">
                  <span class="font-black text-sm sm:text-base text-white uppercase truncate">
                    {{ opt.title }}
                  </span>
                  <span class="text-xs text-[#00f0ff] font-semibold truncate">
                    {{ opt.artist }}
                  </span>
                </div>
              </div>

              <span class="text-xs font-mono font-black text-slate-400 uppercase">
                OPT {{ ['A', 'B', 'C', 'D'][idx] }}
              </span>
            </div>
          </div>

          <!-- Footer Status Bar -->
          <div class="flex items-center justify-between text-xs pt-2 border-t border-white/10">
            <span v-if="isPlayerParticipating && hasAnswered" class="px-2 py-0.5 rounded bg-[#00f0ff]/15 text-[#00f0ff] text-[10px] font-mono font-black uppercase">
              🔒 ANSWER LOCKED! WAITING FOR OTHERS...
            </span>
            <span v-else-if="!isPlayerParticipating" class="px-2 py-0.5 rounded bg-[#ffb800]/15 text-[#ffb800] text-[10px] font-mono font-black uppercase">
              🎤 MC SCREEN: {{ answeredCount }} / {{ playersList.length }} PLAYERS ANSWERED
            </span>
            <span v-else class="text-[10px] font-mono text-slate-400">
              Tap A / B / C / D or press number keys [1-4]
            </span>

            <span class="text-[10px] font-mono text-slate-400">
              AUDIO: {{ isHost ? 'ROOM SPEAKERS 🔊' : (isHeadsetEnabled ? 'THIS DEVICE 🎧' : 'HOST SPEAKERS 📢') }}
            </span>
          </div>
        </div>

        <!-- ================= STAGE 3: RECAP SCREEN ================= -->
        <div v-else-if="triviaState.status === 'recap' && roundResult" class="flex flex-col justify-between gap-3.5 h-full w-full my-auto">
          <!-- Correct Answer Revealed -->
          <div
            class="p-4 sm:p-5 rounded-xl bg-[#161a25] border border-[#d4ff00]/60 text-center space-y-1 relative overflow-hidden shadow-[0_0_24px_rgba(212,255,0,0.12)]"
          >
            <span class="inline-block px-2 py-0.5 rounded bg-[#d4ff00] text-[#090b10] text-[9px] sm:text-[10px] font-black uppercase tracking-widest font-mono">
              ★ TRACK IDENTIFIED // CORRECT ANSWER ★
            </span>
            <h3 class="text-lg sm:text-2xl font-black text-white uppercase tracking-tight font-display">
              {{ roundResult.correctTitle }}
            </h3>
            <p class="text-xs sm:text-sm text-[#00f0ff] font-black uppercase font-mono">
              {{ roundResult.correctArtist }}
            </p>
          </div>

          <!-- My Result Card (for participating player) -->
          <div
            v-if="myPlayer"
            class="p-3.5 sm:p-4 rounded-xl border flex items-center justify-between"
            :class="
              myPlayer.lastAnswerCorrect
                ? 'bg-[#090b10] border-[#00f0ff]/60 text-white'
                : 'bg-[#090b10] border-[#ff3366]/60 text-white'
            "
          >
            <div class="flex items-center gap-3">
              <div
                class="w-10 h-10 rounded-lg flex items-center justify-center text-xl font-black"
                :class="myPlayer.lastAnswerCorrect ? 'bg-[#00f0ff] text-[#090b10]' : 'bg-[#ff3366] text-white'"
              >
                {{ myPlayer.lastAnswerCorrect ? '⚡' : '✕' }}
              </div>
              <div class="leading-tight">
                <h4 class="font-black text-sm sm:text-base uppercase font-display" :class="myPlayer.lastAnswerCorrect ? 'text-[#00f0ff]' : 'text-[#ff3366]'">
                  {{ myPlayer.lastAnswerCorrect ? 'SPOT ON! RIGHT ANSWER!' : 'MISS! NOT QUITE THIS ONE!' }}
                </h4>
                <p class="text-[11px] text-slate-300 font-mono mt-0.5">
                  {{ myPlayer.lastAnswerCorrect ? `SPEED BONUS: +${myPlayer.lastAnswerPoints} PTS!` : 'Stay sharp — get ready for the next round!' }}
                </p>
              </div>
            </div>

            <div class="text-right">
              <span class="text-xl sm:text-2xl font-black font-mono text-[#d4ff00]">
                {{ myPlayer.score }}
              </span>
              <span class="block text-[9px] uppercase font-bold text-slate-400 font-mono">TOTAL SCORE</span>
            </div>
          </div>

          <!-- Round Rankings Table -->
          <div
            class="flex-1 rounded-xl bg-[#090b10]/85 border border-white/15 p-3 sm:p-4 flex flex-col min-h-0"
          >
            <h4 class="text-xs font-black uppercase tracking-wider text-[#00f0ff] font-mono mb-2">
              ★ CURRENT STANDINGS
            </h4>
            <div class="overflow-y-auto flex-1 space-y-1.5 pr-1">
              <div
                v-for="(r, idx) in roundResult.playerResults"
                :key="r.clientId"
                class="p-2.5 rounded-lg border flex items-center justify-between text-xs font-black transition-all"
                :class="
                  r.clientId === myClientId
                    ? 'bg-[#00f0ff] border-[#00f0ff] text-[#090b10]'
                    : 'bg-[#161a25] border-white/10 text-slate-200'
                "
              >
                <div class="flex items-center gap-2">
                  <span class="w-6 text-center font-mono font-black" :class="r.clientId === myClientId ? 'text-[#090b10]' : 'text-[#d4ff00]'">
                    #0{{ idx + 1 }}
                  </span>
                  <span class="uppercase">{{ r.nickname }}</span>
                  <span
                    v-if="r.isCorrect"
                    class="text-[9px] font-mono px-1.5 py-0.5 rounded"
                    :class="r.clientId === myClientId ? 'bg-[#090b10] text-[#00f0ff]' : 'bg-[#d4ff00] text-[#090b10]'"
                  >
                    +{{ r.pointsEarned }}
                  </span>
                </div>
                <span class="font-mono">{{ r.totalScore }} PTS</span>
              </div>
            </div>
          </div>

          <div class="text-center text-xs text-slate-400 font-mono font-bold py-1">
            Next round starts automatically in a few seconds...
          </div>
        </div>

        <!-- ================= STAGE 4: PODIUM SCREEN ================= -->
        <div v-else-if="triviaState.status === 'podium'" class="flex flex-col justify-between gap-4 w-full my-auto">
          <!-- Massive Victory Header -->
          <div class="text-center space-y-1 pt-2">
            <div
              class="inline-block px-4 py-1 rounded-md bg-[#d4ff00] text-[#090b10] font-black text-xs uppercase tracking-widest font-mono"
            >
              ★ MATCH COMPLETE ★
            </div>
            <h2 class="text-2xl sm:text-4xl font-black text-white uppercase tracking-wider font-display">
              WINNERS PODIUM!
            </h2>
            <p class="text-xs font-mono text-[#00f0ff] tracking-widest uppercase">
              FINAL LEADERBOARD
            </p>
          </div>

          <!-- 3 Geometric Pedestals -->
          <div class="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-4 pb-2">
            <!-- Rank 2 (Silver) -->
            <div class="flex flex-col items-center">
              <span class="text-2xl sm:text-3xl mb-1">🥈</span>
              <span class="text-xs sm:text-sm font-black text-slate-200 truncate max-w-[95px] sm:max-w-[130px] uppercase text-center">
                {{ podium[1]?.nickname || '-' }}
              </span>
              <span class="text-[11px] font-mono font-black text-[#00f0ff]">{{ podium[1]?.score || 0 }} PTS</span>
              <div class="w-full h-24 sm:h-32 rounded-t-xl bg-[#161a25] border border-slate-400/50 flex items-center justify-center font-black text-2xl text-slate-300 mt-2">
                2
              </div>
            </div>

            <!-- Rank 1 (MVP Gold) -->
            <div class="flex flex-col items-center">
              <span class="text-3xl sm:text-4xl mb-1 animate-bounce">👑</span>
              <div class="px-2 py-0.5 rounded bg-[#ffb800] text-[#090b10] text-[9px] font-black uppercase font-mono mb-0.5">
                MVP CHAMPION
              </div>
              <span class="text-xs sm:text-base font-black text-[#ffb800] truncate max-w-[110px] sm:max-w-[150px] uppercase text-center">
                {{ podium[0]?.nickname || '-' }}
              </span>
              <span class="text-xs font-mono font-black text-[#d4ff00]">{{ podium[0]?.score || 0 }} PTS</span>
              <div class="w-full h-32 sm:h-44 rounded-t-xl bg-[#d4ff00]/15 border-2 border-[#ffb800] flex flex-col items-center justify-center font-black text-4xl text-[#ffb800] shadow-[0_0_28px_rgba(255,184,0,0.2)] mt-2">
                <span>1</span>
                <span class="text-[10px] font-mono tracking-widest uppercase text-white/80">WINNER</span>
              </div>
            </div>

            <!-- Rank 3 (Bronze) -->
            <div class="flex flex-col items-center">
              <span class="text-2xl sm:text-3xl mb-1">🥉</span>
              <span class="text-xs sm:text-sm font-black text-slate-200 truncate max-w-[95px] sm:max-w-[130px] uppercase text-center">
                {{ podium[2]?.nickname || '-' }}
              </span>
              <span class="text-[11px] font-mono font-black text-[#ff3366]">{{ podium[2]?.score || 0 }} PTS</span>
              <div class="w-full h-20 sm:h-24 rounded-t-xl bg-[#161a25] border border-amber-700/60 flex items-center justify-center font-black text-xl text-amber-300 mt-2">
                3
              </div>
            </div>
          </div>

          <!-- Auto Resume Countdown & CTA -->
          <div
            class="p-3.5 sm:p-4 rounded-xl bg-[#090b10] border border-white/15 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left"
          >
            <div>
              <h4 class="text-xs sm:text-sm font-black text-white uppercase">
                Room music resumes automatically in <span class="font-mono text-[#d4ff00] text-base">{{ podiumCountdown }}s</span>...
              </h4>
              <p class="text-[11px] text-slate-400 font-mono">Your previous track timestamp is safely saved.</p>
            </div>

            <button
              v-if="isHost"
              type="button"
              class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider active:scale-95 transition-all cursor-pointer shrink-0"
              @click="closeOrLeave"
            >
              RESUME JUKEBOX 🎵
            </button>
            <button
              v-else
              type="button"
              class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#161a25] hover:bg-white text-white hover:text-[#090b10] border border-white/20 font-black text-xs uppercase tracking-wider active:scale-95 transition-all cursor-pointer shrink-0"
              @click="closeOrLeave"
            >
              BACK TO JUKEBOX 🎵
            </button>
          </div>
        </div>

      </main>

      <!-- Speaker Choice Confirmation Modal -->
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
            class="w-full max-w-md p-5 sm:p-6 rounded-2xl bg-[#11141d] border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.85)] flex flex-col text-center space-y-4"
          >
            <div
              class="w-12 h-12 rounded-xl bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] flex items-center justify-center text-2xl mx-auto"
            >
              🎧
            </div>

            <div class="space-y-1">
              <h3 class="text-base sm:text-lg font-black uppercase tracking-wider text-white font-display">
                CHOOSE TRIVIA AUDIO OUTPUT
              </h3>
              <p class="text-xs text-slate-300 leading-relaxed">
                Where would you like to hear the song clips? You can switch this anytime from the top bar.
              </p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <!-- Option 1: Room Speakers -->
              <button
                type="button"
                class="p-4 rounded-xl bg-[#161a25] hover:bg-white text-white hover:text-[#090b10] border border-white/15 flex flex-col items-center justify-center gap-1.5 transition cursor-pointer active:scale-95"
                @click="setSpeakerChoice('host')"
              >
                <span class="text-2xl">📢</span>
                <span class="text-xs font-black uppercase">Room Speakers</span>
                <span class="text-[10px] opacity-80 text-center leading-tight">Listen via the main host speakers</span>
              </button>

              <!-- Option 2: Self Speaker (This Device) -->
              <button
                type="button"
                class="p-4 rounded-xl bg-[#00f0ff] hover:bg-white text-[#090b10] font-black flex flex-col items-center justify-center gap-1.5 transition cursor-pointer active:scale-95"
                @click="setSpeakerChoice('self')"
              >
                <span class="text-2xl">🎧</span>
                <span class="text-xs font-black uppercase">Self Speaker</span>
                <span class="text-[10px] text-[#090b10]/80 text-center leading-tight">Play clips on your phone or headphones</span>
              </button>
            </div>

            <div class="text-[10px] font-mono text-slate-400 pt-1">
              Tip: Pick "This Device" if you're far away from the main room speakers.
            </div>
          </div>
        </div>
      </Transition>

    </div>
  </div>
</template>
