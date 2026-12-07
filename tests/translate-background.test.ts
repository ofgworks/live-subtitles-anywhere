import { describe, expect, it, vi } from "vitest";
import background, { legacyDisplayMode } from "../entrypoints/background";
import type { BackgroundMessage } from "../lib/messages";

type MessageListener = (
  message: BackgroundMessage,
  sender: { tab: { id: number }; frameId: number },
  respond: (response: unknown) => void
) => boolean;

const browserMock = vi.hoisted(() => ({
  runtime: {
    onInstalled: { addListener: vi.fn() },
    onStartup: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn<(listener: MessageListener) => void>() },
    sendMessage: vi.fn(async () => {})
  },
  commands: { onCommand: { addListener: vi.fn() } },
  storage: {
    session: { get: vi.fn<(key: string) => Promise<object>>(), remove: vi.fn<(key: string) => Promise<void>>() },
    onChanged: { addListener: vi.fn() }
  },
  tabs: {
    onUpdated: { addListener: vi.fn() },
    onRemoved: { addListener: vi.fn() },
    sendMessage: vi.fn(async () => {})
  }
}));

vi.mock("wxt/browser", () => ({ browser: browserMock }));

describe("legacy subtitle display migration", () => {
  it("maps the old hidden-original setting to translation only", () => {
    expect(legacyDisplayMode(undefined, false)).toBe("translated");
  });

  it("keeps an existing display mode and uses the normal default for an unset legacy flag", () => {
    expect(legacyDisplayMode("original", false)).toBeUndefined();
    expect(legacyDisplayMode("both", false)).toBeUndefined();
    expect(legacyDisplayMode(undefined, undefined)).toBeUndefined();
    expect(legacyDisplayMode(undefined, true)).toBeUndefined();
  });
});

describe("subtitle-file messages from a content script", () => {
  it("gets and closes only the sender's tab file when tabId is omitted", async () => {
    const data = btoa("1\n00:00:00,000 --> 00:00:01,000\nTest line\n");
    const file = (name: string) => ({ name, data, encoding: "auto", offset: 0, hidden: false });
    const files = new Map([["subfile:7", file("Sender.srt")], ["subfile:8", file("Other.srt")]]);
    const { session } = browserMock.storage;
    session.get.mockImplementation(async (key) => ({ [key]: files.get(key) }));
    session.remove.mockImplementation(async (key) => { files.delete(key); });

    background.main();
    const [listener] = browserMock.runtime.onMessage.addListener.mock.lastCall!;
    const send = (message: BackgroundMessage, tabId = 7) => new Promise<unknown>((resolve) => {
      expect(listener(message, { tab: { id: tabId }, frameId: 3 }, resolve)).toBe(true);
    });

    await expect(send({ type: "subfile-get" })).resolves.toMatchObject({ name: "Sender.srt", cues: [{ text: "Test line" }] });
    await expect(send({ type: "subfile-close" })).resolves.toEqual({ ok: true });
    await expect(send({ type: "subfile-get" })).resolves.toBeNull();
    await expect(send({ type: "subfile-get" }, 8)).resolves.toMatchObject({ name: "Other.srt" });
    expect(session.remove).toHaveBeenCalledExactlyOnceWith("subfile:7");
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(7, { type: "subfile-close" });
  });
});
