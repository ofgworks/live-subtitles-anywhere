// End-to-end test of the built extension in a real Chrome for Testing (puppeteer).
//   node e2e/run.mjs [--no-build] [--headful] [--etiket=ilk]
// Output: console table, e2e/SONUC.md (latest), e2e/SONUC-gecmis.md (append-only), screenshots in e2e/out/screenshots
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import https from "node:https";
import puppeteer from "puppeteer";
import { startServer } from "./server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILT = path.join(ROOT, ".output", "chrome-mv3");
const EXT = path.join(ROOT, "e2e", ".ext"); // copy of the last successful build: other workers' builds can't disturb a run
const SHOTS = path.resolve(ROOT, "e2e", "out", "screenshots");
const FIX = path.join(ROOT, "e2e", "fixtures");
const args = process.argv.slice(2);
const flag = (n) => args.includes("--" + n);
const label = (args.find((a) => a.startsWith("--etiket=")) ?? "").slice(9) || new Date().toISOString().slice(11, 16).replace(":", "");
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
// (notes removed: unused)

// ---------- build ----------
let buildNote = "build atlandı (--no-build)";
if (!flag("no-build")) {
  const b = spawnSync("npm run build", { cwd: ROOT, shell: true, encoding: "utf8" });
  if (b.status === 0) {
    buildNote = "build başarılı";
    fs.rmSync(EXT, { recursive: true, force: true });
    fs.cpSync(BUILT, EXT, { recursive: true });
  }
  else {
    buildNote = "BUILD KIRIK (e2e/.ext'teki son başarılı derlemeyle devam): " + ((b.stdout + b.stderr).split("\n").filter((l) => /error|Error|ERROR/.test(l)).slice(0, 3).join(" | ").slice(0, 400));
    console.log(buildNote);
  }
}
if (!fs.existsSync(path.join(EXT, "manifest.json"))) {
  if (flag("no-build") && fs.existsSync(path.join(BUILT, "manifest.json"))) fs.cpSync(BUILT, EXT, { recursive: true });
  else { console.error("Kullanılabilir derleme yok (build kırık ve e2e/.ext boş): " + buildNote); process.exit(2); }
}
let manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
// _locales exists but the manifest has no default_locale: Chrome refuses to load such an extension.
// Patch only our copy (e2e/.ext) so the rest of the suite can run, and report it.
if (fs.existsSync(path.join(EXT, "_locales")) && !manifest.default_locale) {
  manifest.default_locale = "en";
  fs.writeFileSync(path.join(EXT, "manifest.json"), JSON.stringify(manifest));
  buildNote += " | UYARI: manifest'te default_locale yok (Chrome yüklemeyi reddediyor); e2e kopyasında 'en' eklendi, wxt.config.ts'ye eklenmeli";
}
const builtFiles = fs.readdirSync(path.join(EXT, "content-scripts"));
console.log(buildNote, "| content-scripts:", builtFiles.join(", "));

// ---------- server + browser ----------
const { server, port } = await startServer(0);
const A = `http://127.0.0.1:${port}`;
// Fake Google Translate: a self-signed https server; Chrome maps translate.googleapis.com to it
const CERT_DIR = path.join(ROOT, "e2e", ".cert");
fs.mkdirSync(CERT_DIR, { recursive: true });
if (!fs.existsSync(path.join(CERT_DIR, "key.pem"))) {
  const o = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "cert.pem", "-days", "30", "-subj", "/CN=translate.googleapis.com", "-addext", "subjectAltName=DNS:translate.googleapis.com"], { cwd: CERT_DIR, encoding: "utf8" });
  if (o.status !== 0) { console.error("openssl gerekli (sahte Google sunucusu): " + o.stderr); process.exit(2); }
}
const gServer = https.createServer({ key: fs.readFileSync(path.join(CERT_DIR, "key.pem")), cert: fs.readFileSync(path.join(CERT_DIR, "cert.pem")) }, (req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, { ...gHeaders, "Access-Control-Allow-Headers": "*" }).end(); return; }
  google.count++; google.urls.push(req.url);
  res.writeHead(200, gHeaders).end(fakeGoogle("https://x" + req.url));
});
await new Promise((r) => gServer.listen(0, "127.0.0.1", r));
const gPort = gServer.address().port;
const browser = await puppeteer.launch({
  headless: !flag("headful"),
  pipe: true,
  enableExtensions: true,
  defaultViewport: { width: 1280, height: 900 },
  args: [`--host-resolver-rules=MAP translate.googleapis.com 127.0.0.1:${gPort}`, "--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--disable-features=DisableLoadExtensionCommandLineSwitch"]
});

