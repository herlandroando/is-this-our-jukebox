import { ref, watch } from "vue";
import { jukeboxClient } from "./ws.ts";
import type { VoiceSignalPayload } from "./types.ts";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

interface InboundPeerEntry {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  cleanupAnalyser?: () => void;
}

interface OutboundPeerEntry {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
}

function applyOpusBitrate(sdp: string, kbps: number): string {
  const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  if (!opusMatch) return sdp;
  const pt = opusMatch[1];
  const maxBps = Math.round(kbps * 1000);
  const fmtpRe = new RegExp(`(a=fmtp:${pt}\\s+)([^\\r\\n]+)`, "i");
  if (fmtpRe.test(sdp)) {
    return sdp.replace(fmtpRe, (_all, prefix, params) => {
      let cleaned = String(params)
        .replace(/maxaveragebitrate=\d+;?/gi, "")
        .replace(/stereo=\d+;?/gi, "")
        .trim();
      if (cleaned && !cleaned.endsWith(";")) cleaned += ";";
      return `${prefix}${cleaned}maxaveragebitrate=${maxBps};stereo=0;useinbandfec=1`;
    });
  }
  return sdp;
}

function loadSavedVolume(): number {
  try {
    const raw = localStorage.getItem("jukebox_stage_voice_vol");
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)));
    }
  } catch {}
  return 85;
}

class StageVoiceController {
  public readonly isMicSupported: boolean =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  public isOnStage = ref(false);
  public isMicMuted = ref(false);
  public isRawKaraokeMode = ref(false);
  public isListening = ref(false);
  public isJoining = ref(false);
  public stageVolume = ref<number>(loadSavedVolume());
  public micError = ref("");
  public speakingClientIds = ref<Set<string>>(new Set());

  private localStream: MediaStream | null = null;
  private localAnalyserCleanup: (() => void) | null = null;
  private outboundPeers = new Map<string, OutboundPeerEntry>();
  private inboundPeers = new Map<string, InboundPeerEntry>();
  private initialized = false;

  constructor() {
    this.init();
  }

  private init() {
    if (this.initialized || typeof window === "undefined") return;
    this.initialized = true;

    jukeboxClient.onVoiceListenersSync((listenerIds) => {
      if (!this.isOnStage.value || !this.localStream) return;
      for (const listenerId of listenerIds) {
        if (listenerId !== jukeboxClient.clientId.value) {
          void this.createOutboundOffer(listenerId);
        }
      }
    });

    jukeboxClient.onVoiceListenerJoined((listenerId) => {
      if (!this.isOnStage.value || !this.localStream) return;
      if (listenerId !== jukeboxClient.clientId.value) {
        void this.createOutboundOffer(listenerId);
      }
    });

    jukeboxClient.onVoiceListenerLeft((listenerId) => {
      this.closeOutboundPeer(listenerId);
    });

    jukeboxClient.onVoiceSignal(({ fromClientId, signal }) => {
      void this.handleIncomingSignal(fromClientId, signal);
    });

    jukeboxClient.onVoiceKicked((reason) => {
      this.teardownLocalStage(false);
      this.micError.value = reason || "Removed from stage by Host/DJ.";
    });

    jukeboxClient.onWelcome(() => {
      // On WS reconnect, close stale P2P connections and re-register active listener/speaker state
      this.closeAllInboundPeers();
      this.closeAllOutboundPeers();
      if (this.isListening.value) {
        jukeboxClient.setVoiceListening(true);
      }
      if (this.isOnStage.value && this.localStream) {
        jukeboxClient.joinVoiceStage(this.isRawKaraokeMode.value);
      }
    });

    watch(
      () => jukeboxClient.voiceStage.value.speakers,
      (speakers) => {
        const activeIds = new Set(speakers.map((s) => s.clientId));
        for (const peerId of Array.from(this.inboundPeers.keys())) {
          if (!activeIds.has(peerId)) {
            this.closeInboundPeer(peerId);
          }
        }
        // If server no longer lists us as a speaker (e.g. reset), clean up local mic
        const myId = jukeboxClient.clientId.value;
        if (this.isOnStage.value && myId && !activeIds.has(myId) && !this.isJoining.value) {
          // Wait for stateSync confirmation only after join settles; if removed, close local stream
          // Handled explicitly via voice:kicked or leaveStage to avoid transient race during join
        }
      },
      { deep: true }
    );

    watch(this.stageVolume, (val) => {
      const clamped = Math.max(0, Math.min(100, Math.round(val)));
      try {
        localStorage.setItem("jukebox_stage_voice_vol", String(clamped));
      } catch {}
      const linear = clamped / 100;
      for (const entry of this.inboundPeers.values()) {
        entry.audioEl.volume = linear;
      }
    });
  }

