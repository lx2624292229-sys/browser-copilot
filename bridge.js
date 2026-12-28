"use strict";
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { port, secret } = require("./local");
const cli = secret("cli"),
  browser = secret("browser");
const queue = [],
  running = new Map();
let stopAt = 0;
const agentStops = new Map();
let owner,
  poll,
  lastSeen = 0,
  lastUse = Date.now(),
  completed = 0,
  expired = 0;
function reply(res, data, code = 200) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) {
    res.end(JSON.stringify({ end: data }) + "\n");
    return;
  }
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}
function clearPoll(current) {
  if (current !== poll) return;
  clearTimeout(current.timer);
  poll = undefined;
}
// 只有明确指定不同标签的页面操作并行。切换焦点、录制和跨页工作流形成队列屏障。
function lane(job) {
  if (
    !Number.isInteger(job.args.tabId) ||
    job.args.newTab ||
    job.args.executionKey ||
    (job.cmd === "flowRun" &&
      job.args.steps?.some((s) => s.args?.newTab || s.args?.tabId != null)) ||
    ![
      "state",
      "resolve",
      "visual",
      "waittext",
      "count",
      "flowRun",
      "attributes",
      "focus",
      "check",
      "clear",
      "find",
      "extract",
      "inspect",
      "verify",
      "wait",
      "frames",
      "scroll",
      "type",
      "fill",
      "select",
      "hover",
      "key",
      "click",
      "drag",
      "table",
    ].includes(job.cmd)
  )
    return null;
  return job.args.tabId;
}
function dispatch() {
  if (!poll || !queue.length) return;
  // 同一标签、同一调用方保持顺序。显式全局操作不能被跨越。
  let pos = queue.findIndex((j) => j.cmd === "tasks");
  if (pos < 0) {
    const busy = [...running.values()].filter((j) => j.cmd !== "tasks");
    if (busy.length >= 4) return;
    const blocked = busy.slice();
    for (let i = 0; i < queue.length; i++) {
      const next = queue[i];
      if (next.deadline <= Date.now()) return;
      if (
        !blocked.some(
          (other) =>
            !lane(next) ||
            !lane(other) ||
            lane(next) === lane(other) ||
            next.agent === other.agent,
        )
      ) {
        pos = i;
        break;
      }
      if (!lane(next)) break;
      blocked.push(next);
    }
  }
  if (pos < 0) return;
  const current = poll;
  clearPoll(current);
  if (current.res.destroyed || current.res.writableEnded) return;
  const [job] = queue.splice(pos, 1);
  running.set(job.id, job);
  reply(current.res, {
    id: job.id,
    queuedAt: job.issuedAt,
    agent: job.agent,
    cmd: job.cmd,
    args: job.args,
    deadline: job.deadline,
  });
}
function finish(job, result) {
  clearTimeout(job.timer);
  running.delete(job.id);
  const index = queue.indexOf(job);
  if (index >= 0) queue.splice(index, 1);
  reply(job.res, { ...result, ms: Date.now() - job.start });
  dispatch();
}
const server = http.createServer(async (req, res) => {
  try {
    const extension = ["/poll", "/result", "/control", "/part"].includes(
      req.url,
    );
    const origin = req.headers.origin;
    if (
      req.headers.host !== "127.0.0.1:" + port ||
      (origin &&
        !(extension && /^chrome-extension:\/\/[a-p]{32}$/.test(origin))) ||
      req.headers.authorization !== "Bearer " + (extension ? browser : cli)
    ) {
      return reply(res, { error: "未授权，请检查配对和桥接版本" }, 403);
    }
    lastUse = Date.now();
    if (req.url === "/status" && req.method === "GET") {
      return reply(res, {
        version: 2,
        revision: 31,
        extension: Date.now() - lastSeen < 30000 ? "connected" : "disconnected",
        pending: queue.length,
        running: running.size,
        completed,
        expired,
      });
    }
    if (
      req.method !== "POST" ||
      !req.headers["content-type"]?.startsWith("application/json")
    )
      return reply(res, { error: "需要 JSON POST" }, 400);
    const receivedAt = Date.now();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 24 * 1024 * 1024)
        return reply(res, { error: "载荷超限" }, 413);
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (extension) {
      const profile = req.headers["x-cop-profile"];
      if (!/^[a-f0-9-]{36}$/.test(profile || ""))
        return reply(res, { error: "缺少浏览器标识" }, 403);
      if (
        owner &&
        profile !== owner &&
        (running.size || poll || Date.now() - lastSeen < 35000)
      )
        return reply(res, { error: "已有浏览器连接" }, 409);
      owner = profile;
      lastSeen = Date.now();
    }
    if (req.url === "/control") {
      const at = Date.now();
      if (body.action === "stop") stopAt = at;
      else if (body.action === "cancel" && typeof body.agent === "string")
        agentStops.set(body.agent, at);
      else return reply(res, { error: "任务控制无效" }, 400);
      const stale = queue.filter(
        (j) =>
          j.cmd !== "tasks" &&
          (body.action === "stop" || j.agent === body.agent),
      );
      for (const j of stale) queue.splice(queue.indexOf(j), 1);
      for (const j of stale)
        finish(j, { ok: false, error: "任务已停止，未派发" });
      return reply(res, { removed: stale.length, at });
    }
    if (req.url === "/part") {
      const job = running.get(body.id);
      if (!job || job.res.destroyed)
        return reply(res, { error: "任务已结束" }, 410);
      if (
        !Number.isInteger(body.index) ||
        typeof body.chunk !== "string" ||
        body.chunk.length > 600000
      )
        return reply(res, { error: "分块无效" }, 400);
      const n = job.parts || 0;
      if (body.index > n) return reply(res, { error: "分块顺序错误" }, 409);
      if (body.index === n) {
        if (!n)
          job.res.writeHead(200, {
            "Content-Type": "application/x-ndjson",
            "Cache-Control": "no-store",
          });
        job.parts = n + 1;
        const line = JSON.stringify({ chunk: body.chunk, index: n }) + "\n";
        if (!job.res.write(line))
          await new Promise((resolve) => {
            const done = () => {
              job.res.off("drain", done);
              job.res.off("close", done);
              resolve();
            };
            job.res.once("drain", done);
            job.res.once("close", done);
          });
      }
      return reply(res, { index: body.index });
    }
    if (req.url === "/result") {
      const job = running.get(body.id);
      if (job) {
        completed++;
        finish(job, body);
      }
      return reply(res, { ack: body.id });
    }
    if (req.url === "/poll") {
      if (poll) return reply(res, { error: "已有浏览器连接" }, 409);
      const current = { res };
      poll = current;
      current.timer = setTimeout(() => {
        clearPoll(current);
        reply(res, { idle: true });
      }, 20000);
      res.once("close", () => clearPoll(current));
      dispatch();
      return;
    }
    if (req.url !== "/cmd" || !body.cmd)
      return reply(res, { error: "无效命令" }, 400);
    if (queue.length >= 64) return reply(res, { error: "队列已满" }, 429);
    const timeout = Math.max(
      100,
      Math.min(300000, Number(body.timeoutMs) || 30000),
    );
    if (
      typeof body.agent !== "string" ||
      !/^[a-z0-9_.-]{1,80}$/i.test(body.agent)
    )
      return reply(res, { error: "无效 Agent" }, 400);
    const issuedAt = Number.isSafeInteger(body.issuedAt)
      ? Math.min(body.issuedAt, receivedAt)
      : receivedAt;
    if (
      body.cmd !== "tasks" &&
      issuedAt <= Math.max(stopAt, agentStops.get(body.agent) || 0)
    )
      return reply(res, { ok: false, error: "旧任务已停止" });
    const job = {
      id: randomUUID(),
      agent: body.agent,
      res,
      cmd: body.cmd,
      args: body.args || {},
      start: receivedAt,
      issuedAt,
      deadline: Date.now() + timeout,
    };
    job.timer = setTimeout(() => {
      expired++;
      const unknown = running.has(job.id);
      finish(job, {
        ok: false,
        unknown,
        error: unknown
          ? "结果未知，请核对页面，禁止盲目重试"
          : "未派发，请检查扩展配对、连接和授权",
      });
    }, timeout);
    res.once("close", () => {
      if (queue.includes(job)) finish(job, { ok: false });
    });
    queue.push(job);
    dispatch();
  } catch {
    reply(res, { error: "无效请求" }, 400);
  }
});
server.listen(port, "127.0.0.1");
setInterval(() => {
  for (const [agent, at] of agentStops)
    if (Date.now() - at > 300000) agentStops.delete(agent);
  if (!running.size && !queue.length && Date.now() - lastUse > 300000)
    process.exit(0);
}, 30000).unref();