const swErrors = [];
const google = { count: 0, urls: [] };
const fakeGoogle = (url) => {
  const q = new URL(url).searchParams.get("q") ?? "";
  const tr = q.split("\n").map((l) => (l.trim() ? "[TR] çeviri-" + l.length : l)).join("\n");
  return JSON.stringify([[[tr, q, null, null, 1]], [["noun", ["sözcük", "kelime", "laf"], []]], "en"]);
};
const gHeaders = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" };

let swSession = null;
const swIntercept = "sahte translate.googleapis.com (host-resolver-rules + yerel https sunucusu; istekler sunucuda sayılır)";
async function attachSw(target) {
  const session = await target.createCDPSession();
  swSession = session;
  swSession.on("Runtime.exceptionThrown", (e) => swErrors.push("exception: " + (e.exceptionDetails.exception?.description ?? e.exceptionDetails.text)));
  swSession.on("Runtime.consoleAPICalled", (e) => { if (e.type === "error") swErrors.push("console.error: " + e.args.map((a) => a.value ?? a.description).join(" ")); });
  await session.send("Runtime.enable");
}

browser.on("targetcreated", async (t) => {
  if (t.type() === "service_worker" && t.url().startsWith("chrome-extension://")) await attachSw(t).catch((e) => swErrors.push("attach: " + e.message));
});
// (the extension is installed explicitly: it is the reliable way to get the id and a started service worker)
const EXT_ID = await browser.installExtension(EXT);
const swTarget = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(EXT_ID), { timeout: 30000 });
if (!swSession) await attachSw(swTarget).catch(() => {}); // the worker may restart right after install; targetcreated re-attaches
await sleep(1500);
const welcomeErrors = [];
for (const p of await browser.pages()) if (p.url().includes("welcome.html")) { welcomeErrors.push(`(ilk kurulum sayfası welcome.html açıldı)`); await p.close().catch(() => {}); }
console.log("uzantı kimliği:", EXT_ID, "| ağ kesme:", swIntercept);

// Hub: an extension page, used to call chrome.* APIs the way the popup does
const hub = await browser.newPage();
await hub.goto(`chrome-extension://${EXT_ID}/popup.html`, { waitUntil: "domcontentloaded" });
const hubErrors = [];
hub.on("pageerror", (e) => hubErrors.push(String(e)));
hub.on("console", (m) => { if (m.type() === "error") hubErrors.push(m.text()); });
const ext = (fn, ...a) => hub.evaluate(fn, ...a);

