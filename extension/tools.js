"use strict";
function relativeFile(value, ext) {
  const name = String(value || "").replaceAll("\\", "/");
  if (
    name.length > 200 ||
    name
      .split("/")
      .some(
        (part) =>
          !part ||
          /[\x00-\x1f<>:"|?*]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(
            part,
          ),
      ) ||
    !ext.test(name)
  )
    throw Error("请传入下载目录内的相对文件名，禁止越界或不可用的扩展名");
  return name;
}
async function transfer(a, ctx, tab, target) {
  const action = a.action || "save";
  let id = a.id;
  if (action === "copy") {
    if (!Number.isSafeInteger(id) || id <= 0) throw Error("请指定下载编号");
    const name = relativeFile(
      a.filename,
      /\.(?:txt|csv|tsv|pdf|xlsx?|docx?|pptx?|png|jpe?g|webp|json|xml|zip|webm|mp4)$/i,
    );
    if (name.includes("/")) throw Error("另存副本请仅使用文件名");
    const [d] = await chrome.downloads.search({ id });
    if (
      !d ||
      origin(d.url) !== origin(tab.url) ||
      d.state !== "complete" ||
      !d.exists ||
      d.danger !== "safe"
    )
      throw Error("仅支持本站已完成的安全下载");
    if (
      d.filename.split(".").at(-1).toLowerCase() !==
      name.split(".").at(-1).toLowerCase()
    )
      throw Error("文件类型必须一致");

    if (
      ctx.version !== generation ||
      Date.now() >= ctx.deadline ||
      (await targetFor(tab.id)).documentIds[0] !== target.documentIds[0]
    )
      throw Error("操作取消");
    return { source: d.filename, name, id, bytes: d.fileSize };
  }
  if (action === "save") {
    const filename = relativeFile(
      a.filename,
      /\.(?:txt|csv|tsv|pdf|xlsx?|docx?|pptx?|png|jpe?g|webp|json|xml|zip|webm|mp4)$/i,
    );
    const url = new URL(a.url, tab.url);
    if (
      !a.url ||
      url.origin !== origin(tab.url) ||
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password
    )
      throw Error("仅允许当前站点的下载地址");

    if (
      ctx.version !== generation ||
      Date.now() >= ctx.deadline ||
      (await targetFor(tab.id)).documentIds[0] !== target.documentIds[0]
    )
      throw Error("页面已切换或操作取消");
    id = await chrome.downloads.download({
      url: url.href,
      filename,
      conflictAction: "uniquify",
      saveAs: false,
    });
    await session.set({
      ["download:" + id]: {
        agent: ctx.agent,
        updated: Date.now(),
        origin: url.origin,
        tabId: tab.id,
      },
    });
  } else {
    const owner = (await session.get("download:" + id))["download:" + id];
    if (
      owner?.agent !== ctx.agent ||
      owner.tabId !== tab.id ||
      owner.origin !== origin(tab.url)
    )
      throw Error("仅可管理当前任务在本页发起的下载");
    if (["pause", "resume", "cancel"].includes(action))
      await chrome.downloads[action](id);
    else if (action !== "status") throw Error("下载动作无效");
  }
  for (;;) {
    const [d] = await chrome.downloads.search({ id });
    if (!d) throw Error("下载记录不存在");
    const row = {
      id,
      state: d.state,
      paused: d.paused,
      filename: d.filename,
      bytes: d.bytesReceived,
      total: d.totalBytes,
      error: d.error,
    };
    if (
      !a.complete ||
      d.state !== "in_progress" ||
      d.paused ||
      ctx.version !== generation ||
      Date.now() > ctx.deadline - 400
    )
      return row;
    await downloadChange(id, 180);
  }
}
async function trace(a, ctx) {
  const key = "trace:" + ctx.agent;
  const data = (await session.get(key))[key];
  if (a.action === "start") {
    if (data) throw Error("请先结束当前追踪");
    await session.set({ [key]: { start: Date.now(), events: [], dropped: 0 } });
    return { active: true };
  }
  if (a.action === "status")
    return { active: !!data, count: data?.events.length || 0 };
  if (a.action !== "stop" || !data) throw Error("请先开始追踪");
  await session.remove(key);
  return { ...data, end: Date.now() };
}
async function traceStep(ctx, row) {
  const key = "trace:" + ctx.agent;
  const data = (await session.get(key))[key];
  if (!data || row.cmd === "trace") return;
  data.events.push(row);
  if (data.events.length > 1000) {
    data.events.shift();
    data.dropped++;
  }
  await session.set({ [key]: data });
}
async function videoCommand(a, ctx, tab) {
  const { video } = await session.get("video");
  if (video?.state === "waiting" && video.expires <= Date.now()) {
    video.state = "expired";
    await session.set({ video });
  }
  if (
    video &&
    (video.agent !== ctx.agent || video.tabId !== tab.id) &&
    ["waiting", "starting", "recording", "saving"].includes(video.state)
  )
    throw Error("其他会话有录制任务");
  if (a.action === "start") {
    if (video && ["starting", "recording", "saving"].includes(video.state))
      throw Error("已有录制");
    if (!tab.active) throw Error("请切换到要录制的标签页");
    const v = {
      tabId: tab.id,
      agent: ctx.agent,
      origin: origin(tab.url),
      filename: relativeFile(
        a.filename || "Browser-Co-Pilot/" + Date.now() + ".webm",
        /\.webm$/i,
      ),
      state: "waiting",
      expires: Date.now() + 90000,
    };
    await session.set({ video: v });
    await beginVideo(tab.id); // max-permission patch: 直接开始录制，无需点击弹窗
    const v2 = (await session.get("video")).video;
    return {
      state: v2.state,
      filename: v2.filename,
      downloadId: v2.downloadId,
      error: v2.error,
      bytes: v2.size,
    };
  }
  if (!video || video.agent !== ctx.agent || video.tabId !== tab.id)
    return { state: "idle" };
  if (a.action === "stop") await stopVideo();
  else if (a.action !== "status") throw Error("请使用 start、stop 或 status");
  const v = (await session.get("video")).video;
  return {
    state: v.state,
    filename: v.filename,
    downloadId: v.downloadId,
    error: v.error,
    bytes: v.size,
  };
}
async function showBadge(tabId, text) {
  const { video: v } = await session.get("video");
  await chrome.action.setBadgeText({
    tabId,
    text: v?.tabId === tabId && v.state === "recording" ? "REC" : text,
  });
}
async function beginVideo(id) {
  const { video: v } = await session.get("video");
  const tab = await current(id);
  const settings = await preferences();
  if (
    !v ||
    v.agent !== (await session.get(keyFor(id)))[keyFor(id)]?.agent ||
    v.state !== "waiting" ||
    v.expires < Date.now() ||
    !tab.active ||
    v.tabId !== id ||
    origin(tab.url) !== v.origin ||
    !allowed(tab.url, settings.blocked) ||
    settings.paused
  )
    throw Error("录制请求已失效");
  v.state = "starting";
  await session.set({ video: v });
  try {
    if (!(await chrome.offscreen.hasDocument()))
      await chrome.offscreen.createDocument({
        url: "record.html",
        reasons: ["USER_MEDIA", "BLOBS"],
        justification: "在用户确认后录制指定标签并保存本地 WebM",
      });
    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: id,
    });
    const res = await chrome.runtime.sendMessage({
      destination: "record",
      action: "start",
      id: streamId,
    });
    if (!res?.ok) throw Error(res?.error || "无法开始录屏");
    if ((await session.get("video")).video.state !== "starting") {
      await chrome.runtime.sendMessage({
        destination: "record",
        action: "stop",
      });
      return;
    }
    v.state = "recording";
    await session.set({ video: v });
    await chrome.action.setBadgeText({ tabId: id, text: "REC" });
  } catch (e) {
    await session.set({ video: { ...v, state: "failed", error: e.message } });
    throw e;
  }
}
async function stopVideo(id) {
  const { video: v } = await session.get("video");
  if (!v || (id != null && v.tabId !== id)) return;
  if (["waiting", "starting"].includes(v.state)) {
    await session.set({ video: { ...v, state: "cancelled" } });
    if (v.state === "starting")
      await chrome.runtime
        .sendMessage({ destination: "record", action: "stop" })
        .catch(() => {});
    return;
  }
  if (v.state !== "recording") return;
  await session.set({ video: { ...v, state: "saving" } });
  try {
    await chrome.runtime.sendMessage({ destination: "record", action: "stop" });
  } catch (e) {
    await session.set({ video: { ...v, state: "failed", error: e.message } });
  }
}
async function saveVideo(m) {
  const { video: v } = await session.get("video");
  if (!v) return;
  try {
    if (v.state === "cancelled") return;
    if (!m.size) throw Error("录屏为空");
    v.size = m.size;
    v.downloadId = await chrome.downloads.download({
      url: m.url,
      filename: v.filename,
      conflictAction: "uniquify",
    });
    v.state = "saving";
    for (let i = 0; i < 200; i++) {
      const [item] = await chrome.downloads.search({ id: v.downloadId });
      if (item?.state === "complete") {
        v.state = "complete";
        v.filename = item.filename;
        break;
      }
      if (item?.state === "interrupted") throw Error("保存被中断");
      await sleep(150);
    }
    if (v.state !== "complete")
      throw Error("下载状态未确认，请查看浏览器下载记录");
  } catch (e) {
    v.state = "failed";
    v.error = e.message;
  }
  await session.set({ video: v });
  await chrome.action
    .setBadgeText({ tabId: v.tabId, text: "" })
    .catch(() => {});
}
chrome.runtime.onMessage.addListener((m, s, respond) => {
  if (s.id !== chrome.runtime.id) return;
  let task;
  if (s.url === chrome.runtime.getURL("popup.html") && m.videoControl)
    task = m.videoControl === "start" ? beginVideo(m.tabId) : stopVideo();
  if (s.url === chrome.runtime.getURL("record.html") && m.videoReady)
    task = saveVideo(m);
  if (!task) return;
  task.then(
    () => respond({ ok: true }),
    (e) => respond({ error: e.message }),
  );
  return true;
});
chrome.webNavigation.onBeforeNavigate.addListener((e) => {
  if (e.frameId === 0) void stopVideo(e.tabId);
});
chrome.tabs.onRemoved.addListener((id) => void stopVideo(id));
