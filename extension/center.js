"use strict";
// 仅保存本次浏览器会话的操作元数据，不保存页面内容、参数或地址。
const jobs = new Map(),
  pausedAgents = new Set(),
  cancelledAt = new Map(),
  liveJobs = new Map();
let stoppedAt = 0,
  connectionKey;
async function controlAgent(agent, action) {
  if (!agent || !["cancel", "pause", "resume"].includes(action))
    throw Error("无效控制");
  if (action === "pause") pausedAgents.add(agent);
  else pausedAgents.delete(agent);
  if (action === "cancel") {
    cancelledAt.set(agent, Date.now());
    const pending = [];
    for (const [id, job] of liveJobs)
      if (job.agent === agent && job.cmd !== "tasks") {
        job.cancelled = true;
        pending.push(unmark(true, job.marks));
      }
    await Promise.all([
      ...pending,
      post("/control", { agent, action }, connectionKey, 4000),
    ]);
  }
  return { ok: true };
}
async function gate(job) {
  if (job.cmd === "tasks") return;
  while (
    pausedAgents.has(job.agent) &&
    !job.cancelled &&
    job.version === generation &&
    Date.now() < job.deadline
  )
    await sleep(80);
  if (
    job.cancelled ||
    job.version !== generation ||
    job.queuedAt <= Math.max(stoppedAt, cancelledAt.get(job.agent) || 0) ||
    Date.now() >= job.deadline
  )
    throw Error("任务已取消或停止");
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m?.agentAction || sender.url !== chrome.runtime.getURL("popup.html"))
    return;
  controlAgent(m.agent, m.agentAction).then(reply, (e) =>
    reply({ error: e.message }),
  );
  return true;
});
let reportQueue = Promise.resolve();
function classify(error) {
  const m = error?.message || "";
  if (/超时|期限/.test(m)) return "超时";
  if (/停止|暂停|取消|接管/.test(m)) return "已中止";
  if (/授权|站点|占用/.test(m)) return "权限或占用";
  if (/导航|改变|失效/.test(m)) return "页面已变化";
  if (/未找到|不唯一|目标/.test(m)) return "定位失败";
  return "执行异常";
}
function startTask(job) {
  const task = {
    agent: job.agent,
    tabId: job.args.tabId,
    cmd: job.args.flow ? "flow" : job.cmd,
    start: Date.now(),
    done: 0,
    total: ["flowRun", "seq"].includes(job.cmd) ? job.args.steps?.length : 1,
  };
  jobs.set(job.id, task);
  liveJobs.set(job.id, job);
  return task;
}
function finishTask(job, error) {
  const t = jobs.get(job.id);
  jobs.delete(job.id);
  liveJobs.delete(job.id);
  if (!t || ["tasks", "ping", "history"].includes(job.cmd)) return;
  const row = {
    ...t,
    ms: Date.now() - t.start,
    status: error
      ? classify(error)
      : t.failed
        ? t.failed === t.total
          ? "全部失败"
          : "部分失败"
        : "成功",
  };
  if (!error) row.done = row.total;
  reportQueue = reportQueue
    .then(async () => {
      const { recent = [] } = await session.get("recent");
      await session.set({ recent: [row, ...recent].slice(0, 150) });
    })
    .catch(() => {});
}
async function dashboard(agent) {
  await reportQueue;
  const filter = (t) => !agent || t.agent === agent;
  const running = [...jobs.values()].filter(
    (t) => filter(t) && t.cmd !== "tasks",
  );
  const recent = ((await session.get("recent")).recent || []).filter(filter);
  const times = recent.map((t) => t.ms).sort((a, b) => a - b);
  return {
    running,
    paused: [...pausedAgents].filter((x) => !agent || agent === x),
    recent,
    stats: {
      total: recent.length,
      success: recent.filter((t) => t.status === "成功").length,
      p95: times[Math.max(0, Math.ceil(times.length * 0.95) - 1)] || 0,
    },
  };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.dashboard || sender.url !== chrome.runtime.getURL("popup.html"))
    return;
  dashboard().then(respond, () => respond({ error: true }));
  return true;
});
async function performStep(step, cmd, options, ctx, task, flow) {
  const retry =
    flow && step.retry === true && readOnly.has(cmd) && !options.newTab;
  for (let n = 0; ; n++) {
    await gate(ctx.job);
    try {
      if (flow && options.locator) {
        if (
          ![
            "click",
            "type",
            "inspect",
            "select",
            "check",
            "clear",
            "focus",
          ].includes(cmd) ||
          options.authorization
        )
          throw Error("此命令不可自动换目标");
        const match = await handle(
          "resolve",
          {
            label: options.locator.label,
            candidates: options.locator.candidates,
            scope: options.locator.scope,
            object: options.locator.object,
            writing: cmd !== "inspect",
            doc: options.doc,
            tabId: ctx.tabId,
            frameId: ctx.frameId,
          },
          ctx,
        );
        await gate(ctx.job);
        return await handle(
          cmd,
          { ...options, target: match.target, doc: match.doc },
          ctx,
        );
      }
      return await handle(cmd, options, ctx);
    } catch (e) {
      if (
        !retry ||
        n >= 2 ||
        Date.now() + 120 >= ctx.deadline ||
        ctx.version !== generation ||
        !/未找到可见目标|页面尚未就绪|目标不存在或不唯一|页面条件等待超时/.test(
          e.message,
        )
      )
        throw e;
      task.retries = (task.retries || 0) + 1;
      await sleep(45 * (n + 1));
    }
  }
}