// ---------- helpers ----------
async function openPage(urlPath, host = A) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    // The subtitle box: v2 = open shadow root of [data-live-subtitles]; v1 = fixed div with the top z-index
    window.__e2eBox = () => {
      const host = document.querySelector("[data-live-subtitles]");
      if (host?.shadowRoot) { const box = host.shadowRoot.querySelector("div"); return box ? { host, root: host.shadowRoot, box } : null; }
      const box = [...document.querySelectorAll("div")].find((d) => d.style.zIndex === "2147483647");
      return box ? { host: box, root: box, box } : null;
    };
  });
  await page.goto(host + urlPath, { waitUntil: "load" });
  await page.bringToFront();
  return page;
}
async function tabIdOf(page) {
  const url = page.url();
  return ext((u) => chrome.tabs.query({}).then((ts) => ts.find((t) => t.url === u)?.id), url);
}
async function playVideo(frame) {
  await frame.waitForFunction(() => { const v = document.querySelector("video"); if (v && v.paused) v.play().catch(() => {}); return v && v.readyState >= 2 && !v.paused && v.currentTime > 0.3; }, { timeout: 15000 });
}
const srtB64 = () => fs.readFileSync(path.join(FIX, "tr-1254.srt")).toString("base64");
async function loadSrt(tabId) {
  return ext((tabId, data) => chrome.runtime.sendMessage({ type: "subfile-load", tabId, name: "tr-1254.srt", data }), tabId, srtB64());
}
// Text of the subtitle box in a frame (the box is the fixed element with the top z-index)
const readBox = (frame) => frame.evaluate(() => {
  const box = window.__e2eBox?.()?.box;
  if (!box) return null;
  const r = box.getBoundingClientRect();
  const lines = [...box.querySelectorAll("span")].filter((s) => s.children.length === 0 || s.style.cursor !== "help").map((s) => s.textContent).filter(Boolean);
  return { text: box.textContent, display: getComputedStyle(box).display, rect: [r.width, r.height], parent: box.parentElement?.tagName + "#" + (box.parentElement?.id ?? ""), lines };
});
async function waitBox(frame, pred, timeout = 8000) {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < timeout) {
    last = await readBox(frame).catch(() => null);
    if (last && last.display !== "none" && pred(last)) return last;
    await sleep(200);
  }
  throw new Error("altyazı katmanı beklenen içeriğe ulaşmadı; son durum: " + JSON.stringify(last)?.slice(0, 300));
}
const getStore = (keys) => ext((k) => chrome.storage.local.get(k), keys);
async function resetState(extra = {}) {
  await ext(async (extra) => {
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    await chrome.storage.local.set({ translator: "google", targetLang: "tr", displayMode: "both", ...extra });
  }, extra);
  google.count = 0; google.urls = [];
}
const shotPath = (id, name) => path.join(SHOTS, `${id}_${name}_${label}.png`);
let currentPage = null;
async function shot(id, name, page = currentPage) {
  if (!page || page.isClosed()) return;
  await page.screenshot({ path: shotPath(id, name) }).catch(() => {});
}

const only = (args.find((a) => a.startsWith("--only=")) ?? "").slice(7);
async function scenario(id, name, fn) {
  if (only && !only.split(",").includes(id)) return;
  const t0 = Date.now(); const swMark = swErrors.length;
  let r;
  try {
    r = await Promise.race([fn({ swMark }), sleep(60000).then(() => { throw new Error("zaman aşımı (60 sn)"); })]);
  } catch (e) {
    r = { status: "BAŞARISIZ", note: String(e.message ?? e).slice(0, 500) };
    await shot(id, "hata");
  }
  if (currentPage && !currentPage.isClosed()) await currentPage.close().catch(() => {});
  currentPage = null;
  results.push({ id, name, ...r, sn: ((Date.now() - t0) / 1000).toFixed(1) });
  console.log(`[${id}] ${name}: ${r.status} - ${r.note}`);
}
const OK = (note) => ({ status: "BAŞARILI", note });
const FAIL = (note) => ({ status: "BAŞARISIZ", note });
const NA = (note) => ({ status: "HENÜZ YOK", note });
const SKIP = (note) => ({ status: "ATLANDI", note });

// ======================= scenarios =======================
await scenario("a", "Servis çalışanı + popup hatasız", async () => {
  await resetState();
  const popup = await browser.newPage();
  currentPage = popup;
  const errs = [];
  popup.on("pageerror", (e) => errs.push("pageerror: " + e));
  popup.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text()); });
  await popup.goto(`chrome-extension://${EXT_ID}/popup.html`, { waitUntil: "networkidle0" });
  await sleep(1500);
  const info = await popup.evaluate(() => ({ title: document.title, buttons: document.querySelectorAll("button").length, hasToggle: !!document.getElementById("toggle") }));
  await shot("a", "popup");
  const sw = swErrors.slice(0, 5), all = [...sw, ...hubErrors.slice(0, 3), ...errs];
  if (!info.buttons) return FAIL("popup boş açıldı: " + JSON.stringify(info));
  if (all.length) return FAIL("konsol hataları: " + all.join(" || ").slice(0, 450));
  const resp = await ext(() => chrome.runtime.sendMessage({ type: "subfile-get", tabId: 999999 }));
  return OK(`SW hatasız, popup açıldı (${info.buttons} düğme), subfile-get yanıtı: ${JSON.stringify(resp)}`);
});

