"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const config = path.join(os.homedir(), ".eclipse", "cli", "config.json");
const server = {
  type: "stdio",
  command: process.execPath,
  args: [path.join(__dirname, "mcp.js"), "eclipse"],
  enabled: true,
};
const name = "browser-copilot";
const raw = fs.existsSync(config) ? fs.readFileSync(config, "utf8") : "{}";
let settings;
try {
  settings = JSON.parse(raw.replace(/^\uFEFF/, ""));
} catch {
  throw Error("Eclipse 配置不是有效 JSON，原文件未修改");
}
for (const part of [settings, settings.mcp, settings.mcp?.servers])
  if (
    part !== undefined &&
    (!part || typeof part !== "object" || Array.isArray(part))
  )
    throw Error("配置结构异常，已停止");
settings.mcp ??= {};
settings.mcp.servers ??= {};
const old = settings.mcp.servers[name];
const same = require("node:util").isDeepStrictEqual(old, server);
if (same) {
  console.log("ECLIPSE_CONFIG=OK");
  process.exit(0);
}
if (process.argv.includes("--check")) throw Error("Eclipse 注册信息不匹配");
function knownOld(entry) {
  if (
    !entry ||
    entry.type !== "stdio" ||
    entry.enabled !== true ||
    !Array.isArray(entry.args) ||
    entry.args.length !== 1 ||
    !path.isAbsolute(entry.args[0]) ||
    path.basename(entry.args[0]) !== "mcp.js" ||
    Object.keys(entry).some((k) => !Object.hasOwn(server, k))
  )
    return false;
  if (entry.args[0] === server.args[0]) return true;
  try {
    return [
      "da8af0755443814d3bb0de95a8cf6a51e4fc7ff1402590d906b28b02984c3797",
      "9e6dd88a22f072321b62b9571c788b6eab9caa375648ebc43fe6f84c63b5d922",
      "d9f2f8791576deaad31ffa23b2b220f222871245deb45e66de5c4a1e2f714aa2",
    ].includes(
      require("node:crypto")
        .createHash("sha256")
        .update(fs.readFileSync(entry.args[0]))
        .digest("hex"),
    );
  } catch {
    return false;
  }
}
if (old !== undefined && !knownOld(old))
  throw Error("同名配置非已知旧版，保留原设置并停止");
settings.mcp.servers[name] = server;
if (process.argv.includes("--install")) {
  fs.mkdirSync(path.dirname(config), { recursive: true });
  const tmp = config + ".cop-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  if ((fs.existsSync(config) ? fs.readFileSync(config, "utf8") : "{}") !== raw)
    throw Error("配置已变化，请重试");
  fs.renameSync(tmp, config);
  console.log("ECLIPSE_CONFIG=REGISTERED 下次启动 Eclipse 生效");
} else
  console.log(
    JSON.stringify({ mcp: { servers: { [name]: server } } }, null, 2),
  );
