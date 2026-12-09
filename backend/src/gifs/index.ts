import { jukeboxDb } from "../db.ts";
import type { ChatGifMetadata, RoomGifItem } from "../types.ts";

export interface GifSearchItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  stillUrl?: string;
  width?: number;
  height?: number;
  provider: "room" | "klipy" | "giphy";
  useCount?: number;
  addedBy?: string;
  roomId?: number;
}

export interface GifSearchResponse {
  roomItems: GifSearchItem[];
  roomTotal: number;
  roomHasMore: boolean;
  externalItems: GifSearchItem[];
  externalHasMore: boolean;
  externalEnabled: boolean;
  externalProvider: "klipy" | "giphy" | null;
  externalRateLimited?: boolean;
}

const DIRECT_IMAGE_EXT_RE = /\.(gif|webp|png|jpe?g)(?:$|[?#])/i;

const KNOWN_GIF_HOSTS = new Set([
  "media.giphy.com",
  "i.giphy.com",
  "media0.giphy.com",
  "media1.giphy.com",
  "media2.giphy.com",
  "media3.giphy.com",
  "media4.giphy.com",
  "media.tenor.com",
  "media1.tenor.com",
  "media2.tenor.com",
  "c.tenor.com",
  "static.klipy.com",
  "media.klipy.com",
  "i.imgur.com",
  "cdn.discordapp.com",
  "media.discordapp.net",
]);

const TENOR_PAGE_HOSTS = new Set(["tenor.com", "www.tenor.com"]);
const GIPHY_PAGE_HOSTS = new Set(["giphy.com", "www.giphy.com"]);

const EXTERNAL_CACHE_TTL_MS = 60 * 60 * 1000; // 60 min cache keeps local apps well within 100/hr limits
const externalCache = new Map<string, { expiresAt: number; items: GifSearchItem[]; hasMore: boolean }>();
const resolvedLinkCache = new Map<string, { expiresAt: number; gif: ChatGifMetadata }>();

function titleFromSlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b(gif|tenor|giphy)\b/gi, "")
    .trim()
    .slice(0, 100);
}

function parseSafeHttpUrl(raw: string): URL | null {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.length > 1000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Synchronously validates & normalizes direct GIF/image links and Giphy page URLs.
 * Returns null for invalid URLs or pages that require async HTML resolution (like tenor.com/view/...).
 */
export function normalizeGifAttachment(input?: {
  url?: string;
  previewUrl?: string;
  title?: string;
  provider?: string;
}): ChatGifMetadata | null {
  if (!input?.url) return null;
  const parsed = parseSafeHttpUrl(input.url);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase();
  const cleanTitle = (input.title || "").trim().slice(0, 120);

  // Convert giphy.com/gifs/<slug>-<id> or giphy.com/embed/<id> to direct media URL
  if (GIPHY_PAGE_HOSTS.has(host)) {
    const gifsMatch = parsed.pathname.match(/^\/gifs\/(?:.*-)?([a-zA-Z0-9]+)\/?$/);
    const embedMatch = parsed.pathname.match(/^\/embed\/([a-zA-Z0-9]+)\/?$/);
    const id = gifsMatch?.[1] || embedMatch?.[1];
    if (id) {
      const directUrl = `https://media.giphy.com/media/${id}/giphy.gif`;
      const slugPart = gifsMatch ? parsed.pathname.replace(/^\/gifs\//, "").replace(new RegExp(`-${id}/?$`), "") : "";
      return {
        url: directUrl,
        previewUrl: directUrl,
        title: cleanTitle || titleFromSlug(slugPart) || "Giphy GIF",
        provider: "giphy",
      };
    }
    return null;
  }

  // Require either a known GIF/image CDN host or an explicit image extension
  const isKnownHost = KNOWN_GIF_HOSTS.has(host) || host.endsWith(".giphy.com") || host.endsWith(".tenor.com") || host.endsWith(".klipy.com");
  const hasImageExt = DIRECT_IMAGE_EXT_RE.test(parsed.pathname + parsed.search);
  if (!isKnownHost && !hasImageExt) {
    return null;
  }

  let provider: ChatGifMetadata["provider"] = "link";
  if (input.provider === "room" || input.provider === "klipy" || input.provider === "giphy" || input.provider === "tenor") {
    provider = input.provider;
  } else if (host.includes("giphy.com")) {
    provider = "giphy";
  } else if (host.includes("tenor.com")) {
    provider = "tenor";
  } else if (host.includes("klipy.com")) {
    provider = "klipy";
  }

  const parsedPreview = input.previewUrl ? parseSafeHttpUrl(input.previewUrl) : null;
  const safePreview = parsedPreview ? parsedPreview.toString() : parsed.toString();

  return {
    url: parsed.toString(),
    previewUrl: safePreview,
    title: cleanTitle || undefined,
    provider,
  };
}

function extractMetaContent(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, "i");
  return html.match(re1)?.[1] || html.match(re2)?.[1] || null;
}

/**
 * Resolves either a direct GIF link, a Giphy page URL, or an allowlisted Tenor view URL
 * into a validated direct ChatGifMetadata object.
 */
export async function resolveGifUrl(
  rawUrl: string,
  optionalTitle?: string,
  optionalProvider?: string
): Promise<ChatGifMetadata | null> {
  const direct = normalizeGifAttachment({
    url: rawUrl,
    title: optionalTitle,
    provider: optionalProvider,
  });
  if (direct) return direct;

  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();

  // Only fetch HTML from strictly allowlisted Tenor page URLs (SSRF-safe)
  if (TENOR_PAGE_HOSTS.has(host) && /^\/(view|gif)\//i.test(parsed.pathname)) {
    const cacheKey = parsed.toString();
    const cached = resolvedLinkCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return optionalTitle ? { ...cached.gif, title: optionalTitle.trim().slice(0, 120) } : cached.gif;
    }

    try {
      const res = await fetch(cacheKey, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; JukeboxBot/2.0)",
          Accept: "text/html",
        },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const html = (await res.text()).slice(0, 200_000);
      const ogImage = extractMetaContent(html, "og:image");
      const ogTitle = extractMetaContent(html, "og:title");
      if (!ogImage) return null;

      const resolved = normalizeGifAttachment({
        url: ogImage,
        title: (optionalTitle || "").trim() || (ogTitle ? titleFromSlug(ogTitle) : "") || "Tenor GIF",
        provider: "tenor",
      });
      if (!resolved) return null;

      resolvedLinkCache.set(cacheKey, {
        expiresAt: Date.now() + EXTERNAL_CACHE_TTL_MS,
        gif: resolved,
      });
      return resolved;
    } catch {
      return null;
    }
  }

  return null;
}