await scenario("b", "Site altyazısı (yt-captions-list)", async () => {
  const sitecc = builtFiles.filter((f) => /^sitecc/.test(f));
  if (!sitecc.length) return NA("derlemede sitecc* içerik betiği yok (D henüz yazmadı ya da build'e girmedi)");
  await resetState();
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  const ask = () => ext((tabId) => chrome.tabs.sendMessage(tabId, { type: "yt-captions-list" }).then((r) => ({ r }), (e) => ({ e: String(e.message ?? e) })), tabId);
  // The manifest registers sitecc for all pages; poll for the first answer instead of injecting by hand
  let res = await ask(), injected = false, waited;
  const t0 = Date.now();
  while (!Array.isArray(res.r) && Date.now() - t0 < 8000) { await sleep(500); res = await ask(); }
  waited = ((Date.now() - t0) / 1000).toFixed(1);
  if (!Array.isArray(res.r)) {
    // Still silent: inject by hand to separate "script missing" from "script not selected"
    await ext((tabId, files) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files }), tabId, sitecc.map((f) => "content-scripts/" + f)).catch(() => {});
    injected = true; await sleep(800); res = await ask();
  }
  await shot("b", "site-altyazi");
  if (!Array.isArray(res.r)) return FAIL(`parça listesi dönmedi: ${JSON.stringify(res)}${injected ? " (elle enjekte edildikten sonra bile)" : ""}`);
  if (!res.r.some((t) => t.languageCode === "en")) return FAIL("liste döndü ama 'en' parçası yok: " + JSON.stringify(res.r));
  const load = await ext((tabId) => chrome.tabs.sendMessage(tabId, { type: "yt-captions-load", languageCode: "en" }).catch((e) => ({ error: String(e) })), tabId);
  let shown = "";
  try { shown = (await waitBox(page.mainFrame(), (b) => b.text.includes("Hello world"), 6000)).text; } catch { /* reported below */ }
  const base = `liste: ${JSON.stringify(res.r)}${injected ? " [8 sn içinde cevap yok, elle enjekte edildi]" : ` [ilk cevap ${waited} sn sonra]`}`;
  if (!shown) return FAIL(`${base}; yt-captions-load yanıtı ${JSON.stringify(load)} ama katmanda 'Hello world' görünmedi`);
  return OK(`${base}; yükleme sonrası katman: "${shown.slice(0, 60)}"`);
});

await scenario("c", "Dosya modu: Windows-1254 SRT, Türkçe harfler", async () => {
  await resetState({ targetLang: "none" });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  const reply = await loadSrt(tabId);
  if (!reply || reply.error) return FAIL("subfile-load yanıtı: " + JSON.stringify(reply));
  const box = await waitBox(page.mainFrame(), (b) => b.text.includes("akşamlar"), 8000).catch(async (e) => { await shot("c", "turkce"); throw e; });
  await shot("c", "turkce");
  const need = ["İyi akşamlar", "ığdır", "şaşırtıcı"];
  const miss = need.filter((n) => !box.text.includes(n));
  if (box.text.includes("�")) return FAIL("bozuk karakter (U+FFFD): " + box.text);
  if (miss.length) return FAIL(`eksik: ${miss.join(", ")}; metin: ${box.text}`);
  return OK(`yanıt ${JSON.stringify(reply)}, katman metni: "${box.text}"`);
});

