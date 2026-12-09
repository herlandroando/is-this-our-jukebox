import { randomBytes, randomUUID } from "node:crypto";

const token = randomBytes(24).toString("base64url");
const serverBootId = randomUUID();

export function getAdminToken(): string {
  return token;
}

export function getServerBootId(): string {
  return serverBootId;
}

export function verifyAdminToken(candidate?: string): boolean {
  if (!candidate || typeof candidate !== "string") return false;
  return candidate.trim() === token;
}
