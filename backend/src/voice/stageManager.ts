import type { MemberRole, VoiceStageSpeaker, VoiceStageState } from "../types.ts";

export class VoiceStageManager {
  private readonly maxSpeakers = 4;
  private locked = false;
  private speakers = new Map<string, VoiceStageSpeaker>();
  private listeners = new Set<string>();

  public getState(): VoiceStageState {
    const speakers = Array.from(this.speakers.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    return {
      speakers,
      listenerCount: this.listeners.size,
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

  public setListening(clientId: string, enabled: boolean): boolean {
    if (enabled) {
      if (this.listeners.has(clientId)) return false;
      this.listeners.add(clientId);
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
    const speaker = this.speakers.get(clientId);
    if (!speaker) return false;
    let changed = false;
    if (speaker.nickname !== nickname) {
      speaker.nickname = nickname;
      changed = true;
    }
    if (speaker.role !== role) {
      speaker.role = role;
      changed = true;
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
    for (const id of this.listeners) {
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