await scenario("d", "Görünüm modları + original'da çeviri isteği yok", async () => {
  await resetState({ displayMode: "original" });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  await loadSrt(tabId);
  const SRC = "İyi akşamlar";
  const o = await waitBox(page.mainFrame(), (b) => b.text.includes(SRC));
  await sleep(2000);
  const afterOriginal = google.count;
  await shot("d", "original");
  if (o.text.includes("[TR]")) return FAIL("original modunda çeviri görünüyor: " + o.text);
  const problems = [];
  if (afterOriginal !== 0) problems.push(`original modunda ${afterOriginal} Google isteği atıldı (0 olmalı)`);
  await ext(() => chrome.storage.local.set({ displayMode: "translated" }));
  let t;
  try { t = await waitBox(page.mainFrame(), (b) => b.text.includes("[TR]")); } catch (e) { return FAIL([...problems, "translated: " + e.message].join("; ")); }
  await shot("d", "translated");
  if (t.text.includes(SRC)) problems.push("translated modunda orijinal satır da görünüyor: " + t.text);
  await ext(() => chrome.storage.local.set({ displayMode: "both" }));
  try { await waitBox(page.mainFrame(), (x) => x.text.includes("[TR]") && x.text.includes(SRC)); } catch (e) { return FAIL([...problems, "both: " + e.message].join("; ")); }
  await shot("d", "both");
  await ext(() => chrome.storage.local.set({ displayMode: "original" }));
  const back = await waitBox(page.mainFrame(), (x) => !x.text.includes("[TR]") && x.text.includes(SRC)).catch(() => null);
  if (!back) problems.push("translated/both'tan original'a dönünce çeviri satırı kalıyor");
  if (problems.length) return FAIL(problems.join("; "));
  return OK(`original: çeviri yok, ${afterOriginal} istek; translated: "${t.text.slice(0, 40)}"; both: iki satır; toplam istek ${google.count}`);
});

await scenario("e", "Çeviri (ağ kesmeli sahte yanıt), both iki satır", async () => {
  await resetState({ displayMode: "both" });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  await loadSrt(tabId);
  let b;
  try { b = await waitBox(page.mainFrame(), (x) => x.text.includes("[TR]") && x.text.includes("İyi akşamlar"), 10000); }
  catch (e) { await shot("e", "both"); return FAIL(`${e.message}; kesilen Google isteği: ${google.count}`); }
  await shot("e", "both");
  const lineCount = await page.evaluate(() => {
    const box = window.__e2eBox()?.box;
    return [...box.querySelectorAll("div")].filter((d) => d.children.length && d.querySelector(":scope > span") && d.textContent.trim()).length;
  });
  if (lineCount < 2) return FAIL(`iki satır yok (satır sayısı ${lineCount}): ${b.text}`);
  return OK(`${lineCount} satır: "${b.text.slice(0, 80)}"; Google isteği ${google.count} (${swIntercept})`);
});

