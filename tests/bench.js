// Đo hiệu năng trên Chrome thật, không cài package.
//   node tests/bench.js              đo và ghi tests/baseline.json
//   node tests/bench.js --compare    đo và so với tests/baseline.json, không ghi
//   node tests/bench.js --fps        chỉ đo fps, in ra, không ghi
//   node tests/bench.js --headed     mở cửa sổ thật thay vì headless
// Dùng profile Chrome tạm và chặn mọi host ngoài 127.0.0.1: không đụng dữ liệu thật, không gọi Firebase.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const BASELINE = path.join(__dirname, "baseline.json");
const TIMEOUT_MS = 150000;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".mp3": "audio/mpeg", ".wav": "audio/wav" };

function findChrome() {
  const env = process.env;
  const list = [env.CHROME_PATH].concat([env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean).flatMap(function (d) {
    return [path.join(d, "Google/Chrome/Application/chrome.exe"), path.join(d, "Microsoft/Edge/Application/msedge.exe")];
  }), ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]);
  return list.find(function (p) { return p && fs.existsSync(p); });
}

function serve() {
  const server = http.createServer(function (req, res) {
    const file = path.normalize(path.join(ROOT, decodeURIComponent(req.url.split("?")[0])));
    if (file.indexOf(ROOT + path.sep) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(function (r) { server.listen(0, "127.0.0.1", function () { r(server); }); });
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise(function (ok, bad) { ws.onopen = ok; ws.onerror = function () { bad(new Error("không nối được DevTools")); }; });
  let seq = 0;
  const waiting = {}, handlers = {};
  ws.onmessage = function (m) {
    const d = JSON.parse(m.data);
    if (d.id && waiting[d.id]) { const w = waiting[d.id]; delete waiting[d.id]; if (d.error) w[1](new Error(d.error.message)); else w[0](d.result); }
    else if (handlers[d.method]) handlers[d.method](d.params);
  };
  return {
    on: function (method, fn) { handlers[method] = fn; },
    send: function (method, params) { const id = ++seq; return new Promise(function (a, b) { waiting[id] = [a, b]; ws.send(JSON.stringify({ id: id, method: method, params: params || {} })); }); },
    close: function () { ws.close(); }
  };
}

async function waitFor(fn, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise(function (r) { setTimeout(r, 100); }); }
  throw new Error("quá hạn chờ " + what);
}

async function runInChrome(headed, fpsOnly) {
  const chrome = findChrome();
  if (!chrome) throw new Error("Không thấy Chrome/Edge. Đặt CHROME_PATH.");
  const server = await serve();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sanctuary-bench-"));
  const child = spawn(chrome, [
    "--user-data-dir=" + profile, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-background-networking", "--disable-sync", "--mute-audio", "--window-size=1440,1000", "--force-device-scale-factor=1",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"
  ].concat(headed ? [] : ["--headless=new"], ["about:blank"]), { stdio: "ignore" });
  let cdp = null;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    const port = await waitFor(function () { try { return fs.readFileSync(portFile, "utf8").split("\n")[0].trim(); } catch (e) { return ""; } }, 20000, "Chrome khởi động");
    const page = await waitFor(async function () { const l = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json(); return l.find(function (t) { return t.type === "page"; }); }, 10000, "tab");
    cdp = await connect(page.webSocketDebuggerUrl);
    // GPU time: cộng thời lượng các GPUTask trong trace, cùng nguồn với tab Performance.
    let gpuUs = 0, traceDone = null;
    cdp.on("Tracing.dataCollected", function (p) { p.value.forEach(function (e) { if (e.name === "GPUTask" && e.dur) gpuUs += e.dur; }); });
    cdp.on("Tracing.tracingComplete", function () { if (traceDone) traceDone(); });
    cdp.on("Runtime.bindingCalled", async function (p) {
      const m = JSON.parse(p.payload);
      let value = 0;
      if (m.cmd === "start") { gpuUs = 0; await cdp.send("Tracing.start", { categories: "disabled-by-default-devtools.timeline", transferMode: "ReportEvents" }); }
      else { const wait = new Promise(function (r) { traceDone = r; }); await cdp.send("Tracing.end"); await wait; value = gpuUs / 1000; }
      cdp.send("Runtime.evaluate", { expression: "window.__benchReply(" + m.id + "," + value + ")" });
    });
    await cdp.send("Runtime.enable");
    await cdp.send("Runtime.addBinding", { name: "__benchCall" });
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/tests/bench.html" });
    await waitFor(async function () { return (await cdp.send("Runtime.evaluate", { expression: "typeof window.runBench" })).result.value === "function"; }, 10000, "bench.html");
    await cdp.send("Runtime.evaluate", { expression:
      "(function(){let n=0;const w={};window.__benchReply=(i,v)=>{w[i](v);delete w[i];};window.benchTrace=cmd=>new Promise(r=>{w[++n]=r;__benchCall(JSON.stringify({id:n,cmd}));});})()" });
    const run = cdp.send("Runtime.evaluate", { expression: "runBench(" + !!fpsOnly + ")", awaitPromise: true, returnByValue: true });
    const r = await Promise.race([run, new Promise(function (_, bad) { setTimeout(function () { bad(new Error("bench quá " + TIMEOUT_MS / 1000 + " giây")); }, TIMEOUT_MS).unref(); })]);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
    return r.result.value;
  } finally {
    if (cdp) { await Promise.race([cdp.send("Browser.close").catch(function () {}), new Promise(function (r) { setTimeout(r, 2000); })]); cdp.close(); }
    if (child.exitCode === null) { await Promise.race([new Promise(function (r) { child.once("exit", r); }), new Promise(function (r) { setTimeout(r, 3000); })]); if (child.exitCode === null) child.kill(); }
    server.closeAllConnections();
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn("Chưa xóa được profile tạm: " + profile); }
  }
}

