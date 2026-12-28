"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { port, secret, home } = require("./local");
const base = "http://127.0.0.1:" + port;
const headers = {
  "Content-Type": "application/json",
  Authorization: "Bearer " + secret("cli"),
};
async function request(route, data, ms) {
  const res = await fetch(base + route, {
    method: data ? "POST" : "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(ms),
    body: data ? JSON.stringify(data) : undefined,
  });
  if (res.status === 403) throw Error("密钥不符，请检查旧版桥接进程");
  if (res.headers.get("content-type")?.includes("ndjson")) {
    const decoder = new TextDecoder(),
      parts = [];
    let pending = "",
      end;
    for await (const buf of res.body) {
      pending += decoder.decode(buf, { stream: true });
      let nl;
      while ((nl = pending.indexOf("\n")) !== -1) {
        const item = JSON.parse(pending.slice(0, nl));
        pending = pending.slice(nl + 1);
        if (item.end) {
          end = item.end;
          continue;
        }
        if (item.index !== parts.length || parts.length >= 256)
          throw Error("结果分块异常，请核对执行结果");
        parts.push(item.chunk);
      }
    }
    if (!end?.ok || end.parts !== parts.length || pending)
      throw Error(end?.error || "分块不完整，请核对结果");
    return { ...end, result: JSON.parse(parts.join("")) };
  }
  const body = await res.json();
  if (!res.ok) throw Error(body.error || "桥接错误");
  return body;
}
let starting,
  ready = false;
async function start() {
  try {
    const info = await request("/status", null, 1500);
    if (info.version !== 2) throw Error("请退出 1.x 旧桥接服务后再启动");
    return info;
  } catch (e) {
    if (e.cause?.code !== "ECONNREFUSED") throw e;
    if (!starting)
      starting = (async () => {
        const child = spawn(
          process.execPath,
          [path.join(__dirname, "bridge.js")],
          { detached: true, stdio: "ignore", windowsHide: true },
        );
        child.unref();
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 100));
          try {
            const info = await request("/status", null, 1000);
            if (info.version === 2) return info;
          } catch {}
        }
        throw Error("无法启动本机桥接");
      })().finally(() => {
        starting = null;
      });
    return starting;
  }
}
const uploadRoot = path.join(home, "uploads");
function filesFor(names, budget) {
  if (!Array.isArray(names) || !names.length)
    throw Error("请提供上传文件名数组");
  fs.mkdirSync(uploadRoot, { recursive: true });
  const root = fs.realpathSync(uploadRoot);

  return names.map((name) => {
    if (
      typeof name !== "string" ||
      !name ||
      path.isAbsolute(name) ||
      name.includes(":") ||
      name.split(/[\\/]/).includes("..")
    )
      throw Error("仅允许上传 uploads 目录内相对路径");
    const file = fs.realpathSync(path.resolve(root, name));
    const rel = path.relative(root, file);
    if (
      !rel ||
      rel.startsWith("..") ||
      path.isAbsolute(rel) ||
      rel.includes(":")
    )
      throw Error("仅允许上传 uploads 目录内文件");
    const stat = fs.statSync(file);
    budget.size += stat.size;
    if (!stat.isFile() || budget.size > 8 * 1024 * 1024)
      throw Error("单批上传限制 8 MiB");
    const type =
      {
        ".txt": "text/plain",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".pdf": "application/pdf",
        ".csv": "text/csv",
      }[path.extname(file).toLowerCase()] || "application/octet-stream";
    return {
      name: path.basename(file),
      type,
      data: fs.readFileSync(file).toString("base64"),
    };
  });
}
function prepare(cmd, a, budget = { size: 0 }) {
  if (cmd === "upload") return { ...a, files: filesFor(a.files, budget) };
  if (cmd === "seq") {
    if (!Array.isArray(a.steps) || !a.steps.length || a.steps.length > 200)
      throw Error("需要 1 到 200 个步骤");
    const steps = a.steps.map((s) => {
      if (!s?.cmd || s.cmd === "seq") throw Error("禁止嵌套批次");
      return { ...s, args: prepare(s.cmd, s.args || {}, budget) };
    });
    const workflow = createHash("sha256")
      .update(
        JSON.stringify([
          a.frameId ?? 0,
          a.doc,
          a.expectedFrameOrigin,
          steps.map(({ keep, ...step }) => step),
        ]),
      )
      .digest("hex");
    return { ...a, steps, workflow };
  }
  return a;
}
const identity = process.env.COP_AGENT || "cli-" + process.ppid;
async function send(cmd, args = {}, agent = identity) {
  if (!/^[a-z0-9_.-]{1,80}$/i.test(agent))
    throw Error("Agent 标识只支持英文、数字、点、下划线和短横线");
  if (["flow", "parallel", "files", "template"].includes(cmd))
    return require("./workflow").run(cmd, args, (c, a) => send(c, a, agent));
  if (cmd === "lab") return require("./lab").runLab(args.plan);
  if (cmd === "status" || cmd === "stats") return start();
  if (!ready) {
    await start();
    ready = true;
  }
  const a = prepare(cmd, args);
  const timeoutMs = Math.min(
    300000,
    Math.max(
      5000,
      Number(a.timeoutMs || (cmd === "seq" ? 120000 : 30000)) + 3000,
    ),
  );
  const body = {
    cmd: cmd === "seq" && a.flow ? "flowRun" : cmd,
    issuedAt: args.issuedAt || Date.now(),
    args: a,
    timeoutMs,
    agent,
  };
  if (Buffer.byteLength(JSON.stringify(body)) > 20 * 1024 * 1024)
    throw Error("请求超过 20 MiB，请拆分批次");
  let response;
  try {
    response = await request("/cmd", body, timeoutMs + 3000);
  } catch (e) {
    const safeRead =
      Number.isInteger(a.tabId) &&
      a.doc &&
      !a.newTab &&
      [
        "inspect",
        "count",
        "verify",
        "extract",
        "visual",
        "resolve",
        "attributes",
      ].includes(cmd);
    if (
      e.cause?.code !== "ECONNREFUSED" &&
      !(safeRead && ["ECONNRESET", "UND_ERR_SOCKET"].includes(e.cause?.code))
    )
      throw e;
    await start();
    response = await request("/cmd", body, timeoutMs + 3000);
  }
  if (!response.ok) throw Error(response.error || "命令失败");
  if (cmd === "download" && a.action === "copy") {
    const { source, name, bytes, id } = response.result;
    if (
      !path.isAbsolute(source) ||
      name !== path.basename(name) ||
      name !== a.filename ||
      id !== a.id ||
      /[:\\/]/.test(name) ||
      path.extname(name).toLowerCase() !== path.extname(source).toLowerCase()
    )
      throw Error("文件信息不一致");
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.size !== bytes) throw Error("源文件已变化");
    const dir = path.join(home, "artifacts", "downloads");
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, name);
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
    if (fs.statSync(dest).size !== bytes) throw Error("另存文件长度不符");
    return { id, file: dest, bytes };
  }
  if (cmd === "trace" && a.action === "stop") {
    const dir = path.join(home, "artifacts");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(
      dir,
      "trace-" + require("node:crypto").randomUUID() + ".json",
    );
    fs.writeFileSync(file, JSON.stringify(response.result, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    return {
      file,
      count: response.result.events.length,
      dropped: response.result.dropped,
    };
  }
  return response.result;
}
module.exports = { send, start };
