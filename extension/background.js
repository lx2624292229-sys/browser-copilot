"use strict";
importScripts("capture.js", "tools.js", "center.js");
const bridge = "http://127.0.0.1:30007";
const preferences = () =>
  chrome.storage.local.get(["blocked", "paused", "stop"]);
function allowed(url, blocked = []) {
  return /^https?:\/\//i.test(url || "") && !blocked.includes(origin(url));
}
const session = chrome.storage.session;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function eventOrTimeout(event, matches, ms) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      event.removeListener(listener);
      resolve();
    };
    const listener = (...args) => {
      if (matches(...args)) finish();
    };
    const timer = setTimeout(finish, ms);
    event.addListener(listener);
  });
}
function downloadChange(id, ms) {
  return eventOrTimeout(
    chrome.downloads.onChanged,
    (d) => d.id === Number(id) && (d.state || d.paused || d.error),
    ms,
  );
}
const readOnly = new Set([
  "resolve",
  "visual",
  "tasks",
  "state",
  "count",
  "attributes",
  "aria",
  "waittext",
  "waiturl",
  "performance",
  "find",
  "inspect",
  "extract",
  "wait",
  "verify",
  "ping",
  "tabs",
  "tab",
  "frames",
  "cookies",
  "storage",
  "shot",
  "downloads",
  "stats",
]);
let polling = false,
  generation = 0;
const marked = new Map();
const active = new Map();
const ttl = 600000;
const keyFor = (id) => "lock:" + id;
const selected = async (agent) =>
  (await session.get("selected:" + agent))["selected:" + agent];
