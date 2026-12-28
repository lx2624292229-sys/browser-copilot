"use strict";
let recorder, stream, limit;
async function start(id) {
  if (recorder) throw Error("已有录制");
  const chunks = [];
  let size = 0;
  stream = await navigator.mediaDevices.getUserMedia({
    video: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: id,
        maxFrameRate: 20,
      },
    },
    audio: false,
  });
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: "video/webm",
      videoBitsPerSecond: 1800000,
    });
    // 只有首个有效编码块到达后才报告录制成功。
    let ready;
    const first = new Promise((resolve) => {
      ready = resolve;
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size) {
        chunks.push(e.data);
        ready(true);
        size += e.data.size;
      }
      if (size >= 100 * 1024 * 1024) stop();
    };
    recorder.onstop = async () => {
      ready(false);
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      recorder = null;
      try {
        await chrome.runtime.sendMessage({ videoReady: true, url, size });
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    };
    stream.getVideoTracks()[0].onended = stop;
    recorder.start(400);
    limit = setTimeout(stop, 300000);
    const watchdog = setTimeout(() => ready(false), 10000);
    const ok = await first;
    clearTimeout(watchdog);
    if (!ok) {
      stop();
      return { error: "未取得有效视频帧，已停止录制" };
    }
    return { ok: true };
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    throw e;
  }
}
function stop() {
  if (recorder?.state === "recording") recorder.stop();
}
chrome.runtime.onMessage.addListener((m, s, respond) => {
  if (s.id !== chrome.runtime.id || m.destination !== "record") return;
  if (m.action === "start") {
    start(m.id).then(respond, (e) => respond({ error: e.message }));
    return true;
  }
  if (m.action === "stop") {
    stop();
    respond({ ok: true });
  }
});
