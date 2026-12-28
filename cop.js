"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { send } = require("./client");
const { home } = require("./local");
const boolean = new Set([
  "clear",
  "complete",
  "merged",
  "fresh",
  "dedupe",
  "enter",
  "hidden",
  "enabled",
  "new-tab",
  "brief",
  "diff",
  "tables",
  "forms",
  "visible",
  "errors",
  "resume",
  "json",
]);
function parse(argv) {
  const a = {},
    pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (!argv[i].startsWith("--")) {
      pos.push(argv[i]);
      continue;
    }
    const name = argv[i].slice(2);
    if (boolean.has(name)) {
      a[name] = true;
      continue;
    }
    if (i + 1 === argv.length) throw Error("缺少参数 " + name);
    a[name] = argv[++i];
  }
  for (const [flag, key] of Object.entries({
    tab: "tabId",
    frame: "frameId",
    max: "maxElements",
    rows: "rows",
    timeout: "timeoutMs",
    wait: "waitMs",
    limit: "limit",
    pages: "pages",
    dy: "deltaY",
    x: "x",
    y: "y",
    since: "since",
    id: "id",
  })) {
    if (a[flag] === undefined) continue;
    const n = Number(a[flag]);
    if (!Number.isFinite(n)) throw Error("数字参数无效 " + flag);
    delete a[flag];
    a[key] = n;
  }
  if (a["new-tab"]) a.newTab = true;
  for (const mode of ["brief", "forms", "tables", "visible", "errors", "diff"])
    if (a[mode]) a.mode = mode;
  if (a.authorization) a.authorization = read(a.authorization);
  return { a, pos };
}
function read(value) {
  const data = fs.existsSync(value) ? fs.readFileSync(value, "utf8") : value;
  return JSON.parse(data.replace(/^\uFEFF/, ""));
}
function csv(pages) {
  return (
    "\uFEFF" +
    pages
      .flat()
      .map((row) =>
        row
          .map((cell) => {
            const value = /^\s*[=+@-]/.test(cell) ? "'" + cell : cell;
            return '"' + value.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
async function main([cmd, ...argv]) {
  if (!cmd || cmd === "help")
    return console.log(
      "flow template parallel files tasks visual resolve dismiss lab trace video download performance attributes focus clear check dblclick contextmenu count aria waiturl waittext status ping leases claim release tabs tab open navigate close zoom hover key drag find extract inspect frames state click type select fill wait verify scroll seq record table upload downloads capture net console dialogs cookies storage shot stats history",
    );
  const { a, pos } = parse(argv);

  if (
    ["click", "type", "select", "upload", "table"].includes(cmd) &&
    pos.length
  )
    a.target = pos[0];
  if (["hover", "key", "drag", "inspect", "extract"].includes(cmd))
    a.target = pos[0];
  if (["lab", "flow", "template", "parallel", "files"].includes(cmd))
    a.plan = read(pos[0]);
  if (cmd === "resolve") Object.assign(a, read(pos[0]));
  if (cmd === "dismiss") a.target = pos[0];
  if (["trace", "video", "download"].includes(cmd)) a.action = pos[0];
  if (cmd === "download" && pos[1]) a.url = pos[1];
  if (
    [
      "clear",
      "focus",
      "check",
      "attributes",
      "dblclick",
      "contextmenu",
    ].includes(cmd)
  )
    a.target = pos[0];
  if (cmd === "check") {
    if (!["true", "false"].includes(pos[1])) throw Error("请传 true 或 false");
    a.value = pos[1] === "true";
  }
  if (cmd === "count") a.selector = pos[0];
  if (cmd === "waiturl") a.path = pos[0];
  if (cmd === "waittext") a.text = pos[0];
  if (cmd === "find") a.query = pos[0];
  if (cmd === "key") a.key = pos[1];
  if (cmd === "drag") a.to = pos[1];
  if (cmd === "zoom") a.factor = Number(pos[0]);
  if (cmd === "open") a.url = pos[0];
  if (cmd === "navigate") {
    a.action = pos[0];
    a.url = pos[1];
  }
  if (["claim", "release"].includes(cmd) && pos[0]) a.tabId = Number(pos[0]);
  if (cmd === "eval") a.code = pos[0];
  if (cmd === "type") a.text = pos.slice(1).join(" ");
  if (cmd === "select") a.value = pos.length > 2 ? pos.slice(1) : pos[1];
  if (cmd === "upload") a.files = pos.slice(1);
  if (cmd === "fill") a.fields = read(pos[0]);
  if (cmd === "seq") {
    const plan = read(pos[0]);
    a.steps = Array.isArray(plan) ? plan : plan.steps;
    if (plan.frameOrigin) a.expectedFrameOrigin = plan.frameOrigin;
    if (plan.origin) a.expectedOrigin = plan.origin;
    if (plan.frameId != null) a.frameId ??= plan.frameId;
  }
  if (cmd === "tab" && pos[0]) a.tabId = a.id = Number(pos[0]);
  if (cmd === "wait" || cmd === "verify") a.selector = pos[0];
  if (cmd === "record" || cmd === "capture") a.action = pos[0];
  const output = a.out;
  delete a.out;
  const result = await send(cmd, a);
  if (output || cmd === "shot") {
    const file = path.resolve(
      output ||
        path.join(__dirname, "screenshots", "shot-" + Date.now() + ".png"),
    );
    const data =
      cmd === "shot"
        ? Buffer.from(result.dataUrl.split(",")[1], "base64")
        : cmd === "table" && /\.csv$/i.test(file)
          ? csv(result.pages)
          : JSON.stringify(result, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data, { mode: 0o600 });
    console.log("已保存 " + file);
    return;
  }
  if (cmd === "state" && !a.json) {
    console.log(
      result.title,
      result.url,
      "tab=" + result.tabId,
      "frame=" + result.frameId,
      "doc=" + result.doc,
    );
    for (const item of result.elements)
      console.log(
        "[" + item.i + "]",
        item.tag,
        item.label,
        JSON.stringify({
          ...item,
          i: undefined,
          label: undefined,
          tag: undefined,
        }),
      );
    const { title, url, doc, tabId, frameId, elements, ...rest } = result;
    console.log(JSON.stringify(rest));
    return;
  }
  console.log(JSON.stringify(result));
}
main(process.argv.slice(2)).catch((e) => {
  console.error("[失败]", e.message);
  process.exitCode = 1;
});