function getConfiguredExternalProvider(): { provider: "klipy" | "giphy"; apiKey: string } | null {
  const klipyKey = (process.env.KLIPY_API_KEY || "").trim();
  if (klipyKey) return { provider: "klipy", apiKey: klipyKey };
  const giphyKey = (process.env.GIPHY_API_KEY || "").trim();
  if (giphyKey) return { provider: "giphy", apiKey: giphyKey };
  return null;
}

function mapRoomGifToSearchItem(item: RoomGifItem): GifSearchItem {
  return {
    id: `room-${item.id}`,
    roomId: item.id,
    title: item.title || "Room GIF",
    url: item.url,
    previewUrl: item.previewUrl || item.url,
    provider: "room",
    useCount: item.useCount,
    addedBy: item.addedBy,
  };
}

async function fetchGiphy(
  apiKey: string,
  query: string,
  limit: number,
  offset: number
): Promise<{ items: GifSearchItem[]; hasMore: boolean; rateLimited?: boolean }> {
  const q = query.trim();
  const endpoint = q
    ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}&rating=pg-13`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(apiKey)}&limit=${limit}&offset=${offset}&rating=pg-13`;

  const res = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
  if (res.status === 429) return { items: [], hasMore: false, rateLimited: true };
  if (!res.ok) return { items: [], hasMore: false };

  const json = (await res.json()) as any;
  const rows: any[] = Array.isArray(json?.data) ? json.data : [];
  const items: GifSearchItem[] = [];
  for (const row of rows) {
    const url = row?.images?.original?.url || row?.images?.downsized_medium?.url || row?.images?.fixed_height?.url;
    const previewUrl =
      row?.images?.fixed_width_small?.webp ||
      row?.images?.fixed_width?.webp ||
      row?.images?.fixed_width_small?.url ||
      row?.images?.fixed_width?.url ||
      url;
    const stillUrl =
      row?.images?.fixed_width_still?.url ||
      row?.images?.downsized_still?.url ||
      row?.images?.fixed_height_still?.url ||
      undefined;
    if (!url) continue;
    const width = Number(row?.images?.fixed_width?.width) || undefined;
    const height = Number(row?.images?.fixed_width?.height) || undefined;
    items.push({
      id: `giphy-${row.id}`,
      title: String(row.title || "GIF").slice(0, 100),
      url,
      previewUrl,
      stillUrl,
      width,
      height,
      provider: "giphy",
    });
  }
  const pagination = json?.pagination;
  const hasMore =
    pagination && typeof pagination.total_count === "number"
      ? (Number(pagination.offset) || offset) + rows.length < pagination.total_count
      : rows.length >= limit;
  return { items, hasMore };
}

