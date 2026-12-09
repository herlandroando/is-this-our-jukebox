import { describe, expect, it, beforeEach } from "bun:test";
import type { ServerWebSocket } from "bun";
import { jukeboxDb, ROLE_INACTIVITY_TTL_MS } from "../db.ts";
import { getAdminToken, getServerBootId } from "../adminToken.ts";
import { queueStore } from "../queue/store.ts";
import { wsHub, type WsUserData } from "./server.ts";

interface MockSocketHandle {
  ws: ServerWebSocket<WsUserData>;
  sent: any[];
  closedWith: Array<{ code?: number; reason?: string }>;
}

function createMockSocket(data: WsUserData): MockSocketHandle {
  const sent: any[] = [];
  const closedWith: Array<{ code?: number; reason?: string }> = [];
  const ws = {
    data,
    send(payload: string | BufferSource) {
      if (typeof payload === "string") {
        try {
          sent.push(JSON.parse(payload));
        } catch {
          sent.push(payload);
        }
      }
      return 1;
    },
    close(code?: number, reason?: string) {
      closedWith.push({ code, reason });
    },
  } as unknown as ServerWebSocket<WsUserData>;

  return { ws, sent, closedWith };
}

describe("Role Session Persistence, Anti-Spoofing & 3-Hour Inactivity", () => {
  beforeEach(() => {
    jukeboxDb.clearAllNonHostRoleSessions();
    jukeboxDb.deleteRoleSession("c_temp_host");
    queueStore.setDjPasscode("office-dj");
  });

  it("persists role_sessions in SQLite and rejects mismatched sessionToken", () => {
    const now = 1_700_000_000_000;
    jukeboxDb.upsertRoleSession({
      clientId: "c_alice",
      sessionToken: "secret_alice_token_123456",
      role: "dj",
      source: "passcode",
      now,
      ttlMs: ROLE_INACTIVITY_TTL_MS,
    });

    const wrong = jukeboxDb.getRoleSession("c_alice", "wrong_token_0000000000", now + 1000);
    expect(wrong.exists).toBe(true);
    expect(wrong.valid).toBe(false);
    expect(wrong.tokenMismatch).toBe(true);

    const valid = jukeboxDb.getRoleSession("c_alice", "secret_alice_token_123456", now + 1000);
    expect(valid.valid).toBe(true);
    expect(valid.tokenMismatch).toBe(false);
    expect(valid.session?.role).toBe("dj");
    expect(valid.session?.source).toBe("passcode");
  });

  it("extends expiration on touchRoleSession and prunes after 3 hours of inactivity", () => {
    const t0 = 1_700_000_000_000;
    jukeboxDb.upsertRoleSession({
      clientId: "c_bob",
      sessionToken: "secret_bob_token_12345678",
      role: "vip",
      source: "manual",
      now: t0,
      ttlMs: ROLE_INACTIVITY_TTL_MS,
    });

    // Activity 2 hours later pushes expiration to t0 + 5h
    const t2h = t0 + 2 * 60 * 60 * 1000;
    expect(jukeboxDb.touchRoleSession("c_bob", t2h, ROLE_INACTIVITY_TTL_MS)).toBe(true);

    // At t0 + 4h (only 2h since last activity), still valid
    const t4h = t0 + 4 * 60 * 60 * 1000;
    expect(jukeboxDb.pruneExpiredRoleSessions(t4h)).toEqual([]);
    expect(jukeboxDb.getRoleSession("c_bob", "secret_bob_token_12345678", t4h).valid).toBe(true);

    // At t2h + 3h + 1ms, expired and pruned
    const tExpired = t2h + ROLE_INACTIVITY_TTL_MS + 1;
    expect(jukeboxDb.pruneExpiredRoleSessions(tExpired)).toEqual(["c_bob"]);
    expect(jukeboxDb.getRoleSession("c_bob", "secret_bob_token_12345678", tExpired).exists).toBe(false);
  });

  it("restores DJ/VIP/Listener role across disconnect + reconnect and blocks clientId spoofing", async () => {
    const id1 = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_reconn_1",
      rawSessionToken: null,
      isAdmin: false,
      requestedNickname: "Dina",
    });
    const sock1 = createMockSocket({
      id: id1.id,
      ip: "10.0.0.10",
      nickname: id1.nickname,
      role: id1.role,
      roleSource: id1.roleSource,
      sessionToken: id1.sessionToken,
      isAdmin: id1.isAdmin,
      connectedAt: Date.now(),
      lastActiveAt: id1.lastActiveAt,
    });
    wsHub.handleOpen(sock1.ws);

    // Claim DJ via passcode
    await wsHub.handleMessage(sock1.ws, JSON.stringify({ type: "claimRole", passcode: "office-dj" }));
    expect(sock1.ws.data.role).toBe("dj");

    // Attacker tries to spoof victim's clientId while victim is online (without victim's sessionToken)
    const attacker = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_reconn_1",
      rawSessionToken: "attacker_fake_token_12345",
      isAdmin: false,
      requestedNickname: "Attacker",
    });
    expect(attacker.id).not.toBe("c_reconn_1");
    expect(attacker.role).toBe("member");

    // Victim disconnects (page refresh / mobile sleep)
    wsHub.handleClose(sock1.ws);

    // Attacker tries again while victim is offline
    const attackerOffline = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_reconn_1",
      rawSessionToken: "attacker_fake_token_12345",
      isAdmin: false,
      requestedNickname: "Attacker",
    });
    expect(attackerOffline.id).not.toBe("c_reconn_1");
    expect(attackerOffline.role).toBe("member");

    // Victim reconnects with matching clientId + sessionToken -> role restored!
    const restored = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_reconn_1",
      rawSessionToken: id1.sessionToken,
      isAdmin: false,
      requestedNickname: "Dina",
    });
    expect(restored.id).toBe("c_reconn_1");
    expect(restored.role).toBe("dj");
    expect(restored.roleSource).toBe("passcode");
  });

  it("revokes passcode-claimed DJs on passcode change while keeping manually assigned DJs", async () => {
    const adminToken = getAdminToken();
    const hostIdent = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "host_dj",
      isAdmin: true,
      requestedNickname: "Host DJ",
    });
    const host = createMockSocket({
      id: hostIdent.id,
      ip: "127.0.0.1",
      nickname: hostIdent.nickname,
      role: hostIdent.role,
      sessionToken: hostIdent.sessionToken,
      isAdmin: true,
      connectedAt: Date.now(),
      lastActiveAt: Date.now(),
    });
    wsHub.handleOpen(host.ws);

    const passDjIdent = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_pass_dj",
      isAdmin: false,
      requestedNickname: "PassDJ",
    });
    const passDj = createMockSocket({
      id: passDjIdent.id,
      ip: "10.0.0.21",
      nickname: passDjIdent.nickname,
      role: "member",
      sessionToken: passDjIdent.sessionToken,
      isAdmin: false,
      connectedAt: Date.now(),
      lastActiveAt: Date.now(),
    });
    wsHub.handleOpen(passDj.ws);

    const manualDjIdent = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_manual_dj",
      isAdmin: false,
      requestedNickname: "ManualDJ",
    });
    const manualDj = createMockSocket({
      id: manualDjIdent.id,
      ip: "10.0.0.22",
      nickname: manualDjIdent.nickname,
      role: "member",
      sessionToken: manualDjIdent.sessionToken,
      isAdmin: false,
      connectedAt: Date.now(),
      lastActiveAt: Date.now(),
    });
    wsHub.handleOpen(manualDj.ws);

    await wsHub.handleMessage(passDj.ws, JSON.stringify({ type: "claimRole", passcode: "office-dj" }));
    await wsHub.handleMessage(
      host.ws,
      JSON.stringify({ type: "setRole", targetClientId: "c_manual_dj", role: "dj", token: adminToken })
    );

    expect(passDj.ws.data.role).toBe("dj");
    expect(manualDj.ws.data.role).toBe("dj");

    // Host changes DJ passcode -> only passcode-claimed DJ should be downgraded
    await wsHub.handleMessage(
      host.ws,
      JSON.stringify({ type: "setDjPasscode", passcode: "friday-night", token: adminToken })
    );

    expect(passDj.ws.data.role).toBe("member");
    expect(passDj.sent.some((m) => m.type === "roleExpired" && m.reason === "passcode_changed")).toBe(true);
    expect(host.sent.some((m) => m.type === "djPasscodeSync" && m.djPasscode === "friday-night")).toBe(true);

    // Manually assigned DJ remains DJ
    expect(manualDj.ws.data.role).toBe("dj");

    // Host resets all roles -> manual DJ is also downgraded, Host remains host
    await wsHub.handleMessage(host.ws, JSON.stringify({ type: "resetAllRoles", token: adminToken }));
    expect(manualDj.ws.data.role).toBe("member");
    expect(manualDj.sent.some((m) => m.type === "roleExpired" && m.reason === "host_reset")).toBe(true);
    expect(host.ws.data.role).toBe("host");
    expect(host.ws.data.isAdmin).toBe(true);

    wsHub.handleClose(passDj.ws);
    wsHub.handleClose(manualDj.ws);
    wsHub.handleClose(host.ws);
  });

  it("ignores ping for inactivity and expires connected non-host roles after 3h idle", async () => {
    const adminToken = getAdminToken();
    const hostIdent = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "host_dj",
      isAdmin: true,
    });
    const host = createMockSocket({
      id: hostIdent.id,
      ip: "127.0.0.1",
      nickname: "Host DJ",
      role: "host",
      sessionToken: hostIdent.sessionToken,
      isAdmin: true,
      connectedAt: Date.now(),
      lastActiveAt: Date.now() - ROLE_INACTIVITY_TTL_MS - 60_000,
    });
    wsHub.handleOpen(host.ws);

    const listenerIdent = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_idle_listener",
      isAdmin: false,
    });
    const listenerSock = createMockSocket({
      id: listenerIdent.id,
      ip: "10.0.0.30",
      nickname: "IdleUser",
      role: "member",
      sessionToken: listenerIdent.sessionToken,
      isAdmin: false,
      connectedAt: Date.now(),
      lastActiveAt: Date.now(),
    });
    wsHub.handleOpen(listenerSock.ws);

    await wsHub.handleMessage(
      host.ws,
      JSON.stringify({ type: "setRole", targetClientId: "c_idle_listener", role: "listener", token: adminToken })
    );
    expect(listenerSock.ws.data.role).toBe("listener");

    const activeBeforePing = listenerSock.ws.data.lastActiveAt;
    await wsHub.handleMessage(listenerSock.ws, JSON.stringify({ type: "ping" }));
    expect(listenerSock.ws.data.lastActiveAt).toBe(activeBeforePing);

    // Simulate 3h+1s passing without real user action
    const expiredCount = await wsHub.sweepExpiredRoleSessions(activeBeforePing + ROLE_INACTIVITY_TTL_MS + 1000);
    expect(expiredCount).toBeGreaterThanOrEqual(1);
    expect(listenerSock.ws.data.role).toBe("member");
    expect(listenerSock.sent.some((m) => m.type === "roleExpired" && m.reason === "inactivity")).toBe(true);

    // Permanent Host is never expired by inactivity sweep
    expect(host.ws.data.role).toBe("host");
    expect(host.ws.data.isAdmin).toBe(true);

    // Also verify bootId check invalidates stale claimRole admin_token rows
    jukeboxDb.upsertRoleSession({
      clientId: "c_temp_host",
      sessionToken: "secret_temp_host_1234567",
      role: "host",
      source: "admin_token",
      bootId: `${getServerBootId()}_old_boot`,
    });
    const staleHost = wsHub.resolveWsUpgradeIdentity({
      requestedClientId: "c_temp_host",
      rawSessionToken: "secret_temp_host_1234567",
      isAdmin: false,
    });
    expect(staleHost.role).toBe("member");
    expect(staleHost.isAdmin).toBe(false);

    wsHub.handleClose(listenerSock.ws);
    wsHub.handleClose(host.ws);
  });
});