async function leases(agent) {
  const tabs = await chrome.tabs.query({});
  const data = await session.get(tabs.map((t) => keyFor(t.id)));
  return Object.entries(data)
    .filter(
      ([k, v]) =>
        k.startsWith("lock:") && v.agent === agent && v.until > Date.now(),
    )
    .map(([k, v]) => ({ tabId: Number(k.slice(5)), until: v.until }));
}
async function acquire(tabId, ctx) {
  const k = keyFor(tabId);
  const state = await session.get([k, "recording", "video"]);
  if (
    state.video?.tabId === tabId &&
    state.video.agent !== ctx.agent &&
    ["starting", "recording", "saving"].includes(state.video.state)
  )
    throw Error("该标签正在录屏");
  const lock = state[k];
  if (state.recording?.tabId === tabId && state.recording.agent !== ctx.agent)
    throw Error("该标签正在被其他 Agent 录制");
  if (lock && lock.agent !== ctx.agent && lock.until > Date.now())
    throw Error("标签已被其他 Agent 占用，请另开标签");
  if (ctx.version !== generation || Date.now() >= ctx.deadline)
    throw Error("任务已取消");
  await session.set({
    [k]: { agent: ctx.agent, until: Date.now() + ttl },
    ...(ctx.parallel ? {} : { ["selected:" + ctx.agent]: tabId }),
  });
}
async function release(tabId, agent) {
  const k = keyFor(tabId),
    lock = (await session.get(k))[k];
  if (lock && lock.agent !== agent) throw Error("不能释放其他 Agent 的标签");
  const record = (await session.get("recording")).recording;
  if (record?.tabId === tabId) throw Error("请先停止录制");
  await stopVideo(tabId);
  await session.remove(k);
  if ((await selected(agent)) === tabId)
    await session.set({ ["selected:" + agent]: -1 });
  return { released: tabId };
}
chrome.tabs.onRemoved.addListener(async (id) => {
  await session.remove(keyFor(id));
  if ((await session.get("recording")).recording?.tabId === id)
    await session.remove("recording");
});
async function agentTab(ctx, id) {
  const value = id ?? (await selected(ctx.agent));
  if (value === -1) throw Error("请指定 tabId 或新建标签");
  if (value == null && ctx.managed)
    throw Error("请先用 browser_tabs 选择 tabId 并 claim，或使用 browser_open");
  return current(value);
}
async function availableTabs(agent, blocked) {
  const tabs = await chrome.tabs.query({});
  const locks = await session.get(tabs.map((t) => keyFor(t.id)));
  return tabs
    .filter((t) => {
      const l = locks[keyFor(t.id)];
      return (
        allowed(t.url, blocked) &&
        (!l || l.until <= Date.now() || l.agent === agent)
      );
    })
    .map((t) => ({
      id: t.id,
      title: t.title,
      url: clean(t.url),
      active: t.active,
      owned: locks[keyFor(t.id)]?.agent === agent,
    }));
}
let recordingWrite = Promise.resolve();
async function mark(target, ctx) {
  const key = target.documentIds[0];
  if (marked.has(key)) return;
  await page(target, "busy", { busy: true });
  marked.set(key, target);
  ctx.marks.add(key);
  await showBadge(target.tabId, "AI").catch(() => {});
}
async function unmark(cancel = false, keys = marked.keys()) {
  const targets = [];
  for (const k of keys) {
    if (marked.has(k)) targets.push(marked.get(k));
    marked.delete(k);
  }
  await Promise.allSettled(
    targets.flatMap((t) => [
      execute(t, inPage, [cancel ? "cancel" : "busy", { busy: false }]),
      showBadge(t.tabId, ""),
    ]),
  );
}
function origin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}
function clean(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return "";
  }
}
async function current(id) {
  const tab =
    id != null
      ? await chrome.tabs.get(Number(id))
      : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab) throw Error("没有活动标签页");
  return tab;
}
async function targetFor(tabId, frameId = 0, blocked) {
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId });
  if (
    !frame?.documentId ||
    !allowed(frame.url, blocked ?? (await preferences()).blocked)
  )
    throw Error("页面或 iframe 不支持操作或已排除，检查站点授权");
  return { tabId, documentIds: [frame.documentId] };
}
async function execute(target, func, args = [], world = "ISOLATED") {
  const result = await chrome.scripting.executeScript({
    target,
    world,
    func,
    args,
  });
  if (!result.length || !result[0].result)
    throw Error("页面已切换或脚本无法运行");
  return result[0].result;
}
async function inPage(cmd, args) {
  try {
    return { data: await globalThis.copilotV2(cmd, args) };
  } catch (e) {
    return { error: e.message };
  }
}
async function page(target, cmd, args) {
  if (
    !(await execute(target, () => ({ loaded: !!globalThis.copilotV2 })).then(
      (r) => r.loaded,
    ))
  )
    await chrome.scripting.executeScript({ target, files: ["content.js"] });
  const result = await execute(target, inPage, [cmd, args]);
  if (result.error) throw Error(result.error);
  return result.data;
}
async function approve(target, description) {
  const answer = await execute(
    target,
    (text) => ({ yes: window.confirm(text) }),
    ["浏览器副驾驶请求确认\n" + description],
  );
  if (!answer.yes) throw Error("用户已取消");
}
async function handle(cmd, a, ctx) {
  if (ctx.version !== generation || Date.now() >= ctx.deadline)
    throw Error("已暂停、停止或到达期限");
  const { blocked = [], paused } = (ctx.preferences ??= await preferences());
  if (cmd === "history") {
    await flushRows(ctx.job);
    const history = (await session.get(ctx.log))[ctx.log] || [];
    if (a.clear) await session.remove(ctx.log);
    return a.clear
      ? []
      : history.slice(-Math.max(1, Math.min(100, a.limit || 20)));
  }
  if (cmd === "tasks") return dashboard(ctx.agent);
  await gate(ctx.job);
  if (cmd === "ping")
    return { version: chrome.runtime.getManifest().version, paused };
  if (paused) throw Error("请在扩展面板继续");
  if (cmd === "parallelRead") {
    if (
      ctx.parallel ||
      !Array.isArray(a.jobs) ||
      !a.jobs.length ||
      a.jobs.length > 4 ||
      new Set(a.jobs.map((j) => j.tabId)).size !== a.jobs.length
    )
      throw Error("标签无效");
    const info = jobs.get(ctx.job.id);
    info.total = a.jobs.length;
    info.failed = 0;
    return Promise.all(
      a.jobs.map(async (j) => {
        try {
          if (
            !Number.isInteger(j.tabId) ||
            !j.origin ||
            !["state", "find", "extract", "inspect", "verify", "wait"].includes(
              j.cmd,
            ) ||
            j.args?.newTab ||
            j.args?.frameId
          )
            throw Error("并发只支持独立主页面读取");
          const sub = {
            ...ctx,
            parallel: true,
            tabId: j.tabId,
            frameId: 0,
            origin: j.origin,
            snapshot: ctx.snapshot + ":" + j.tabId,
          };
          const data = await handle(
            j.cmd,
            {
              ...j.args,
              expectedOrigin: j.origin,
              tabId: j.tabId,
              frameId: 0,
              timeoutMs: Math.max(
                1,
                Math.min(
                  j.args?.timeoutMs || 10000,
                  ctx.deadline - Date.now() - 100,
                ),
              ),
            },
            sub,
          );
          return { tabId: j.tabId, data };
        } catch (e) {
          info.failed++;
          return { tabId: j.tabId, error: e.message };
        } finally {
          info.done++;
        }
      }),
    );
  }
  if (cmd === "trace") return trace(a, ctx);
  if (cmd === "tabs") return availableTabs(ctx.agent, blocked);
  if (cmd === "leases")
    return {
      agent: ctx.agent,
      tabId: await selected(ctx.agent),
      tabs: await leases(ctx.agent),
    };
  if (cmd === "release" || cmd === "claim") {
    if (!Number.isInteger(a.tabId)) throw Error("请指定 tabId");
    if (cmd === "release") return release(a.tabId, ctx.agent);
  }
  function destination() {
    const u = new URL(a.url);
    if (!allowed(u.href, blocked) || u.username || u.password)
      throw Error("仅允许未排除的 HTTP(S) 地址，禁止内嵌账号密码");
    return u.href;
  }
  async function loaded(id, previous) {
    while (Date.now() < ctx.deadline && ctx.version === generation) {
      const t = await current(id);
      if (t.status === "complete" && !t.pendingUrl) {
        if (
          previous &&
          t.url === tab.url &&
          (await chrome.webNavigation.getFrame({ tabId: id, frameId: 0 }))
            ?.documentId === previous
        ) {
          await sleep(40);
          continue;
        }
        if (!allowed(t.url, blocked)) throw Error("目标页不可操作");
        return { tabId: id, url: clean(t.url), title: t.title };
      }
      await eventOrTimeout(
        chrome.tabs.onUpdated,
        (changed, info) => changed === id && info.status === "complete",
        80,
      );
    }
    throw Error("页面加载未确认，请检查 tabs 和 state");
  }
  if (cmd === "open") {
    const t = await chrome.tabs.create({ url: destination() });
    await acquire(t.id, ctx);
    return loaded(t.id);
  }
  if (
    ["navigate", "close", "zoom", "tab"].includes(cmd) &&
    !Number.isInteger(a.tabId)
  )
    throw Error("请指定 tabId");
  const tab = await agentTab(ctx, a.tabId ?? ctx.tabId);
  if (!allowed(tab.url, blocked))
    throw Error("此页不支持操作或已排除，检查站点授权");
  const tabId = tab.id,
    frameId = Number(a.frameId ?? ctx.frameId ?? 0);
  if (
    (a.expectedOrigin && origin(tab.url) !== a.expectedOrigin) ||
    (ctx.origin && origin(tab.url) !== ctx.origin)
  )
    throw Error("站点已改变，批次停止");
  if (ctx.leased !== tabId) {
    await acquire(tabId, ctx);
    ctx.leased = tabId;
  }
  if (cmd === "claim") return { tabId, agent: ctx.agent };
  if (!ctx.tabId) {
    ctx.tabId = tabId;
    ctx.origin = origin(tab.url);
  }
  const target = await targetFor(tabId, frameId, blocked);
  if (ctx.version !== generation) throw Error("任务已中止");
  if (
    ctx.expectedFrameOrigin &&
    origin((await chrome.webNavigation.getFrame({ tabId, frameId })).url) !==
      ctx.expectedFrameOrigin
  )
    throw Error("工作流框架站点不匹配");
  if (["tab", "close", "zoom", "navigate"].includes(cmd)) {
    if (frameId !== 0) throw Error("标签操作仅支持主页面");
    if (a.doc) await page(target, "documentCheck", { doc: a.doc });
    if (cmd === "close") {
      await approve(target, "关闭当前标签页，未保存内容可能丢失");
      if (
        ctx.version !== generation ||
        Date.now() >= ctx.deadline ||
        (await targetFor(tabId)).documentIds[0] !== target.documentIds[0]
      )
        throw Error("页面已改变或操作取消");
      await chrome.tabs.remove(tabId);
      return { closed: tabId };
    }
    if (cmd === "zoom") {
      if (!Number.isFinite(a.factor) || a.factor < 0.5 || a.factor > 3)
        throw Error("缩放范围 0.5 到 3");
      await chrome.tabs.setZoomSettings(tabId, {
        mode: "automatic",
        scope: "per-tab",
      });
      await chrome.tabs.setZoom(tabId, a.factor);
      return { tabId, factor: await chrome.tabs.getZoom(tabId) };
    }
    if (cmd === "navigate") {
      switch (a.action) {
        case "goto":
          await chrome.tabs.update(tabId, { url: destination() });
          break;
        case "reload":
          await chrome.tabs.reload(tabId);
          break;
        case "back":
          await chrome.tabs.goBack(tabId);
          break;
        case "forward":
          await chrome.tabs.goForward(tabId);
          break;
        default:
          throw Error("导航动作不支持");
      }
      return loaded(tabId, target.documentIds[0]);
    }
  }
  if (cmd === "tab") {
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return { id: tabId, tabId, title: tab.title, url: clean(tab.url) };
  }
  if (cmd === "frames")
    return (await chrome.webNavigation.getAllFrames({ tabId })).map((f) => ({
      frameId: f.frameId,
      url: allowed(f.url, blocked) ? clean(f.url) : "未授权",
    }));
  if (["download", "video", "performance"].includes(cmd)) {
    if (frameId !== 0) throw Error("仅支持主页面");
    if (a.doc) await page(target, "documentCheck", { doc: a.doc });
    if (cmd === "download") {
      await gate(ctx.job);
      return transfer(a, ctx, tab, target);
    }
    if (cmd === "video") return videoCommand(a, ctx, tab);
    return execute(target, () => ({
      ready: document.readyState,
      navigation: performance.getEntriesByType("navigation").map((n) => ({
        dom: n.domContentLoadedEventEnd,
        load: n.loadEventEnd,
        ttfb: n.responseStart,
      })),
      resources: performance
        .getEntriesByType("resource")
        .slice(-100)
        .map((r) => ({
          type: r.initiatorType,
          ms: r.duration,
          bytes: r.transferSize,
        })),
    }));
  }
  if (cmd === "shot") {
    if (!tab.active || frameId !== 0)
      throw Error("请先切换到截图目标标签页，截图只支持主页面");
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
    const now = await current(tabId);
    if (
      !now.active ||
      tab.url !== now.url ||
      (await targetFor(tabId)).documentIds[0] !== target.documentIds[0]
    )
      throw Error("截图期间页面改变，结果已丢弃");
    return { url: clean(tab.url), dataUrl };
  }
  if (cmd === "cookies")
    return (await chrome.cookies.getAll({ url: tab.url })).map(
      ({ name, secure, httpOnly }) => ({ name, secure, httpOnly }),
    );
  if (cmd === "downloads") {
    let items;
    do {
      items = await chrome.downloads.search(
        a.id ? { id: Number(a.id) } : { limit: 50, orderBy: ["-startTime"] },
      );
      if (!a.complete || !a.id || items[0]?.state !== "in_progress") break;
      if (ctx.version !== generation || Date.now() >= ctx.deadline - 300)
        throw Error("等待下载完成超时或任务停止");
      await downloadChange(a.id, 250);
    } while (true);
    return items
      .filter((d) => origin(d.url) === origin(tab.url))
      .map(({ id, state, filename, bytesReceived, totalBytes }) => ({
        id,
        state,
        filename,
        bytesReceived,
        totalBytes,
      }));
  }
  if (["net", "dialogs", "console", "capture"].includes(cmd)) {
    const targets =
      (cmd === "net" || cmd === "capture") &&
      a.frameId == null &&
      ctx.frameId == null
        ? (await chrome.webNavigation.getAllFrames({ tabId })).filter((f) =>
            allowed(f.url, blocked),
          )
        : [{ frameId }];
    const limit = Math.max(1, Math.min(200, a.limit || 50));
    const parts = await Promise.all(
      targets.map(async (f) => {
        const data = await execute(
          await targetFor(tabId, f.frameId),
          diagnostics,
          [
            a.action || "list",
            cmd,
            a.filter || "",
            limit,
            !!a.clear || a.action === "clear",
            a.since || 0,
          ],
          "MAIN",
        );
        return (data.entries || []).map((row) => ({
          ...row,
          frame: f.frameId,
        }));
      }),
    );
    const entries = parts
      .flat()
      .sort((x, y) => x.t - y.t)
      .slice(-limit);
    return {
      enabled: a.action !== "off",
      cleared: !!a.clear || a.action === "clear",
      entries,
    };
  }
  if (cmd === "record") {
    if (a.action === "start")
      await approve(
        target,
        "开始录制当前站点的点击和普通表单值，停止后将把步骤返回本机。",
      );
    if (!["start", "stop"].includes(a.action))
      throw Error("录制操作应为 start 或 stop");
    await recordingWrite;
    if (a.action === "start" && (await session.get("recording")).recording)
      throw Error("已有录制，请先停止");
    if (ctx.version !== generation || Date.now() >= ctx.deadline)
      throw Error("录制请求已取消或过期");
    if (a.action === "start")
      await session.set({
        recording: {
          agent: ctx.agent,
          tabId,
          frameId,
          frameOrigin: origin(
            (await chrome.webNavigation.getFrame({ tabId, frameId })).url,
          ),
          origin: origin(tab.url),
          steps: [],
        },
      });
    try {
      await page(target, cmd, a);
    } catch (e) {
      if (a.action === "start") await session.remove("recording");
      throw e;
    }
    await recordingWrite;
    const { recording } = await session.get("recording");
    if (
      !recording ||
      recording.agent !== ctx.agent ||
      recording.tabId !== tabId ||
      recording.frameId !== frameId ||
      recording.origin !== origin(tab.url)
    )
      throw Error("本页没有录制");
    if (a.action === "stop") await session.remove("recording");
    return a.action === "stop" ? recording : { recording: true };
  }
  if (cmd === "eval") {
    const key = String(a.code || "")
      .trim()
      .replace(/^return\s+/, "")
      .replace(/;$/, "");
    if (key === "document.title") return { value: tab.title };
    if (key === "location.href") return { value: clean(tab.url) };
    throw Error(
      "仅支持 document.title 和 location.href，其他读取请使用 state、table 或 verify",
    );
  }
  if (ctx.version !== generation || Date.now() >= ctx.deadline)
    throw Error("任务已中止");
  const numbered =
    /^\d+$/.test(a.target) ||
    /^\d+$/.test(a.to) ||
    Object.keys(a.fields || {}).some((k) => /^\d+$/.test(k));
  if (numbered && !a.doc) {
    const snapshot = (await session.get(ctx.snapshot))[ctx.snapshot];
    if (snapshot?.id !== target.documentIds[0])
      throw Error("编号对应的标签页或页面已改变，请重新读取 state");
    a = { ...a, doc: snapshot.doc };
  }
  await mark(target, ctx);
  if (ctx.version !== generation) throw Error("用户已接管");
  await gate(ctx.job);
  const data = await execute(target, inPage, [
    cmd,
    { ...a, deadline: ctx.deadline },
  ]);
  if (data.error) throw Error(data.error);
  if (ctx.version !== generation) throw Error("用户已接管，请核对页面状态");
  const result = data.data;
  if (!ctx.parallel && (cmd === "state" || cmd === "find"))
    await session.set({
      [ctx.snapshot]: { id: target.documentIds[0], doc: result.doc },
    });
  if (a.newTab) {
    const end = Math.min(ctx.deadline, Date.now() + (a.timeoutMs || 8000));
    while (Date.now() < end && generation === ctx.version) {
      const opened = (await chrome.tabs.query({})).filter(
        (t) =>
          t.openerTabId === tabId &&
          !ctx.existing.has(t.id) &&
          allowed(t.url, blocked),
      );
      if (opened.length > 1) throw Error("存在多个新标签页，请重新指定");
      if (opened.length) {
        await acquire(opened[0].id, ctx);
        ctx.tabId = opened[0].id;
        ctx.origin = origin(opened[0].url);
        ctx.frameId = 0;
        ctx.followed = true;
        return { ...result, newTabId: ctx.tabId };
      }
      await eventOrTimeout(
        chrome.tabs.onCreated,
        (t) => t.openerTabId === tabId,
        100,
      );
    }
    throw Error("未发现已授权的新标签页");
  }
  return { ...result, tabId, frameId };
}
chrome.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab) return;
  if (message.takeover && marked.has(sender.documentId)) {
    void chrome.storage.local.set({ paused: true });
    return;
  }
  if (!message.record) return;
  recordingWrite = recordingWrite
    .catch(() => {})
    .then(async () => {
      const { recording } = await session.get("recording");
      if (
        recording?.tabId === sender.tab.id &&
        recording.frameId === sender.frameId &&
        recording.frameOrigin === origin(sender.url) &&
        recording.steps.length < 200
      ) {
        recording.steps.push(message.step);
        await session.set({ recording });
      }
    });
});
chrome.webNavigation.onCompleted.addListener(async (details) => {
  const { recording } = await session.get("recording");
  if (
    recording?.tabId !== details.tabId ||
    recording.frameId !== details.frameId ||
    recording.frameOrigin !== origin(details.url) ||
    (await preferences()).paused
  )
    return;
  try {
    await page(await targetFor(details.tabId, details.frameId), "record", {
      action: "start",
    });
  } catch {}
});
async function rememberStep(ctx, cmd, started, ok) {
  if (["history", "trace", "tasks"].includes(cmd)) return;
  const task = jobs.get(ctx.job.id);
  if (task?.total > 1)
    (task.timings ??= []).push([
      task.done + 1,
      String(cmd).slice(0, 30),
      Date.now() - started,
      ok,
    ]);
  ctx.job.rows.push({
    agent: ctx.agent,
    tabId: ctx.tabId,
    cmd: String(cmd).slice(0, 30),
    started,
    ms: Date.now() - started,
    ok,
  });
}
async function flushRows(job) {
  if (!job.rows.length) return;
  const log = "history:" + job.agent,
    key = "trace:" + job.agent;
  const data = await session.get([log, key]),
    trace = data[key];
  const update = { [log]: [...(data[log] || []), ...job.rows].slice(-100) };
  if (trace) {
    trace.events.push(...job.rows);
    trace.dropped += Math.max(0, trace.events.length - 1000);
    trace.events = trace.events.slice(-1000);
    update[key] = trace;
  }
  await session.set(update);
  job.rows = [];
}
async function run(job) {
  const started = Date.now();
  const ctx = {
    version: job.version,
    job,
    marks: job.marks,
    agent: job.agent,
    managed: /-[0-9a-f]{8}-[0-9a-f]{3}$/.test(job.agent),
    log: "history:" + job.agent,
    snapshot: "snapshot:" + job.agent,
    deadline: job.deadline,
    frameId: job.args.frameId,
    expectedFrameOrigin: job.args.expectedFrameOrigin,
  };
  await gate(job);
  const task = jobs.get(job.id),
    branches = {};
  if (
    job.cmd === "flowRun" &&
    (!job.args.flow ||
      !job.args.doc ||
      !job.args.expectedOrigin ||
      !Number.isInteger(job.args.tabId))
  )
    throw Error("流程需要目标页面");
  const batch = job.cmd === "seq" || job.cmd === "flowRun";
  const steps = batch ? job.args.steps : [{ cmd: job.cmd, args: job.args }];
  const results = [];
  if (!Array.isArray(steps) || !steps.length || steps.length > 200)
    throw Error("批次需为 1 到 200 步");
  let checkpoint;
  const writing =
    batch &&
    steps.some((s) => !readOnly.has(s.cmd) || s.args?.next || s.args?.scroller);
  if (batch) {
    if (
      steps.some((s) =>
        [
          "status",
          "claim",
          "release",
          "leases",
          "open",
          "tab",
          "navigate",
          "close",
          "zoom",
          "record",
          "shot",
          "video",
          "download",
          "trace",
          "lab",
          "seq",
        ].includes(s.cmd),
      )
    )
      throw Error("批次包含不支持的操作");
    const tab = await agentTab(ctx, job.args.tabId ?? steps[0].args?.tabId);
    ctx.tabId = tab.id;
    ctx.origin = origin(tab.url);
    ctx.startOrigin = ctx.origin;
    if (job.args.expectedOrigin && job.args.expectedOrigin !== ctx.origin)
      throw Error("工作流站点不匹配");
    if (job.args.workflow) {
      checkpoint =
        "workflow:" + job.agent + ":" + tab.id + ":" + job.args.workflow;
      if (job.args.executionKey)
        checkpoint = "receipt:" + job.args.executionKey;
      const saved = (await session.get(checkpoint))[checkpoint];
      if (saved?.fingerprint && saved.fingerprint !== job.args.workflow)
        throw Error("执行编号已绑定其他流程或页面");
      if (saved?.completed) throw Error("该执行已完成，禁止重放，请核对结果");
      if (
        saved &&
        !job.args.resume &&
        writing &&
        (saved.uncertain ||
          (saved.next > 0 && saved.next < steps.length) ||
          job.args.executionKey)
      )
        throw Error("存在执行记录，结果可能未知，先核对，不得重放");
      if (job.args.resume) {
        if (!saved || saved.uncertain || saved.startOrigin !== ctx.origin)
          throw Error("无法自动恢复，请先核对页面和上一步结果");
        const restored = await current(saved.tabId);
        if (origin(restored.url) !== saved.origin)
          throw Error("续跑目标已改变");
        ctx.tabId = saved.tabId;
        ctx.origin = saved.origin;
        ctx.frameId = saved.frameId;
        ctx.followed = saved.followed;
        Object.assign(branches, saved.branches || {});
        ctx.start = saved.next;
        if (ctx.start === steps.length) throw Error("工作流已完成");
      }
    }
  }
  for (let index = ctx.start || 0; index < steps.length; index++) {
    await gate(job);
    const step = steps[index];
    const { cmd, args = {}, timeoutMs } = step;
    task.done = index;
    task.step = cmd;
    task.tabId = ctx.tabId ?? task.tabId;
    if (job.args.flow && step.guards?.some(([k, v]) => branches[k] !== v)) {
      results.push({ cmd, skipped: true });
      continue;
    }
    if (generation !== ctx.version || Date.now() >= job.deadline)
      throw Error("批次已停止");
    const start = Date.now();
    ctx.deadline = Math.min(
      job.deadline,
      start + Number(timeoutMs || job.deadline - start),
    );
    if (args.newTab)
      ctx.existing = new Set((await chrome.tabs.query({})).map((t) => t.id));
    const save = async (next, uncertain) => {
      if (checkpoint)
        await session.set({
          [checkpoint]: {
            next,
            fingerprint: job.args.workflow,
            branches,
            updated: Date.now(),
            startOrigin: ctx.startOrigin,
            frameId: ctx.frameId,
            followed: ctx.followed,
            uncertain,
            tabId: ctx.tabId,
            origin: ctx.origin,
          },
        });
    };
    try {
      if (batch && args.tabId != null && Number(args.tabId) !== ctx.tabId)
        throw Error("批次目标标签不一致");
      if (
        !ctx.followed &&
        job.args.doc &&
        args.doc &&
        args.doc !== job.args.doc
      )
        throw Error("页面编号冲突");
      const mutation = !readOnly.has(cmd) || !!args.next || !!args.scroller;
      if (mutation || index === 0) await save(index, mutation);
      const data = await performStep(
        step,
        cmd,
        {
          ...args,
          doc: args.doc ?? (ctx.followed ? undefined : job.args.doc),
          timeoutMs: Math.min(
            args.timeoutMs || 10000,
            Math.max(1, ctx.deadline - Date.now() - 100),
          ),
        },
        ctx,
        task,
        job.args.flow,
      );
      if (job.args.flow && step.branch) branches[index] = data.count > 0;
      if (Date.now() > ctx.deadline) throw Error("步骤已超时，请核对页面结果");
      if (mutation || step.branch || !job.args.flow)
        await save(index + 1, false);
      const keep = !job.args.flow || job.args.verbose || step.keep;
      results.push({ cmd, ms: Date.now() - start, ...(keep ? { data } : {}) });
      await rememberStep(ctx, cmd, start, true).catch(() => {});
    } catch (e) {
      await rememberStep(ctx, cmd, start, false).catch(() => {});
      throw Error("步骤 " + (index + 1) + " " + cmd + " 失败：" + e.message);
    }
  }
  if (checkpoint && job.args.flow) {
    if (writing || job.args.executionKey)
      await session.set({
        [checkpoint]: {
          completed: true,
          updated: Date.now(),
          fingerprint: job.args.workflow,
        },
      });
    else await session.remove(checkpoint);
  }
  return batch
    ? { steps: results, elapsed: Date.now() - started }
    : results[0].data;
}
let profile;
async function post(route, payload, key, ms) {
  const response = await fetch(bridge + route, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
      "X-Cop-Profile": profile,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(ms),
  });
  if (!response.ok) throw Error("桥接状态 " + response.status);
  await session.set({ onlineAt: Date.now() });
  return response.json();
}
async function deliver(output, key) {
  const name = "ack:" + output.id;
  const until = output.expiresAt || Date.now() + 60000;
  let delay = 300;
  while (Date.now() < until) {
    try {
      const ack = await post("/result", output, key, 8000);
      if (ack.ack === output.id) {
        await session.remove(name);
        return;
      }
    } catch {}
    await sleep(delay);
    delay = Math.min(delay * 2, 5000);
  }
  await session.remove(name);
}
async function executeJob(job, key) {
  job.marks = new Set();
  job.version = generation;
  job.rows = [];
  let output, failure;
  startTask(job);
  try {
    output = { id: job.id, ok: true, result: await run(job) };
  } catch (e) {
    failure = e;
    output = { id: job.id, ok: false, error: e.message };
  } finally {
    await Promise.all([
      unmark(false, job.marks),
      flushRows(job).catch(() => {}),
    ]);
  }
  if (output.ok) {
    const serialized = JSON.stringify(output.result);
    if (serialized?.length > 1500000) {
      try {
        if (serialized.length > 128000000) throw Error("超出分块上限");
        let parts = 0;
        for (let i = 0; i < serialized.length; i += 500000) {
          await gate(job);
          const payload = {
            id: job.id,
            index: parts,
            chunk: serialized.slice(i, i + 500000),
          };
          const ack = await post("/part", payload, key, 12000).catch(() =>
            post("/part", payload, key, 12000),
          );
          if (ack.index !== parts++) throw Error("分块未确认");
        }
        output = { id: job.id, ok: true, parts };
      } catch (e) {
        failure = e;
        output = {
          id: job.id,
          ok: false,
          error: "结果传输失败，请核对，勿重放：" + e.message,
        };
      }
    }
  }
  finishTask(job, failure || (!output.ok ? Error(output.error) : null));
  output.expiresAt = job.deadline + 5000;
  try {
    await session.set({ ["ack:" + job.id]: output });
  } catch {}
  await deliver(output, key);
}
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const { key } = await (
      await fetch(chrome.runtime.getURL("connection.json"))
    ).json();
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error("请重新安装本机扩展");
    connectionKey = key;
    stoppedAt = (await chrome.storage.local.get("stopAt")).stopAt || 0;
    profile =
      (await chrome.storage.local.get("profile")).profile ||
      crypto.randomUUID();
    await chrome.storage.local.set({ profile });
    for (const [name, data] of Object.entries(await session.get(null)))
      if (name.startsWith("ack:")) void deliver(data, key);
    let backoff = 250;
    for (;;) {
      try {
        if (active.size >= 5) {
          await Promise.race(active.values());
          continue;
        }
        const job = await post("/poll", {}, key, 26000);
        backoff = 250;
        if (!job.id) continue;
        active.set(
          job.id,
          executeJob(job, key)
            .catch(() => {})
            .finally(() => active.delete(job.id)),
        );
      } catch {
        await sleep(backoff);
        backoff = Math.min(3000, backoff * 2);
      }
    }
  } finally {
    polling = false;
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.paused || changes.stop || changes.blocked) {
    generation++;
    void unmark(true);
    if (changes.stop) {
      stoppedAt = changes.stopAt?.newValue || Date.now();
      pausedAgents.clear();
      if (connectionKey)
        void post("/control", { action: "stop" }, connectionKey, 4000).catch(
          () => {},
        );
    }
    if (changes.stop)
      void session
        .get(null)
        .then((data) =>
          session.remove(
            Object.keys(data).filter(
              (k) => k.startsWith("lock:") || k.startsWith("selected:"),
            ),
          ),
        );
    if (changes.stop || changes.blocked || changes.paused?.newValue) {
      void stopVideo();
      void session.remove("recording");
      void preferences().then(async (settings) => {
        const previous = changes.blocked?.oldValue || settings.blocked || [];
        const tabs = await chrome.tabs.query({});
        await Promise.allSettled(
          tabs.map(async (t) => {
            if (!t.id || !t.url) return;
            const frames = await chrome.webNavigation.getAllFrames({
              tabId: t.id,
            });
            for (const frame of frames || []) {
              if (!allowed(frame.url, previous)) continue;
              const target = { tabId: t.id, documentIds: [frame.documentId] };
              await execute(target, () => {
                globalThis.copilotV2?.("cancel", {});
                return true;
              }).catch(() => {});
              await execute(
                target,
                () => {
                  window.__browserCopilotDiagnosticsV2?.restore();
                  return true;
                },
                [],
                "MAIN",
              ).catch(() => {});
            }
          }),
        );
      });
    }
  }
  void poll();
});
async function prune() {
  const data = await session.get(null),
    now = Date.now();
  const stale = Object.keys(data).filter(
    (k) =>
      (k.startsWith("download:") && now - data[k].updated > 86400000) ||
      (k.startsWith("workflow:") && now - data[k].updated > 86400000) ||
      (k.startsWith("lock:") && data[k].until < now),
  );
  if (stale.length) await session.remove(stale);
  for (const [agent, at] of cancelledAt)
    if (now - at > 300000) cancelledAt.delete(agent);
  const receipts = Object.keys(data).filter(
    (k) => k.startsWith("receipt:") && now - data[k].updated > 86400000,
  );
  if (receipts.length) await session.remove(receipts);
  const abandoned = Object.keys(data).filter(
    (k) => k.startsWith("trace:") && now - data[k].start > 86400000,
  );
  if (abandoned.length) await session.remove(abandoned);
  const expired = Object.keys(data).filter(
    (k) => k.startsWith("history:") && data[k].at(-1)?.started < now - 86400000,
  );
  for (const k of expired) {
    const agent = k.slice(8);
    await session.remove([
      k,
      "snapshot:" + agent,
      "trace:" + agent,
      "selected:" + agent,
      ...Object.keys(data).filter((x) =>
        x.startsWith("workflow:" + agent + ":"),
      ),
    ]);
  }
}
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === "cop-clean") void prune();
  else void poll();
});
void chrome.alarms.create("cop-clean", { periodInMinutes: 60 });
chrome.runtime.onStartup.addListener(() => void poll());
chrome.runtime.onInstalled.addListener(() => void poll());
void chrome.alarms.create("cop-keepalive", { periodInMinutes: 0.5 });
void poll();
