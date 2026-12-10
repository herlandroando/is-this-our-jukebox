import type { MemberRole, VoiceStageListener, VoiceStageSpeaker, VoiceStageState } from "../types.ts";

export class VoiceStageManager {
  private readonly maxSpeakers = 4;
  private locked = false;
  private speakers = new Map<string, VoiceStageSpeaker>();
  private listeners = new Map<string, VoiceStageListener>();

  public getState(): VoiceStageState {
    const speakers = Array.from(this.speakers.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    const listeners = Array.from(this.listeners.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    return {
      speakers,
      listeners,
      listenerCount: listeners.length,
      maxSpeakers: this.maxSpeakers,
      locked: this.locked,
    };
  }

  public joinStage(client: {
    clientId: string;
    nickname: string;
    role: MemberRole;
    isHostOrDj: boolean;
    rawMode?: boolean;
  }): { ok: true; state: VoiceStageState } | { ok: false; error: string } {
    if (this.locked && !client.isHostOrDj) {
      return { ok: false, error: "Live Stage Mic is locked by Host/DJ." };
    }

    const existing = this.speakers.get(client.clientId);
    if (!existing && this.speakers.size >= this.maxSpeakers) {
      return { ok: false, error: `Stage is full (max ${this.maxSpeakers} speakers).` };
    }

    const speaker: VoiceStageSpeaker = existing
      ? {
          ...existing,
          nickname: client.nickname,
          role: client.role,
          rawMode: client.rawMode ?? existing.rawMode,
        }
      : {
          clientId: client.clientId,
          nickname: client.nickname,
          role: client.role,
          muted: false,
          rawMode: Boolean(client.rawMode),
          joinedAt: Date.now(),
        };

    this.speakers.set(client.clientId, speaker);
    return { ok: true, state: this.getState() };
  }

  public leaveStage(clientId: string): boolean {
    return this.speakers.delete(clientId);
  }

  public setMuted(clientId: string, muted: boolean): boolean {
    const speaker = this.speakers.get(clientId);
    if (!speaker || speaker.muted === muted) return false;
    speaker.muted = muted;
    return true;
  }

  public setRawMode(clientId: string, rawMode: boolean): boolean {
    const speaker = this.speakers.get(clientId);
    if (!speaker || speaker.rawMode === rawMode) return false;
    speaker.rawMode = rawMode;
    return true;
  }

  public setListening(
    client: string | { clientId: string; nickname?: string; role?: MemberRole },
    enabled: boolean
  ): boolean {
    const clientId = typeof client === "string" ? client : client.clientId;
    if (!clientId) return false;

    if (enabled) {
      const nickname = (typeof client === "string" ? undefined : client.nickname)?.trim() || "Anonymous";
      const role: MemberRole = (typeof client === "string" ? undefined : client.role) || "member";
      const existing = this.listeners.get(clientId);
      if (existing) {
        let changed = false;
        if (typeof client !== "string") {
          if (client.nickname !== undefined && existing.nickname !== nickname) {
            existing.nickname = nickname;
            changed = true;
          }
          if (client.role !== undefined && existing.role !== role) {
            existing.role = role;
            changed = true;
          }
        }
        return changed;
      }
      this.listeners.set(clientId, {
        clientId,
        nickname,
        role,
        joinedAt: Date.now(),
      });
      return true;
    }
    return this.listeners.delete(clientId);
  }

  public kickSpeaker(targetClientId: string): boolean {
    return this.speakers.delete(targetClientId);
  }

  public setLocked(locked: boolean): VoiceStageState {
    this.locked = locked;
    return this.getState();
  }

  public updateNicknameOrRole(clientId: string, nickname: string, role: MemberRole): boolean {
    let changed = false;
    const speaker = this.speakers.get(clientId);
    if (speaker) {
      if (speaker.nickname !== nickname) {
        speaker.nickname = nickname;
        changed = true;
      }
      if (speaker.role !== role) {
        speaker.role = role;
        changed = true;
      }
    }
    const listener = this.listeners.get(clientId);
    if (listener) {
      if (listener.nickname !== nickname) {
        listener.nickname = nickname;
        changed = true;
      }
      if (listener.role !== role) {
        listener.role = role;
        changed = true;
      }
    }
    return changed;
  }

  public removeClient(clientId: string): { wasSpeaker: boolean; wasListener: boolean; changed: boolean } {
    const wasSpeaker = this.speakers.delete(clientId);
    const wasListener = this.listeners.delete(clientId);
    return {
      wasSpeaker,
      wasListener,
      changed: wasSpeaker || wasListener,
    };
  }

  public getSpeakerIds(excludeClientId?: string): string[] {
    const ids: string[] = [];
    for (const id of this.speakers.keys()) {
      if (id !== excludeClientId) ids.push(id);
    }
    return ids;
  }

  public getListenerIds(excludeClientId?: string): string[] {
    const ids: string[] = [];
    for (const id of this.listeners.keys()) {
      if (id !== excludeClientId) ids.push(id);
    }
    return ids;
  }

  public isSpeaker(clientId: string): boolean {
    return this.speakers.has(clientId);
  }

  public reset() {
    this.locked = false;
    this.speakers.clear();
    this.listeners.clear();
  }
}

export const voiceStageManager = new VoiceStageManager();
