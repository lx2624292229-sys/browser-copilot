"use strict";
// 只修改已检测到的用户级配置。未识别的同名入口、JSONC 等保留现场。
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { isDeepStrictEqual: same } = require("node:util");
const home = os.homedir(),
  app = process.env.APPDATA || path.join(home, "AppData", "Roaming");
const at = (...p) => path.join(home, ...p),
  exists = fs.existsSync;
const check = process.argv[2] === "--check";
if (!check && process.argv[2] !== "--install") throw Error("请使用安装程序");
const script = path.join(__dirname, "mcp.js"),
  name = "browser-copilot";
function read(file) {
  return exists(file) ? fs.readFileSync(file, "utf8") : "";
}
function write(file, raw, next) {
  if (raw === next) return;
  if (check) throw Error("未注册或内容不同");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (read(file) !== raw) throw Error("配置发生变化");
  const tmp = file + ".browser-" + process.pid;
  fs.writeFileSync(tmp, next, { flag: "wx", mode: 0o600 });
  if (read(file) !== raw) {
    fs.unlinkSync(tmp);
    throw Error("配置发生变化");
  }
  fs.renameSync(tmp, file);
  if (read(file) !== next) throw Error("回读失败");
}
function server(label) {
  return { command: process.execPath, args: [script, label] };
}
function json(file, label, keys, style = "stdio") {
  const raw = read(file);
  let obj;
  try {
    obj = JSON.parse(raw.replace(/^\uFEFF/, "") || "{}");
  } catch {
    throw Error("配置非标准 JSON，保留原文件");
  }
  const valid = (x) => x && typeof x === "object" && !Array.isArray(x);
  let p = obj;
  if (!valid(p)) throw Error("无效根对象");
  for (const k of keys) {
    if (!Object.hasOwn(p, k)) p[k] = {};
    if (!valid(p[k])) throw Error("无效配置层级");
    p = p[k];
  }
  const srv = server(label);
  if (style === "stdio") srv.type = "stdio";
  if (style === "zcode") srv.enabled = true;
  if (style === "open") {
    Object.assign(srv, {
      type: "local",
      command: [srv.command, ...srv.args],
      enabled: true,
    });
    delete srv.args;
  }
  if (same(p[name], srv)) return;
  if (Object.hasOwn(p, name)) throw Error("已有其他同名配置");
  p[name] = srv;
  write(file, raw, JSON.stringify(obj, null, 2) + "\n");
}
function codex() {
  const file = at(".codex", "config.toml"),
    raw = read(file);
  const srv = server("codex");
  const block =
    "[mcp_servers.browser-copilot]\ncommand = " +
    JSON.stringify(srv.command) +
    "\nargs = " +
    JSON.stringify(srv.args) +
    "\nenabled = true\n";
  if (raw.replaceAll("\r\n", "\n").includes(block)) return;
  if (/^\s*\[\s*mcp_servers\s*\.\s*["']?browser-copilot/m.test(raw))
    throw Error("已有同名 Codex 服务");
  write(file, raw, raw + "\n" + block);
}
function skill(base) {
  const dest = path.join(base, name, "SKILL.md"),
    raw = read(dest),
    src = read(path.join(__dirname, "SKILL.md"));
  if (!src) throw Error("缺少 Skill");
  if (
    raw &&
    raw !== src &&
    require("node:crypto").createHash("sha256").update(raw).digest("hex") !==
      "401bbb47e8d21c6bdfed2fa443e17ec8403e111ddca125354547097ec5aa8f27" &&
    require("node:crypto").createHash("sha256").update(raw).digest("hex") !==
      "5dff08786685e85a2c2a8f282d0761c4d810045ef9327d5de74d97571cc445f7" &&
    require("node:crypto").createHash("sha256").update(raw).digest("hex") !==
      "02cb47fcd5b3e2d3dd3b0af86b42160d993e382877085d250ade47d1c7b9e35b" &&
    require("node:crypto").createHash("sha256").update(raw).digest("hex") !==
      "d09906cc862fe203c952253bc1a4a379e86e36ccb849cb61e3e53e94b166692a"
  ) {
    console.log("保留自定义 Skill，参阅新版接入说明");
    return;
  }
  write(dest, raw, src);
}
const report = [];
function register(label, enabled, fn) {
  if (!enabled) return;
  try {
    fn();
    console.log(label + "=OK");
  } catch (e) {
    report.push(label);
    console.error(label + "=SKIP " + e.message);
  }
}
register("Codex", exists(at(".codex", "config.toml")), codex);
register(
  "Claude",
  exists(at(".claude.json")) || exists(at(".claude", "settings.json")),
  () => json(at(".claude.json"), "claude", ["mcpServers"]),
);
register("VSCode", exists(path.join(app, "Code", "User")), () =>
  json(path.join(app, "Code", "User", "mcp.json"), "vscode", ["servers"]),
);
register("ZCode", exists(at(".zcode", "cli")), () =>
  json(
    at(".zcode", "cli", "config.json"),
    "zcode",
    ["mcp", "servers"],
    "zcode",
  ),
);
register("MiniMax", exists(at(".minimax", "config.yaml")), () =>
  json(at(".minimax", "mcp.json"), "minimax", ["mcpServers"], "plain"),
);
register(
  "Antigravity",
  exists(at(".gemini", "config", "mcp_config.json")),
  () =>
    json(
      at(".gemini", "config", "mcp_config.json"),
      "antigravity",
      ["mcpServers"],
      "plain",
    ),
);
register("Gemini", exists(at(".gemini", "settings.json")), () =>
  json(at(".gemini", "settings.json"), "gemini", ["mcpServers"], "plain"),
);
register("Cursor", exists(at(".cursor")), () =>
  json(at(".cursor", "mcp.json"), "cursor", ["mcpServers"], "plain"),
);
register("Windsurf", exists(at(".codeium", "windsurf")), () =>
  json(
    at(".codeium", "windsurf", "mcp_config.json"),
    "windsurf",
    ["mcpServers"],
    "plain",
  ),
);
register("OpenCode", exists(at(".config", "opencode", "opencode.json")), () =>
  json(at(".config", "opencode", "opencode.json"), "opencode", ["mcp"], "open"),
);
register(
  "ClaudeDesktop",
  exists(path.join(app, "Claude", "claude_desktop_config.json")),
  () =>
    json(
      path.join(app, "Claude", "claude_desktop_config.json"),
      "claude-desktop",
      ["mcpServers"],
      "plain",
    ),
);
for (const folder of [".codex", ".claude", ".agents", "Doubao"]) {
  const base = at(folder, "skills");
  register(folder + "-Skill", exists(base), () => skill(base));
}
if (report.length) process.exitCode = 2;