// ---------- chỉ số tĩnh (Phần 2, mục 6) ----------
function longestFunction(file) {
  const lines = fs.readFileSync(path.join(ROOT, file), "utf8").split(/\r?\n/);
  let best = { name: "", lines: 0 };
  lines.forEach(function (l, i) {
    const m = /^( *)(?:async )?function (\w+)\(/.exec(l);
    if (!m || /\}\s*$/.test(l)) return;
    const end = lines.findIndex(function (x, j) { return j > i && x.indexOf(m[1] + "}") === 0; });
    if (end - i + 1 > best.lines) best = { name: m[2], lines: end - i + 1 };
  });
  return best;
}
function lintCount(rule) {
  const f = path.join(__dirname, "lint-allow.json");
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, "utf8")).filter(function (a) { return a.rule === rule; }).length;
}

function flat(o, prefix, out) {
  Object.keys(o).forEach(function (k) { const v = o[k]; if (v && typeof v === "object") flat(v, prefix + k + ".", out); else if (typeof v === "number") out[prefix + k] = v; });
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const res = await runInChrome(args.includes("--headed"), args.includes("--fps"));
  if (args.includes("--fps")) { console.log(res.renderer); console.log(JSON.stringify(res.fps)); return; }
  const out = Object.assign({
    measuredAt: new Date().toISOString(),
    machine: { cpu: os.cpus()[0].model.trim(), threads: os.cpus().length, ramGB: Math.round(os.totalmem() / 2 ** 30), freeRamGB: Math.round(os.freemem() / 2 ** 30 * 10) / 10, os: os.type() + " " + os.release() },
    mode: args.includes("--headed") ? "headed" : "headless"
  }, res, { static: { modalLongestFunction: longestFunction("js/modal.js"), lintAllowL04: lintCount("L04") } });
  const now = flat({ fps: out.fps, ops: out.ops, static: out.static }, "", {});
  if (args.includes("--compare")) {
    const old = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
    const was = flat({ fps: old.fps, ops: old.ops, static: old.static }, "", {});
    Object.keys(now).forEach(function (k) { console.log(k.padEnd(42) + String(was[k] === undefined ? "-" : was[k]).padStart(9) + " → " + now[k]); });
  } else {
    fs.writeFileSync(BASELINE, JSON.stringify(out, null, 2) + "\n");
    console.log(out.renderer);
    Object.keys(now).forEach(function (k) { console.log(k.padEnd(42) + now[k]); });
    console.log("Đã ghi " + path.relative(process.cwd(), BASELINE));
  }
}
main().then(function () { process.exit(0); }, function (e) { console.error("bench lỗi: " + e.message); process.exit(1); });
