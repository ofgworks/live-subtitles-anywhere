// Tiny static server for the e2e fixtures (Node http only). Two origins (127.0.0.1 and localhost)
// share one port, so an iframe from the other host is cross-origin.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".vtt": "text/vtt; charset=utf-8", ".webm": "video/webm",
  ".srt": "application/octet-stream", ".mp4": "video/mp4"
};

export function startServer(port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const name = path.basename(decodeURIComponent(url.pathname));
    const file = path.join(DIR, name);
    if (!name || !fs.existsSync(file)) { res.writeHead(404).end("not found"); return; }
    const type = TYPES[path.extname(name)] ?? "application/octet-stream";
    const origin = `http://localhost:${server.address().port}`;
    if (name === "frame.html") { // the embedded player lives on the other host
      const body = fs.readFileSync(file, "utf8").replace("__CROSS__", url.hostname === "localhost" ? origin.replace("localhost", "127.0.0.1") : origin);
      res.writeHead(200, { "Content-Type": type }).end(body);
      return;
    }
    const size = fs.statSync(file).size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*" };
    if (range) {
      const start = range[1] ? Number(range[1]) : 0, end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...headers, "Content-Length": size });
      fs.createReadStream(file).pipe(res);
    }
  });
  return new Promise((resolve) => server.listen(port, "0.0.0.0", () => resolve({ server, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startServer(Number(process.env.PORT) || 8765);
  console.log(`fixtures: http://127.0.0.1:${port}/page.html  http://127.0.0.1:${port}/frame.html`);
}