  private setSpeaking(clientId: string, active: boolean) {
    const has = this.speakingClientIds.value.has(clientId);
    if (has === active) return;
    const next = new Set(this.speakingClientIds.value);
    if (active) next.add(clientId);
    else next.delete(clientId);
    this.speakingClientIds.value = next;
  }

  private attachLevelMeter(clientId: string, stream: MediaStream, isMutedFn?: () => boolean): () => void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return () => {};

    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let silenceGain: GainNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;

    try {
      ctx = new AudioCtx();
      source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      silenceGain = ctx.createGain();
      silenceGain.gain.value = 0;

      source.connect(analyser);
      analyser.connect(silenceGain);
      silenceGain.connect(ctx.destination);

      const data = new Uint8Array(analyser.frequencyBinCount);
      timer = setInterval(() => {
        if (isMutedFn && isMutedFn()) {
          this.setSpeaking(clientId, false);
          return;
        }
        analyser.getByteTimeDomainData(data);
        let maxDev = 0;
        for (let i = 0; i < data.length; i++) {
          const dev = Math.abs(data[i] - 128);
          if (dev > maxDev) maxDev = dev;
        }
        this.setSpeaking(clientId, maxDev > 6);
      }, 130);
    } catch {
      if (ctx) void ctx.close().catch(() => {});
      return () => {};
    }

