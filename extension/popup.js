if (new URLSearchParams(location.search).has("__copilot_reload")) chrome.runtime.reload(); // max-permission patch: 远程触发重载
const el = (id) => document.getElementById(id);
async function setup() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const origin = /^https?:\/\//i.test(tab?.url || "")
    ? new URL(tab.url).origin
    : "";
  async function refresh() {
    const stats = await chrome.runtime
      .sendMessage({ dashboard: true })
      .catch(() => null);
    if (stats?.stats) {
      const { total, success, p95 } = stats.stats;
      el("summary").textContent =
        "执行中 " +
        stats.running.length +
        " · 成功 " +
        success +
        "/" +
        total +
        " · P95 " +
        p95 +
        " ms";
      const filter = el("filter").value,
        q = el("agentFilter").value.toLowerCase();
      const list = stats.recent
        .filter(
          (t) =>
            filter === "all" ||
            (filter === "failed" ? t.status !== "成功" : t.status === "成功"),
        )
        .filter((t) => t.agent.toLowerCase().includes(q));
      const opened = new Set(
        [...el("activity").querySelectorAll("details[open]")].map(
          (x) => x.dataset.key,
        ),
      );
      const children = [
        ...stats.running,
        ...stats.paused
          .filter((agent) => !stats.running.some((t) => t.agent === agent))
          .map((agent) => ({ agent, cmd: "暂停中", done: 0, total: 0, ms: 0 })),
        ...list.slice(0, 40),
      ].map((t) => {
        const row = document.createElement("li");
        row.className = !t.status ? "live" : t.status === "成功" ? "" : "issue";
        const cmd = {
          claim: "锁定标签",
          release: "释放标签",
          leases: "查看占用",
          open: "打开页面",
          navigate: "导航",
          history: "历史记录",
          tabs: "标签列表",
          key: "键盘输入",
          select: "选择选项",
          fill: "填写表单",
          flow: "工作流",
          parallelRead: "并发读取",
          seq: "批量操作",
          state: "页面读取",
          inspect: "检查控件",
          download: "下载",
          verify: "核验",
          click: "点击",
          type: "输入",
          visual: "视觉定位",
          resolve: "智能定位",
          dismiss: "关闭提示",
          table: "表格采集",
          extract: "内容提取",
          wait: "等待",
          ping: "连接检查",
        };
        const title = document.createElement("b"),
          detail = document.createElement("small");
        title.textContent = [
          cmd[t.cmd] || t.cmd,
          t.done + "/" + t.total,
          t.status || "运行中",
          (t.ms ?? Date.now() - t.start) + " ms",
        ].join(" · ");
        detail.textContent = [
          t.agent,
          "标签 " + (t.tabId ?? "—"),
          t.step && t.step !== t.cmd ? cmd[t.step] || t.step : "",
          t.retries ? "重试 " + t.retries + " 次" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        if (t.failed) detail.textContent += " · 失败 " + t.failed + " 项";
        if (t.status && t.status !== "成功")
          detail.textContent += /超时|失败|中止/.test(t.status)
            ? " · 核对业务结果后再继续"
            : " · 检查目标、站点与授权";
        row.append(title, detail);
        if (t.timings?.length) {
          const panel = document.createElement("details"),
            summary = document.createElement("summary");
          panel.dataset.key = t.agent + "-" + t.start;
          panel.open = opened.has(panel.dataset.key);
          summary.textContent = "步骤耗时 · " + t.timings.length;
          panel.append(summary);
          for (const [n, op, ms, ok] of t.timings) {
            const line = document.createElement("small");
            line.textContent = [n, cmd[op] || op, ms + " ms", ok ? "" : "失败"]
              .filter(Boolean)
              .join(" · ");
            panel.append(line);
          }
          row.append(panel);
        }
        if (!t.status) {
          for (const action of [
            stats.paused.includes(t.agent) ? "resume" : "pause",
            "cancel",
          ]) {
            const button = document.createElement("button");
            button.textContent = {
              pause: "暂停该 AI",
              resume: "继续该 AI",
              cancel: "取消该 AI",
            }[action];
            button.onclick = async () => {
              const result = await chrome.runtime.sendMessage({
                agentAction: action,
                agent: t.agent,
              });
              if (result.error) el("status").textContent = result.error;
              else await refresh();
            };
            row.append(button);
          }
        }
        return row;
      });
      el("activity").replaceChildren(...children);
    }
    const { blocked = [], paused } = await chrome.storage.local.get([
      "blocked",
      "paused",
    ]);
    const lease = (await chrome.storage.session.get("lock:" + tab?.id))[
      "lock:" + tab?.id
    ];
    el("locks").textContent =
      lease?.until > Date.now() ? "当前占用：" + lease.agent : "当前页未占用";
    const { video } = await chrome.storage.session.get("video");
    const waiting =
      video?.state === "waiting" &&
      video.tabId === tab.id &&
      video.expires > Date.now();
    el("videoStart").hidden = !waiting || paused;
    el("videoStop").hidden = !["recording", "starting"].includes(video?.state);
    el("videoInfo").textContent = waiting
      ? "确认录制当前标签，最多 5 分钟，保存在下载目录。"
      : {
          recording: "标签录制中",
          saving: "正在保存",
          complete: "录制已保存",
          failed: video?.error,
        }[video?.state] || "";
    const { onlineAt } = await chrome.storage.session.get("onlineAt");
    el("info").textContent = origin || "当前页面不支持操作";
    el("toggle").disabled = !origin;
    el("toggle").textContent = blocked.includes(origin)
      ? "恢复本站"
      : "排除本站";
    el("status").textContent =
      (paused ? "已暂停" : "已启用") +
      " · " +
      (Date.now() - onlineAt < 30000 ? "本机已连接" : "等待本机连接");
  }
  async function save(changes) {
    await chrome.storage.local.set(changes);
    await refresh();
  }
  el("toggle").onclick = async () => {
    const { blocked = [] } = await chrome.storage.local.get("blocked");
    if (origin)
      await save({
        blocked: blocked.includes(origin)
          ? blocked.filter((x) => x !== origin)
          : [...blocked, origin],
      });
  };
  for (const action of ["Start", "Stop"])
    el("video" + action).onclick = async () => {
      const r = await chrome.runtime.sendMessage({
        videoControl: action.toLowerCase(),
        tabId: tab.id,
      });
      await refresh();
      if (r.error) el("videoInfo").textContent = r.error;
    };
  el("filter").onchange = refresh;
  el("agentFilter").oninput = refresh;
  el("pause").onclick = () => save({ paused: true });
  el("resume").onclick = () => save({ paused: false });
  el("stop").onclick = () =>
    save({ paused: true, stop: crypto.randomUUID(), stopAt: Date.now() });
  await refresh();
  setInterval(refresh, 2000);
}
setup().catch((e) => (el("status").textContent = e.message));
