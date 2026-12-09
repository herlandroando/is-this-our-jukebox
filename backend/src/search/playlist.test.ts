import { describe, expect, it } from "bun:test";
import { normalizeYtDlpEntry, parseCatalogInput } from "./playlist.ts";

describe("Catalog URL Parser & Playlist Normalizer", () => {
  it("detects standard and official YouTube playlist URLs", () => {
    expect(parseCatalogInput("https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI")).toEqual({
      kind: "youtube_playlist",
      playlistId: "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
      url: "https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
    });

    expect(
      parseCatalogInput("https://music.youtube.com/playlist?list=RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs")
    ).toEqual({
      kind: "youtube_playlist",
      playlistId: "RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs",
      url: "https://www.youtube.com/playlist?list=RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs",
    });

    expect(
      parseCatalogInput("https://music.youtube.com/playlist?list=OLAK5uy_k9f2d8v6Y1v2m8z7q8X0t1Y2a3B4c5D6e")
    ).toEqual({
      kind: "youtube_playlist",
      playlistId: "OLAK5uy_k9f2d8v6Y1v2m8z7q8X0t1Y2a3B4c5D6e",
      url: "https://www.youtube.com/playlist?list=OLAK5uy_k9f2d8v6Y1v2m8z7q8X0t1Y2a3B4c5D6e",
    });
  });

  it("detects watch URLs with attached list= as smart watch_with_list", () => {
    expect(
      parseCatalogInput("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs")
    ).toEqual({
      kind: "youtube_watch_with_list",
      videoId: "dQw4w9WgXcQ",
      playlistId: "RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs",
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      playlistUrl: "https://www.youtube.com/playlist?list=RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs",
    });

    expect(
      parseCatalogInput("https://youtu.be/dQw4w9WgXcQ?list=RDdQw4w9WgXcQ")
    ).toEqual({
      kind: "youtube_watch_with_list",
      videoId: "dQw4w9WgXcQ",
      playlistId: "RDdQw4w9WgXcQ",
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      playlistUrl: "https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ",
    });
  });

  it("detects single YouTube videos, SoundCloud tracks, SoundCloud sets, and plain text", () => {
    expect(parseCatalogInput("https://youtu.be/dQw4w9WgXcQ")).toEqual({
      kind: "youtube_video",
      videoId: "dQw4w9WgXcQ",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });

    expect(parseCatalogInput("https://www.youtube.com/shorts/abcDEF12345")).toEqual({
      kind: "youtube_video",
      videoId: "abcDEF12345",
      url: "https://www.youtube.com/watch?v=abcDEF12345",
    });

    expect(parseCatalogInput("https://soundcloud.com/lofi-girl/sets/lofi-hip-hop-beats")).toEqual({
      kind: "soundcloud_playlist",
      url: "https://soundcloud.com/lofi-girl/sets/lofi-hip-hop-beats",
    });

    expect(parseCatalogInput("https://soundcloud.com/lofi-girl/midnight-coffee")).toEqual({
      kind: "soundcloud_track",
      url: "https://soundcloud.com/lofi-girl/midnight-coffee",
    });

    expect(parseCatalogInput("Sheila On 7 Dan")).toEqual({
      kind: "text",
      query: "Sheila On 7 Dan",
    });
  });

  it("normalizes yt-dlp flat-playlist entries and skips deleted/private items", () => {
    expect(
      normalizeYtDlpEntry(
        {
          id: "78wrful9cVU",
          title: "drop dead",
          uploader: "Olivia Rodrigo - Topic",
          duration: 251.4,
        },
        "yt"
      )
    ).toEqual({
      id: "78wrful9cVU",
      provider: "yt",
      title: "drop dead",
      artist: "Olivia Rodrigo",
      thumbnail: "https://i.ytimg.com/vi/78wrful9cVU/hqdefault.jpg",
      duration: 251,
    });

    expect(
      normalizeYtDlpEntry(
        {
          id: "123456789",
          title: "Chill Beat",
          uploader: "Producer",
          duration: 180,
          webpage_url: "https://soundcloud.com/producer/chill-beat",
        },
        "sc"
      )
    ).toEqual({
      id: "sc:123456789",
      provider: "sc",
      permalink: "https://soundcloud.com/producer/chill-beat",
      title: "Chill Beat",
      artist: "Producer",
      thumbnail: "",
      duration: 180,
    });

    expect(normalizeYtDlpEntry({ id: "dead1", title: "[Deleted video]" }, "yt")).toBeNull();
    expect(normalizeYtDlpEntry({ id: "priv1", title: "[Private video]" }, "yt")).toBeNull();
  });
});
