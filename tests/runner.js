// Bộ điều phối cho tests/run.js: chia test thành các phần độc lập chạy song song, và chạy lại ở nhiều múi giờ.
//   node tests/run.js                     toàn bộ test, múi giờ của máy
//   node tests/run.js --tz=all            toàn bộ test ở cả 3 múi giờ bắt buộc
//   node tests/run.js --tz=America/Santiago
//   node tests/run.js --only=Sync         chỉ test có tên chứa chuỗi này (lặp nhanh khi đang sửa)
//   node tests/run.js --jobs=1            tối đa bao nhiêu tiến trình cùng lúc
const { fork } = require("child_process");
const os = require("os");
const path = require("path");

const TZS = ["Asia/Ho_Chi_Minh", "America/New_York", "America/Santiago"];
// Phút lệch (getTimezoneOffset) lúc 12:00 ngày 15/01/2026 và 15/07/2026: bằng chứng TZ thật sự có hiệu lực.
const TZ_OFFSETS = {
  "Asia/Ho_Chi_Minh": [-420, -420],
  "America/New_York": [300, 240],
  "America/Santiago": [180, 240]
};

// Chi phí đo được (ms) của các test nặng: dùng để chia đều, không ảnh hưởng việc test nào được chạy.
const HEAVY = [
  ["PixelWorld: every scene × 4 seasons", 21600],
  ["PixelWorld: 6 scenes registry", 5800],
  ["PixelWorld: every scene reacts to habits", 5700],
  ["recurrence S2: thuật toán mới trùng với brute force", 2900],
  ["PixelWorld: seasons, day phases", 2000],
  ["PixelWorld temple: season change", 1000],
  ["PixelWorld temple: habits light", 800],
  ["PixelWorld lakeside: dawn, day", 800],
  ["1B: 500 lượt đan xen", 6000]
];
const LIGHT_MS = 35;

function parseArgs(argv) {
  const out = { tz: null, only: "", jobs: 0 };
  argv.forEach(function (a) {
    let m;
    if ((m = /^--tz=(.+)$/.exec(a))) out.tz = m[1];
    else if ((m = /^--only=(.+)$/.exec(a))) out.only = m[1];
    else if ((m = /^--jobs=(\d+)$/.exec(a))) out.jobs = parseInt(m[1], 10);
    else { console.error("Tham số lạ: " + a); process.exit(2); }
  });
  return out;
}

// V8 trả tên cũ cho vài múi giờ (Asia/Ho_Chi_Minh → "Asia/Saigon"), nên so tên đã chuẩn hóa ở CẢ HAI vế.
function canonicalTz(tz) { return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone; }
function assertTimeZone(tz) {
  const actual = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (actual !== tz && actual !== canonicalTz(tz)) throw new Error("TZ không có hiệu lực: cần " + tz + ", đang là " + actual);
  const want = TZ_OFFSETS[tz];
  if (want) {
    const got = [new Date(2026, 0, 15, 12).getTimezoneOffset(), new Date(2026, 6, 15, 12).getTimezoneOffset()];
    if (got[0] !== want[0] || got[1] !== want[1]) throw new Error("TZ " + tz + " lệch giờ sai: cần " + want + ", được " + got);
  }
}

// Phân test vào phần nhẹ nhất. Mọi tiến trình con tính cùng một cách nên không cần trao đổi danh sách.
function makeSharder(index, total) {
  const load = new Array(total).fill(0);
  const heavyShard = HEAVY.map(function (h) {
    let k = 0;
    for (let i = 1; i < total; i++) if (load[i] < load[k]) k = i;
    load[k] += h[1];
    return k;
  });
  return function (name) {
    const hi = HEAVY.findIndex(function (h) { return name.indexOf(h[0]) === 0; });
    if (hi !== -1) return heavyShard[hi] === index;
    let k = 0;
    for (let i = 1; i < total; i++) if (load[i] < load[k]) k = i;
    load[k] += LIGHT_MS;
    return k === index;
  };
}

