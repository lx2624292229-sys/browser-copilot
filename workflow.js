"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { home } = require("./local");
const read = new Set(
  "state find inspect verify wait count extract aria attributes waittext performance visual".split(
    " ",
  ),
);
const commands = new Set([
  ...read,
  "table",
  "click",
  "fill",
  "type",
  "select",
  "check",
  "clear",
  "focus",
  "key",
  "dismiss",
  "resolve",
]);
const builtins = {
  report: [
    { cmd: "table", args: { target: "table", merged: true, dedupe: true } },
  ],
  overview: [
    { cmd: "state", args: { mode: "compact" } },
    { cmd: "performance" },
  ],
  search: [
    { cmd: "type", args: { target: "input[type=search]", text: "$query" } },
    {
      cmd: "click",
      args: { target: "text=搜索", after: "$result", fresh: true },
    },
    { cmd: "extract", args: { target: "$result" } },
  ],
};
const id = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
function site(origin) {
  const url = new URL(origin);
  if (url.origin !== origin || !/^https?:$/.test(url.protocol))
    throw Error("必须指定不含路径的业务站点 origin");
  return origin;
}
function template(plan) {
  const origin = site(plan.origin);
  const dir = path.join(
    home,
    "templates",
    createHash("sha256").update(origin).digest("hex"),
  );
  const names = () =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((n) => n.endsWith(".json"))
          .map((n) => n.slice(0, -5))
      : [];
  if (plan.action === "list")
    return { builtins: Object.keys(builtins), saved: names() };
  const name = plan.name;
  if (
    typeof name !== "string" ||
    !id.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)
  )
    throw Error("模板名只能用英文开头的短名称");
  const file = path.join(dir, name + ".json");
  if (plan.action === "save") {
    if (Object.hasOwn(builtins, name)) throw Error("不能替换内置模板");
    if (!Array.isArray(plan.steps) || !plan.steps.length)
      throw Error("缺少模板步骤");
    const data = JSON.stringify(plan.steps, (key, v) => {
      if (key === "cmd" && !commands.has(v))
        throw Error("模板包含不支持的动作");
      if (key === "value" && typeof v !== "string" && typeof v !== "boolean")
        throw Error("模板值请用变量");
      if (
        /^(authorization|doc|files|tabId|cookies?|token|password|secret|headers|vars|fields)$/i.test(
          key,
        )
      )
        throw Error("模板不能保存授权、身份或字段数据");
      if (
        ["value", "text"].includes(key) &&
        typeof v === "string" &&
        !/^\$[a-zA-Z][\w-]*$/.test(v)
      )
        throw Error("请将文本和输入值改为变量");
      return v;
    });
    if (Buffer.byteLength(data) > 65536) throw Error("模板超过64 KiB");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, data, { flag: "wx", mode: 0o600 });
    return { saved: name };
  }
  if (plan.action !== "get") throw Error("模板操作应为 list、get 或 save");
  return {
    name,
    origin,
    steps: Object.hasOwn(builtins, name)
      ? builtins[name]
      : JSON.parse(fs.readFileSync(file, "utf8")),
  };
}
function compile(plan) {
  site(plan.origin);
  const vars = plan.vars || {},
    out = [];
  let budget = 400;
  function expand(value, index, depth = 0) {
    if (depth > 12) throw Error("参数嵌套过深");
    if (typeof value === "string" && /^\$[a-zA-Z][\w-]*$/.test(value)) {
      const k = value.slice(1);
      if (k === "index") return String(index);
      if (
        !Object.hasOwn(vars, k) ||
        !["boolean", "number", "string"].includes(typeof vars[k])
      )
        throw Error("缺少标量变量 " + k);
      return vars[k];
    }
    if (Array.isArray(value))
      return value.map((v) => expand(v, index, depth + 1));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, expand(v, index, depth + 1)]),
      );
    return value;
  }
  function visit(steps, level = 0, i = 0, guards = []) {
    if (!Array.isArray(steps) || !steps.length || level > 5)
      throw Error("步骤为空或嵌套过深");
    for (const s of steps) {
      if (--budget < 0 || out.length >= 200) throw Error("展开后最多200步");
      if (s.repeat != null) {
        if (!Number.isInteger(s.repeat) || s.repeat < 1 || s.repeat > 50)
          throw Error("循环次数应为1至50");
        for (let j = 0; j < s.repeat; j++) visit(s.steps, level + 1, j, guards);
      } else if (s.if) {
        const branch = out.length;
        out.push({
          cmd: "count",
          args: { selector: expand(s.if, i) },
          guards,
          branch: true,
        });
        visit(s.then, level + 1, i, [...guards, [branch, true]]);
        if (s.else) visit(s.else, level + 1, i, [...guards, [branch, false]]);
      } else {
        if (!commands.has(s.cmd)) throw Error("流程包含不支持的命令");
        const args = expand(s.args || {}, i);
        if (
          [
            "newTab",
            "tabId",
            "frameId",
            "doc",
            "expectedOrigin",
            "deadline",
          ].some((k) => Object.hasOwn(args, k))
        )
          throw Error("流程不可切换页面或框架");
        if (args.authorization && (level || plan.name))
          throw Error("带授权的操作必须单独执行，不得放进循环、条件或模板");
        if (args.authorization && !args.after)
          throw Error("授权操作必须提供 after 核验");
        out.push({
          cmd: s.cmd,
          args,
          guards,
          retry: read.has(s.cmd) && s.retry === true,
          timeoutMs: s.timeoutMs,
        });
      }
    }
  }
  visit(plan.name ? template({ ...plan, action: "get" }).steps : plan.steps);
  return out;
}
const { report, recover } = require("./reports");
async function run(cmd, a, send) {
  const p = a.plan || {},
    issuedAt = a.issuedAt || Date.now();
  if (cmd === "template") return template(p);
  if (cmd === "parallel") {
    if (
      !Array.isArray(p.jobs) ||
      !p.jobs.length ||
      p.jobs.length > 4 ||
      new Set(p.jobs.map((j) => j.tabId)).size !== p.jobs.length
    )
      throw Error("需要1至4个不同标签");
    for (const j of p.jobs) {
      site(j.origin);
      if (
        !Number.isInteger(j.tabId) ||
        !["state", "find", "extract", "inspect", "verify", "wait"].includes(
          j.cmd,
        ) ||
        j.args?.newTab ||
        j.args?.frameId
      )
        throw Error("仅支持指定主页面并发读取");
    }
    return send("parallelRead", {
      issuedAt,
      jobs: p.jobs,
      timeoutMs: a.timeoutMs,
    });
  }
  if (cmd === "flow" && p.recoverExport)
    return recover(p.recoverExport, p.xlsx ? "xlsx" : "csv");
  if (!Number.isInteger(a.tabId) || !a.doc)
    throw Error("请先读取当前 tabId 和 doc");
  site(p.origin);
  const base = {
    issuedAt,
    tabId: a.tabId,
    doc: a.doc,
    expectedOrigin: p.origin,
    timeoutMs: a.timeoutMs,
  };
  if (cmd === "files") {
    if (!Array.isArray(p.items) || !p.items.length || p.items.length > 30)
      throw Error("文件任务应为1至30项");
    const done = [];
    for (const item of p.items) {
      try {
        let result;
        if (item.action === "save") {
          result = await send("download", {
            ...base,
            action: "save",
            url: item.url,
            filename: item.filename,
            complete: true,
          });
          if (
            result.state !== "complete" ||
            result.error ||
            (result.bytes !== item.bytes && item.bytes != null) ||
            (result.total > 0 && result.total !== result.bytes)
          )
            return { done, unverified: result, stoppedAt: done.length };
        } else if (item.action === "upload" && item.after) {
          result = await send("upload", {
            ...base,
            target: item.target,
            files: item.files,
            after: item.after,
            failure: item.failure,
            timeoutMs: item.timeoutMs || a.timeoutMs,
          });
        } else throw Error("仅支持 save 或带 after 的 upload");
        if (item.action === "upload" && !result.verified)
          throw Error("上传未核验，请检查当前插件版本");
        done.push(result);
      } catch (e) {
        return {
          done,
          stoppedAt: done.length,
          error: e.message,
          verifyBeforeRetry: true,
        };
      }
    }
    return { done };
  }
  const steps = compile(p);
  if (
    p.executionId != null &&
    (typeof p.executionId !== "string" ||
      !/^[a-zA-Z0-9_.-]{1,96}$/.test(p.executionId))
  )
    throw Error("执行编号无效");
  const executionKey = p.executionId
    ? createHash("sha256")
        .update(JSON.stringify([p.origin, p.executionId]))
        .digest("hex")
    : undefined;
  const wanted = new Set([
    "table",
    "extract",
    "count",
    "inspect",
    "resolve",
    "state",
    "visual",
    "performance",
    "aria",
    "attributes",
  ]);
  for (let i = 0; i < steps.length; i++)
    steps[i].keep = !!(
      wanted.has(steps[i].cmd) &&
      (!p.lastOnly ||
        i === steps.length - 1 ||
        (steps[i].cmd === "table" && (p.csv || p.xlsx)))
    );
  const result = await send("seq", {
    ...base,
    steps,
    resume: a.resume,
    flow: true,
    executionKey,
    verbose: !!p.verbose,
    timeoutMs: a.timeoutMs || 120000,
  });
  const output = [];
  for (const step of result.steps) {
    if (step.skipped) continue;
    if ((p.csv || p.xlsx) && step.cmd === "table")
      output.push(await report(step.data, p.xlsx ? "xlsx" : "csv"));
    else if (step.data !== undefined) output.push(step);
  }
  return {
    elapsed: result.elapsed,
    executionId: p.executionId,
    truncated: output.some((x) => x.truncated || x.data?.truncated),
    completed: result.steps.filter((x) => !x.skipped).length,
    skipped: result.steps.filter((x) => x.skipped).length,
    output,
  };
}
module.exports = { run, compile, template };
