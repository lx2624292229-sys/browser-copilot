"use strict";
// 已有 Skill 可从安装目录导入。本模块不自动重放任何操作。
const { send } = require("./client");
async function connect(tabId, expectedOrigin, frameId = 0, agent) {
  if (
    !Number.isInteger(tabId) ||
    !expectedOrigin ||
    new URL(expectedOrigin).origin !== expectedOrigin
  )
    throw Error("请传入数字 tabId 和完整业务站点 origin");
  const invoke = (cmd, args) => send(cmd, args, agent);
  const status = await invoke("ping", { timeoutMs: 5000 });
  if (status.paused || status.version !== "3.1.0")
    throw Error("请检查扩展版本及暂停状态");
  const matching = (await invoke("tabs")).find((t) => t.id === tabId);
  if (!matching || new URL(matching.url).origin !== expectedOrigin)
    throw Error("标签与业务站点不匹配");
  const state = await invoke("state", {
    tabId,
    frameId,
    mode: "brief",
    expectedOrigin,
  });
  return {
    state,
    release: () => invoke("release", { tabId }),
    flow(plan, options = {}) {
      if (frameId !== 0) throw Error("流程要求主页面");
      return invoke("flow", {
        tabId,
        doc: state.doc,
        plan: { ...plan, origin: expectedOrigin },
        resume: !!options.resume,
        timeoutMs: options.timeoutMs,
      });
    },
    batch(steps, options = {}) {
      return invoke("seq", {
        tabId,
        frameId,
        doc: state.doc,
        expectedOrigin,
        expectedFrameOrigin: new URL(state.url).origin,
        steps,
        timeoutMs: options.timeoutMs,
      });
    },
  };
}
module.exports = {
  connect,
  tabs: () => send("tabs"),
  ping: () => send("ping"),
};
