// QA static server: serves the REAL public/ client but swaps /socket.io/socket.io.js
// for a controllable mock, so mobile-qa.mjs can drive server->client events and inspect
// client->server emits without a live backend. Used by `npm run test:mobile`.
const http = require("http");
const fs = require("fs");
const path = require("path");

// Default: the sibling public/ folder (test/ lives inside the project root).
const ROOT = process.env.QA_ROOT || process.argv[2] || path.join(__dirname, "..", "public");

const MOCK_SOCKET_IO = `
window.__mock = {
  handlers: {},
  emits: [],
  on(ev, cb){ (this.handlers[ev] || (this.handlers[ev] = [])).push(cb); },
  server(ev, payload){ (this.handlers[ev] || []).slice().forEach(cb => { try { cb(payload); } catch(e){ console.error('handler err', ev, e); } }); },
  lastEmit(ev){ for(let i=this.emits.length-1;i>=0;i--){ if(this.emits[i].ev===ev) return this.emits[i].payload; } return null; },
};
window.io = function(){
  const s = {
    connected: false,
    on(ev, cb){ window.__mock.on(ev, cb); return s; },
    emit(ev, payload){ window.__mock.emits.push({ ev, payload }); return s; },
    connect(){ if(!s.connected){ s.connected = true; window.__mock.server('connect'); } },
    disconnect(){ if(s.connected){ s.connected = false; window.__mock.server('disconnect'); } },
  };
  window.__mock.socket = s;
  setTimeout(() => { s.connected = true; window.__mock.server('connect'); }, 0);
  return s;
};
`;

const TYPES = {
  ".html": "text/html", ".js": "application/javascript", ".css": "text/css",
  ".json": "application/json", ".wav": "audio/wav", ".flac": "audio/flac", ".mp3": "audio/mpeg",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/socket.io/socket.io.js" || url === "/socket.io/socket.io.min.js") {
    res.writeHead(200, { "Content-Type": "application/javascript" });
    return res.end(MOCK_SOCKET_IO);
  }
  if (url === "/") url = "/index.html";
  const file = path.join(ROOT, url);
  if (!file.startsWith(ROOT)) { res.writeHead(404); return res.end("nope"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("not found: " + url); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

const PORT = process.env.QA_PORT || 8099;
server.listen(PORT, () => console.log("QA server on http://localhost:" + PORT + " serving " + ROOT));