await scenario("f", "Fare üstü: baloncuk + Kaydet → vocab", async () => {
  await resetState({ displayMode: "both", hoverTranslate: true });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  await loadSrt(tabId);
  await waitBox(page.mainFrame(), (x) => x.text.includes("[TR]") && x.text.includes("akşamlar"), 10000);
  const pt = await page.evaluate(() => {
    const box = window.__e2eBox()?.box;
    const w = [...box.querySelectorAll("span")].find((s) => s.style.cursor === "help" && s.textContent === "akşamlar");
    if (!w) return null;
    const r = w.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  if (!pt) return FAIL("kelime düzeyinde (imleç: help) span yok; hoverTranslate katmanı kelimelere bölmüyor");
  await page.mouse.move(pt.x - 40, pt.y - 60); await page.mouse.move(pt.x, pt.y, { steps: 6 });
  const btnSel = () => page.evaluateHandle(() => {
    const box = window.__e2eBox()?.root;
    return [...box.querySelectorAll("button")].find((b) => /kaydet|save/i.test(b.textContent)) ?? null;
  });
  let btn = null;
  for (let i = 0; i < 30 && !btn; i++) { await sleep(200); const h = await btnSel(); btn = h.asElement(); }
  await shot("f", "baloncuk");
  if (!btn) return FAIL(`baloncuk çıkmadı (imleç ${Math.round(pt.x)},${Math.round(pt.y)}); Google isteği ${google.count}`);
  const bubble = await btn.evaluate((b) => b.parentElement.textContent);
  const r = await btn.boundingBox();
  // Walk from the word to the button in small steps, as a hand would; the bubble must survive the trip
  const to = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const walk = [];
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(pt.x + (to.x - pt.x) * k / 12, pt.y + (to.y - pt.y) * k / 12);
    await sleep(40);
    walk.push(await page.evaluate(() => !![...window.__e2eBox().root.querySelectorAll("button")].find((b) => /kaydet|save/i.test(b.textContent))));
  }
  const lost = walk.indexOf(false);
  let warn = "";
  if (lost >= 0) {
    // Slow, hand-like trip through the gap: the bubble closes. Report it, then do a direct jump so Save can still be tested.
    await shot("f", "kayboldu");
    warn = ` UYARI (UX): imleç kelimeden düğmeye yavaş giderken baloncuk kapandı (adım ${lost + 1}/12, imleç ${Math.round(pt.x + (to.x - pt.x) * (lost + 1) / 12)},${Math.round(pt.y + (to.y - pt.y) * (lost + 1) / 12)}; kelime ${Math.round(pt.x)},${Math.round(pt.y)}); boşlukta pointerleave çalışıyor, tutma süresi/köprü yok.`;
    await page.mouse.move(pt.x, pt.y - 100); await sleep(400);
    await page.mouse.move(pt.x, pt.y, { steps: 6 });
    let again = null;
    for (let i = 0; i < 30 && !again; i++) { await sleep(200); again = (await btnSel()).asElement(); }
    if (!again) return FAIL("baloncuk ikinci kez çıkmadı" + warn);
    const r2 = await again.boundingBox();
    to.x = r2.x + r2.width / 2; to.y = r2.y + r2.height / 2;
    await page.mouse.move(to.x, to.y);
  }
  await page.mouse.click(to.x, to.y);
  let vocab = [];
  for (let i = 0; i < 15 && !vocab.length; i++) { await sleep(200); vocab = (await getStore("vocab")).vocab ?? []; }
  await shot("f", "kaydedildi");
  if (!vocab.length) return FAIL(`Kaydet'e basıldı ama storage.local.vocab boş. Baloncuk: "${bubble}".${warn}`);
  const e = vocab[0];
  return { status: warn ? "UYARI" : "BAŞARILI", note: `baloncuk: "${bubble.slice(0, 50)}"; vocab[0] = ${JSON.stringify({ word: e.word, translation: e.translation, lang: e.lang })}.${warn}` };
});

await scenario("g", "Kısayollar: Alt+Shift+D, G/H", async () => {
  await resetState({ displayMode: "both" });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  await loadSrt(tabId);
  await waitBox(page.mainFrame(), (x) => x.text.includes("akşamlar"), 10000);
  await page.bringToFront();
  const kb = page.keyboard;
  const modes = [];
  for (let i = 0; i < 2; i++) {
    await kb.down("Alt"); await kb.down("Shift"); await kb.press("KeyD"); await kb.up("Shift"); await kb.up("Alt");
    await sleep(700);
    modes.push((await getStore("displayMode")).displayMode);
  }
  await shot("g", "alt-shift-d");
  const offset = async () => (await ext((tabId) => chrome.runtime.sendMessage({ type: "subfile-get", tabId }), tabId))?.offset;
  const o0 = await offset();
  await kb.press("KeyH"); await sleep(600); const oH = await offset();
  await kb.press("KeyH"); await sleep(600); const oH2 = await offset();
  await kb.press("KeyG"); await sleep(600); const oG = await offset();
  await kb.down("Shift"); await kb.press("KeyH"); await kb.up("Shift"); await sleep(600); const oSH = await offset();
  await shot("g", "gh");
  const probs = [];
  if (modes[0] !== "original" || modes[1] !== "translated") probs.push(`Alt+Shift+D sırası both→original→translated beklenirdi, olan: ${JSON.stringify(modes)}`);
  if (!(Math.abs(oH - o0 - 0.1) < 0.02)) probs.push(`H: ${o0} → ${oH} (+0.1 beklenirdi)`);
  if (!(Math.abs(oH2 - oH - 0.1) < 0.02)) probs.push(`H (2.): ${oH} → ${oH2}`);
  if (!(Math.abs(oG - oH2 + 0.1) < 0.02)) probs.push(`G: ${oH2} → ${oG} (-0.1 beklenirdi)`);
  if (!(Math.abs(oSH - oG - 1) < 0.02)) probs.push(`Shift+H: ${oG} → ${oSH} (+1 beklenirdi)`);
  if (probs.length) return FAIL(probs.join("; "));
  return OK(`modlar ${JSON.stringify(modes)}; gecikme ${o0} → H ${oH} → H ${oH2} → G ${oG} → Shift+H ${oSH}`);
});

await scenario("h", "iframe'deki videoda dosya altyazısı", async () => {
  await resetState({ targetLang: "none" });
  const page = currentPage = await openPage("/frame.html");
  const frame = page.frames().find((f) => f.url().includes("player.html"));
  if (!frame) return FAIL("iframe bulunamadı");
  await playVideo(frame);
  const tabId = await tabIdOf(page);
  const reply = await loadSrt(tabId);
  let box;
  try { box = await waitBox(frame, (x) => x.text.includes("akşamlar"), 10000); } catch (e) { await shot("h", "iframe"); return FAIL(`${e.message}; yanıt ${JSON.stringify(reply)}`); }
  await shot("h", "iframe");
  const origin = new URL(frame.url()).host !== new URL(page.url()).host;
  return OK(`çapraz kökenli iframe: ${origin}; katman metni "${box.text.slice(0, 50)}"`);
});

await scenario("i", "Tam ekranda katman görünür", async () => {
  await resetState({ targetLang: "none" });
  const page = currentPage = await openPage("/page.html");
  await playVideo(page.mainFrame());
  const tabId = await tabIdOf(page);
  await loadSrt(tabId);
  await waitBox(page.mainFrame(), (x) => x.text.includes("akşamlar"), 10000);
  const probs = [], okParts = [];
  // 1) a container goes fullscreen: the box must live inside it
  await page.click("#fsDiv");
  const fs1 = await page.waitForFunction(() => document.fullscreenElement?.id || false, { timeout: 4000 }).then((h) => h.jsonValue()).catch(() => false);
  if (!fs1) return SKIP("tam ekran bu ortamda açılmadı (headless kısıtı olabilir): " + (await page.evaluate(() => document.fullscreenEnabled)));
  await sleep(1500);
  const inFs = await page.evaluate(() => {
    const box = window.__e2eBox()?.box;
    if (!box) return null;
    const r = box.getBoundingClientRect(), cs = getComputedStyle(box);
    return { inside: document.fullscreenElement.contains(window.__e2eBox().host), display: cs.display, vis: cs.visibility, w: r.width, h: r.height, text: box.textContent };
  });
  await shot("i", "kap-tam-ekran");
  if (!inFs || !inFs.inside || inFs.display === "none" || inFs.vis === "hidden" || !inFs.w) probs.push("kapsayıcı tam ekranda katman görünmüyor: " + JSON.stringify(inFs));
  else okParts.push(`kapsayıcı tam ekran: katman içeride (${Math.round(inFs.w)}x${Math.round(inFs.h)})`);
  await page.evaluate(() => document.exitFullscreen()); await sleep(800);
  // 2) the <video> itself goes fullscreen: the browser's own text track is used
  await page.click("#fsVideo");
  const fs2 = await page.waitForFunction(() => document.fullscreenElement?.tagName === "VIDEO", { timeout: 4000 }).then(() => true).catch(() => false);
  if (fs2) {
    await sleep(1500);
    const nat = await page.evaluate(() => [...document.getElementById("v").textTracks].map((t) => ({ label: t.label, mode: t.mode, cues: t.cues ? [...t.cues].map((c) => c.text) : [] })));
    await shot("i", "video-tam-ekran");
    const mine = nat.find((t) => t.label.includes("Subtitles (file)") || t.label.includes("file") ) ?? null;
    if (!mine || mine.mode !== "showing" || !mine.cues.join("").includes("akşamlar")) probs.push("<video> tam ekranda yerel altyazı parçası gösterilmiyor: " + JSON.stringify(nat));
    else okParts.push("video tam ekran: yerel parça 'showing'");
    await page.evaluate(() => document.exitFullscreen());
  } else okParts.push("video tam ekranı açılmadı (atlandı)");
  if (probs.length) return FAIL(probs.join("; "));
  return OK(okParts.join("; "));
});

await scenario("j", "Popup: yerel motorda anahtar alanı gizli", async () => {
  const popup = currentPage = await browser.newPage();
  await popup.goto(`chrome-extension://${EXT_ID}/popup.html`, { waitUntil: "networkidle0" });
  const opts = await popup.evaluate(() => [...(document.getElementById("provider")?.options ?? [])].map((o) => o.value));
  if (!opts.includes("local")) return NA(`#provider seçeneklerinde "local" yok (şu an: ${opts.join(",") || "select yok"}); E henüz yazmadı`);
  const visible = (id) => popup.evaluate((id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return !e.hidden && cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0; }, id);
  const pick = async (v) => { await popup.select("#provider", v); await sleep(400); };
  await pick("local");
  const localKey = await visible("apiKey"); const localHint = await visible("keyHint");
  await shot("j", "yerel");
  await pick("groq");
  const groqKey = await visible("apiKey");
  await shot("j", "groq");
  const probs = [];
  if (localKey !== false) probs.push(`local seçiliyken #apiKey görünür (${localKey})`);
  if (localHint === true) probs.push("local seçiliyken #keyHint (anahtar ipucu) görünür");
  if (groqKey !== true) probs.push(`groq seçiliyken #apiKey görünmüyor (${groqKey})`);
  if (probs.length) return FAIL(probs.join("; "));
  return OK(`local: apiKey gizli, groq: apiKey görünür (seçenekler: ${opts.join(",")})`);
});

// ======================= report =======================
await Promise.race([browser.close().catch(() => {}), sleep(8000)]);
server.close(); gServer.close();

const icon = { "UYARI": "!! ", "BAŞARILI": "OK ", "BAŞARISIZ": "XX ", "HENÜZ YOK": "-- ", "ATLANDI": "~~ " };
console.log("\n" + results.map((r) => `${icon[r.status]}${r.id}. ${r.name}: ${r.status}`).join("\n"));
const pass = results.filter((r) => r.status === "BAŞARILI").length;
const table = [
  `Koşu ${label} (${new Date().toLocaleString("tr-TR")}) | ${buildNote} | uzantı v${manifest.version} | Chrome ${(await Promise.resolve(puppeteer.executablePath())).match(/win64-([\d.]+)/)?.[1] ?? "?"} | ağ kesme: ${swIntercept}`,
  "",
  `Sonuç: ${pass}/${results.length} BAŞARILI`,
  "",
  "| Senaryo | Durum | Neden / kanıt | sn |",
  "|---|---|---|---|",
  ...results.map((r) => `| ${r.id}. ${r.name} | ${r.status} | ${r.note.replace(/\|/g, "\\|").replace(/\n/g, " ")} | ${r.sn} |`),
  "",
  `Ekran görüntüleri: ${SHOTS} (\`<senaryo>_<ad>_${label}.png\`)`,
  swErrors.length ? `\nServis çalışanı hataları (${swErrors.length}): ${swErrors.slice(0, 5).join(" || ").slice(0, 600)}` : ""
].join("\n");
fs.writeFileSync(path.join(ROOT, "e2e", "SONUC.md"), `# E2E sonucu (son koşu)\n\nKomut: \`node e2e/run.mjs [--no-build] [--headful] [--etiket=ad]\`\n\n${table}\n`);
fs.appendFileSync(path.join(ROOT, "e2e", "SONUC-gecmis.md"), `\n## ${table.split("\n")[0]}\n\n${table.split("\n").slice(1).join("\n")}\n`);
process.exit(pass === results.length ? 0 : 1);