async function fetchKlipy(
  apiKey: string,
  query: string,
  limit: number,
  offset: number
): Promise<{ items: GifSearchItem[]; hasMore: boolean; rateLimited?: boolean }> {
  const q = query.trim();
  const page = Math.floor(offset / Math.max(1, limit)) + 1;
  const base = `https://api.klipy.com/api/v1/${encodeURIComponent(apiKey)}/gifs`;
  const endpoint = q
    ? `${base}/search?q=${encodeURIComponent(q)}&per_page=${limit}&page=${page}&customer_id=jukebox-room&content_filter=medium`
    : `${base}/trending?per_page=${limit}&page=${page}&customer_id=jukebox-room&content_filter=medium`;

  const res = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
  if (res.status === 429) return { items: [], hasMore: false, rateLimited: true };
  if (!res.ok) return { items: [], hasMore: false };

  const json = (await res.json()) as any;
  const rows: any[] = Array.isArray(json?.data?.data)
    ? json.data.data
    : Array.isArray(json?.data)
      ? json.data
      : [];

  const items: GifSearchItem[] = [];
  for (const row of rows) {
    const file = row?.file || {};
    const url = file?.hd?.gif?.url || file?.md?.gif?.url || file?.sm?.gif?.url || row?.url;
    const previewUrl =
      file?.xs?.webp?.url ||
      file?.sm?.webp?.url ||
      file?.xs?.gif?.url ||
      file?.sm?.gif?.url ||
      file?.md?.gif?.url ||
      url;
    const stillUrl = file?.xs?.jpg?.url || file?.sm?.jpg?.url || file?.md?.jpg?.url || undefined;
    if (!url) continue;
    items.push({
      id: `klipy-${row.id ?? row.slug ?? Math.random().toString(36).slice(2, 8)}`,
      title: String(row.title || row.slug || "GIF").slice(0, 100),
      url,
      previewUrl,
      stillUrl,
      provider: "klipy",
    });
  }
  const hasMore = Boolean(json?.data?.has_next ?? rows.length >= limit);
  return { items, hasMore };
}

export async function searchGifs(options: {
  query?: string;
  source?: "all" | "room" | "external";
  limit?: number;
  offset?: number;
}): Promise<GifSearchResponse> {
  const query = (options.query || "").trim();
  const source = options.source || "all";
  const limit = Math.min(Math.max(Number(options.limit) || 12, 1), 40);
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));

  const roomResult =
    source === "external"
      ? { items: [] as RoomGifItem[], total: 0, hasMore: false }
      : jukeboxDb.searchRoomGifsPaginated(query, limit, offset);
  const roomItems = roomResult.items.map(mapRoomGifToSearchItem);
  const extConfig = getConfiguredExternalProvider();

  if (!extConfig || source === "room") {
    return {
      roomItems,
      roomTotal: roomResult.total,
      roomHasMore: roomResult.hasMore,
      externalItems: [],
      externalHasMore: false,
      externalEnabled: Boolean(extConfig),
      externalProvider: extConfig?.provider || null,
    };
  }

  const cacheKey = `${extConfig.provider}:${query.toLowerCase()}:${limit}:${offset}`;
  const cached = externalCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      roomItems,
      roomTotal: roomResult.total,
      roomHasMore: roomResult.hasMore,
      externalItems: cached.items,
      externalHasMore: cached.hasMore,
      externalEnabled: true,
      externalProvider: extConfig.provider,
    };
  }

  try {
    const result =
      extConfig.provider === "klipy"
        ? await fetchKlipy(extConfig.apiKey, query, limit, offset)
        : await fetchGiphy(extConfig.apiKey, query, limit, offset);

    if (result.items.length > 0) {
      externalCache.set(cacheKey, {
        expiresAt: Date.now() + EXTERNAL_CACHE_TTL_MS,
        items: result.items,
        hasMore: result.hasMore,
      });
    }

    return {
      roomItems,
      roomTotal: roomResult.total,
      roomHasMore: roomResult.hasMore,
      externalItems: result.items,
      externalHasMore: result.hasMore,
      externalEnabled: true,
      externalProvider: extConfig.provider,
      externalRateLimited: result.rateLimited,
    };
  } catch {
    return {
      roomItems,
      roomTotal: roomResult.total,
      roomHasMore: roomResult.hasMore,
      externalItems: [],
      externalHasMore: false,
      externalEnabled: true,
      externalProvider: extConfig.provider,
    };
  }
}