    return () => {
      if (timer) clearInterval(timer);
      try {
        source?.disconnect();
        silenceGain?.disconnect();
      } catch {}
      if (ctx) void ctx.close().catch(() => {});
      this.setSpeaking(clientId, false);
    };
  }

  public async joinStage(): Promise<boolean> {
    this.micError.value = "";
    if (!this.isMicSupported) {
      this.micError.value = "Live Mic requires HTTPS (Cloudflare Tunnel) or localhost.";
      return false;
    }
    if (this.isOnStage.value || this.isJoining.value) return true;

    this.isJoining.value = true;
    try {
      const raw = this.isRawKaraokeMode.value;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: !raw,
          autoGainControl: !raw,
        },
        video: false,
      });

      this.localStream = stream;
      this.isMicMuted.value = false;
      this.isOnStage.value = true;

      const myId = jukeboxClient.clientId.value || "self";
      this.localAnalyserCleanup = this.attachLevelMeter(myId, stream, () => this.isMicMuted.value);

      jukeboxClient.joinVoiceStage(raw);
      return true;
    } catch (err: any) {
      const msg = err?.name === "NotAllowedError"
        ? "Microphone permission denied. Allow mic access in your browser."
        : err?.message || "Could not access microphone.";
      this.micError.value = msg;
      this.teardownLocalStage(false);
      return false;
    } finally {
      this.isJoining.value = false;
    }
  }

  public leaveStage() {
    this.micError.value = "";
    this.teardownLocalStage(true);
  }

  private teardownLocalStage(notifyServer: boolean) {
    this.isOnStage.value = false;
    this.isMicMuted.value = false;
    if (this.localAnalyserCleanup) {
      this.localAnalyserCleanup();
      this.localAnalyserCleanup = null;
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.localStream = null;
    }
    this.closeAllOutboundPeers();
    if (notifyServer) {
      jukeboxClient.leaveVoiceStage();
    }
  }

  public toggleMute() {
    if (!this.isOnStage.value || !this.localStream) return;
    const nextMuted = !this.isMicMuted.value;
    this.isMicMuted.value = nextMuted;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    jukeboxClient.setVoiceMuted(nextMuted);
  }

  public async toggleRawKaraokeMode() {
    const nextRaw = !this.isRawKaraokeMode.value;
    this.isRawKaraokeMode.value = nextRaw;

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        try {
          await track.applyConstraints({
            echoCancellation: true,
            noiseSuppression: !nextRaw,
            autoGainControl: !nextRaw,
          });
        } catch {
          // Some browsers don't support dynamic constraint switching on active mic track
        }
      }
    }

    if (this.isOnStage.value) {
      jukeboxClient.setVoiceRawMode(nextRaw);
    }
  }

  public setListening(enabled: boolean) {
    this.isListening.value = enabled;
    jukeboxClient.setVoiceListening(enabled);
    if (!enabled) {
      this.closeAllInboundPeers();
    }
  }

  public toggleListening() {
    this.setListening(!this.isListening.value);
  }

  private async createOutboundOffer(listenerId: string) {
    if (!this.localStream) return;
    this.closeOutboundPeer(listenerId);

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const entry: OutboundPeerEntry = { pc, pendingIce: [] };
    this.outboundPeers.set(listenerId, entry);

    for (const track of this.localStream.getAudioTracks()) {
      pc.addTrack(track, this.localStream);
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        jukeboxClient.sendVoiceSignal(listenerId, {
          type: "ice",
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.closeOutboundPeer(listenerId);
      }
    };

    try {
      const offer = await pc.createOffer();
      const targetKbps = this.isRawKaraokeMode.value ? 64 : 32;
      const tunedSdp = offer.sdp ? applyOpusBitrate(offer.sdp, targetKbps) : offer.sdp;
      await pc.setLocalDescription({ type: "offer", sdp: tunedSdp });
      if (pc.localDescription?.sdp) {
        jukeboxClient.sendVoiceSignal(listenerId, {
          type: "offer",
          sdp: pc.localDescription.sdp,
        });
      }
    } catch {
      this.closeOutboundPeer(listenerId);
    }
  }

  private async handleIncomingSignal(fromClientId: string, signal: VoiceSignalPayload) {
    if (signal.type === "offer" && signal.sdp) {
      if (!this.isListening.value || fromClientId === jukeboxClient.clientId.value) return;
      this.closeInboundPeer(fromClientId);

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.setAttribute("playsinline", "true");
      audioEl.volume = Math.max(0, Math.min(1, this.stageVolume.value / 100));

      const entry: InboundPeerEntry = { pc, audioEl, pendingIce: [] };
      this.inboundPeers.set(fromClientId, entry);

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        audioEl.srcObject = stream;
        void audioEl.play().catch(() => {});
        if (!entry.cleanupAnalyser) {
          entry.cleanupAnalyser = this.attachLevelMeter(fromClientId, stream);
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          jukeboxClient.sendVoiceSignal(fromClientId, {
            type: "ice",
            candidate: e.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          this.closeInboundPeer(fromClientId);
        }
      };

      try {
        await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
        for (const candidate of entry.pendingIce) {
          await pc.addIceCandidate(candidate).catch(() => {});
        }
        entry.pendingIce = [];

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription?.sdp) {
          jukeboxClient.sendVoiceSignal(fromClientId, {
            type: "answer",
            sdp: pc.localDescription.sdp,
          });
        }
      } catch {
        this.closeInboundPeer(fromClientId);
      }
      return;
    }

    if (signal.type === "answer" && signal.sdp) {
      const outbound = this.outboundPeers.get(fromClientId);
      if (!outbound) return;
      try {
        await outbound.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
        for (const candidate of outbound.pendingIce) {
          await outbound.pc.addIceCandidate(candidate).catch(() => {});
        }
        outbound.pendingIce = [];
      } catch {
        this.closeOutboundPeer(fromClientId);
      }
      return;
    }

    if (signal.type === "ice" && signal.candidate) {
      const candidateInit = signal.candidate as RTCIceCandidateInit;
      const inbound = this.inboundPeers.get(fromClientId);
      if (inbound) {
        if (inbound.pc.remoteDescription) {
          await inbound.pc.addIceCandidate(candidateInit).catch(() => {});
        } else {
          inbound.pendingIce.push(candidateInit);
        }
      }
      const outbound = this.outboundPeers.get(fromClientId);
      if (outbound) {
        if (outbound.pc.remoteDescription) {
          await outbound.pc.addIceCandidate(candidateInit).catch(() => {});
        } else {
          outbound.pendingIce.push(candidateInit);
        }
      }
    }
  }

  private closeOutboundPeer(clientId: string) {
    const entry = this.outboundPeers.get(clientId);
    if (!entry) return;
    try {
      entry.pc.close();
    } catch {}
    this.outboundPeers.delete(clientId);
  }

  private closeAllOutboundPeers() {
    for (const id of Array.from(this.outboundPeers.keys())) {
      this.closeOutboundPeer(id);
    }
  }

  private closeInboundPeer(clientId: string) {
    const entry = this.inboundPeers.get(clientId);
    if (!entry) return;
    if (entry.cleanupAnalyser) {
      entry.cleanupAnalyser();
    }
    try {
      entry.audioEl.pause();
      entry.audioEl.srcObject = null;
    } catch {}
    try {
      entry.pc.close();
    } catch {}
    this.inboundPeers.delete(clientId);
  }

  private closeAllInboundPeers() {
    for (const id of Array.from(this.inboundPeers.keys())) {
      this.closeInboundPeer(id);
    }
  }
}

export const stageVoice = new StageVoiceController();