function runShard(job, only) {
  return new Promise(function (resolve) {
    const env = Object.assign({}, process.env, {
      CAL_TEST_WORKER: "1", CAL_TEST_SHARD: job.shard + "/" + job.shards, CAL_TEST_ONLY: only || ""
    });
    if (job.tz) { env.TZ = job.tz; env.CAL_TEST_TZ = job.tz; } else delete env.CAL_TEST_TZ;
    let report = null;
    const child = fork(path.join(__dirname, "run.js"), [], { env: env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    child.on("message", function (m) { report = m; });
    child.on("error", function (e) { resolve({ job: job, report: null, code: String(e) }); });
    child.on("exit", function (code, signal) { resolve({ job: job, report: report, code: signal || code }); });
  });
}

function tally(results) {
  const c = { pass: 0, fail: 0, knownFail: 0, knownPass: 0, skip: 0 };
  results.forEach(function (r) {
    if (r.skipped) c.skip++;
    else if (r.pass) c[r.known ? "knownPass" : "pass"]++;
    else c[r.known ? "knownFail" : "fail"]++;
  });
  return c;
}
function printResult(r) {
  if (r.skipped) console.log("SKIP: " + r.name + " -> " + r.skipped);
  else if (r.pass) console.log((r.known ? "KNOWN-FAILING PASSED (unexpected): " : "PASS: ") + r.name);
  else console.log((r.known ? "KNOWN-FAILING (expected): " : "FAIL: ") + r.name + " -> " + r.err);
}
function summary(c) {
  return "pass=" + c.pass + " fail=" + c.fail + " known-failing=" + c.knownFail + " known-passed=" + c.knownPass + " skipped=" + c.skip;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tzs = args.tz === "all" ? TZS : [args.tz];
  const limit = Math.max(1, args.jobs || Math.min(4, Math.floor((os.availableParallelism ? os.availableParallelism() : os.cpus().length) / 2)));
  const shards = args.only ? 1 : (tzs.length > 1 ? 3 : limit);
  const jobs = [];
  for (let s = 0; s < shards; s++) tzs.forEach(function (tz) { jobs.push({ tz: tz, shard: s, shards: shards }); });

  const done = [];
  let next = 0;
  async function lane() { while (next < jobs.length) { const j = jobs[next++]; done.push(await runShard(j, args.only)); } }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane));

  let ok = true;
  const lines = [];
  tzs.forEach(function (tz) {
    const mine = done.filter(function (d) { return d.job.tz === tz; }).sort(function (a, b) { return a.job.shard - b.job.shard; });
    const label = tz ? "[" + tz + "] " : "";
    const results = [];
    let registered = -1, broken = false;
    mine.forEach(function (d) {
      if (!d.report || d.report.error || d.code !== 0) {
        broken = true;
        console.log("FAIL: " + label + "phần " + d.job.shard + " không chạy xong (mã " + d.code + ")" + (d.report && d.report.error ? ": " + d.report.error : ""));
        return;
      }
      if (registered !== -1 && registered !== d.report.registered) broken = true;
      registered = d.report.registered;
      results.push.apply(results, d.report.results);
    });
    results.sort(function (a, b) { return a.index - b.index; });
    if (tzs.length > 1) results.forEach(function (r) { if (!r.pass && !r.known && !r.skipped) printResult(r); });
    else results.forEach(printResult);
    // Chia phần không được làm rơi hay chạy trùng test nào.
    const unique = new Set(results.map(function (r) { return r.index; })).size;
    if (!broken && (results.length !== registered || unique !== registered)) {
      broken = true;
      console.log("FAIL: " + label + "chia phần sai: đăng ký " + registered + ", chạy " + results.length + " (" + unique + " khác nhau)");
    }
    const c = tally(results);
    if (results.length === 0) { broken = true; console.log("FAIL: " + label + "không có test nào được chạy"); }
    if (broken || c.fail || c.knownPass) ok = false;
    lines.push(label + summary(c) + (broken ? " BROKEN" : ""));
  });
  console.log("");
  lines.forEach(function (l) { console.log(l); });
  process.exit(ok ? 0 : 1);
}

module.exports = { main: main, makeSharder: makeSharder, assertTimeZone: assertTimeZone, canonicalTz: canonicalTz, tally: tally, TZS: TZS };
