import { describe, expect, it } from "vitest";
import { pickMainFrame, selectSiteTrack, siteCaptionTracks, siteFilePrefix, siteTracks, textTrackCues, videoScore } from "../lib/sitecaptions";
import { parse } from "../lib/subparse";
import { canAutoLoad, cuesToSrt } from "../lib/ytcaptions";

function video(width: number, height: number, paused: boolean): HTMLVideoElement {
  return {
    paused, volume: 1,
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height })
  } as HTMLVideoElement;
}

describe("site captions", () => {
  it("excludes both fullscreen overlay tracks from listing and hiding while keeping site tracks", () => {
    const native = (label: string, language = "", kind = "subtitles") => ({ label, language, kind, mode: "showing" });
    const liveOverlay = native("Subtitles (live)");
    const fileOverlay = native("Subtitles (file)");
    const siteElementTrack = native("Subtitles (file)");
    const siteDynamicTrack = native("Subtitles (live)", "en");
    const siteCaptions = native("Türkçe", "tr", "captions");
    const trackElement = { track: siteElementTrack, hasAttribute: (name: string) => name === "src" };
    const player = {
      textTracks: [liveOverlay, fileOverlay, siteElementTrack, siteDynamicTrack, siteCaptions],
      querySelectorAll: () => [trackElement]
    } as unknown as HTMLVideoElement;

    expect(Array.from(siteCaptionTracks(player), ({ native }) => native))
      .toEqual([siteElementTrack, siteDynamicTrack, siteCaptions]);
    expect(siteTracks(player).map(({ native }) => native))
      .toEqual([siteElementTrack, siteDynamicTrack, siteCaptions]);
  });

  it("preserves native times, overlapping cues and text through SRT", () => {
    const native = [
      { startTime: 1.125, endTime: 3, text: "<v Ada>İlk</v>\nSatır", getCueAsHTML: () => ({ textContent: "İlk\nSatır" }) },
      { startTime: 2, endTime: 2.5, text: "A & B <3" },
      { startTime: 6, endTime: 5, text: "Invalid interval" },
      { startTime: 7, endTime: 8, value: "metadata" }
    ] as unknown as TextTrackCue[];
    expect(parse(cuesToSrt(textTrackCues(native)))).toEqual([
      { start: 1.125, end: 3, text: "İlk\nSatır" },
      { start: 2, end: 2.5, text: "A & B <3" }
    ]);
  });

  it("uses the same main video as the subtitle overlay and prefers playing over a comparable paused video", () => {
    const paused = video(640, 480, true);
    const playing = video(640, 360, false);
    expect(videoScore(playing)).toBeGreaterThan(videoScore(paused));
    expect(videoScore(video(1200, 800, true))).toBe(800 * 600);
    expect(videoScore(null)).toBe(0);
  });

  it("elects just the highest scoring live frame, ignoring expired and empty frames", () => {
    const frames = new Map([
      ["top", { score: 200000, until: 100 }],
      ["embed", { score: 500000, until: 70 }],
      ["preview", { score: 800000, until: 40 }],
      ["empty", { score: 0, until: 200 }]
    ]);
    expect(pickMainFrame(frames, 50)).toBe("embed");
    expect(pickMainFrame(frames, 80)).toBe("top");
    expect(pickMainFrame(frames, 101)).toBeUndefined();
  });

  it("selects the requested language or a regional variant, preserving unrelated files", () => {
    const tracks = [
      { languageCode: "ar", name: "العربية", auto: false },
      { languageCode: "en-us", name: "English", auto: false }
    ];
    expect(selectSiteTrack(tracks, "en-gb")).toEqual(tracks[1]);
    expect(selectSiteTrack(tracks, "TR")).toBeUndefined();
    const prefix = siteFilePrefix("example.com");
    expect(canAutoLoad({ name: "example.com – en.srt" }, prefix)).toBe(true);
    expect(canAutoLoad({ name: "my-example.com – en.srt" }, prefix)).toBe(false);
    expect(canAutoLoad({ name: "My own lesson.srt" }, prefix)).toBe(false);
  });
});
