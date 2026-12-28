"use strict";
// 只在全新、未登录的测试上下文运行。所有 HTTP(S) 请求由内存中的测试路由处理。
const path = require("node:path"),
  fs = require("node:fs"),
  { home } = require("./local");
const origin = "https://fixture.invalid";
function edge() {
  const file = [
    process.env["ProgramFiles(x86)"],
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA,
  ]
    .filter(Boolean)
    .map((p) => path.join(p, "Microsoft/Edge/Application/msedge.exe"))
    .find((p) => fs.existsSync(p));
  if (!file) throw Error("未找到 Edge");
  return file;
}
function runtime() {
  const vendor = path.join(__dirname, "vendor");
  if (fs.existsSync(path.join(vendor, "playwright-core"))) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = vendor;
    return require(path.join(vendor, "playwright-core"));
  }
  return require(process.env.COP_PLAYWRIGHT || "playwright-core");
}
function dataMap(v = {}) {
  if (
    !v ||
    Array.isArray(v) ||
    typeof v !== "object" ||
    Object.entries(v).some(([k, t]) => typeof t !== "string" || !k)
  )
    throw Error("测试存储需使用字符串键值对");
  return v;
}
async function runLab(plan) {
  if (
    !plan ||
    typeof plan !== "object" ||
    Array.isArray(plan) ||
    plan.url ||
    plan.tabId != null ||
    plan.storageState ||
    plan.userDataDir
  )
    throw Error("测试仅接受内存页面和模拟数据，不能接入真实站点或用户目录");
  if (Buffer.byteLength(JSON.stringify(plan)) > 2000000)
    throw Error("测试定义超过 2 MB");
  const steps = plan.steps || [];
  if (!Array.isArray(steps) || steps.length > 100)
    throw Error("最多 100 个测试步骤");
  const base = path.join(home, "artifacts");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, "lab-"));
  const file = (n) => path.join(dir, n);
  const { chromium } = runtime();
  const browser = await chromium.launch({
    executablePath: edge(),
    headless: true,
    chromiumSandbox: true,
    timeout: 15000,
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-background-networking",
      "--disable-quic",
    ],
    proxy: { server: "http://127.0.0.1:1" },
  });
  const timer = setTimeout(() => void browser.close(), 60000);
  const requests = [],
    results = [],
    errors = [],
    consoleLog = [];
  let context;
  try {
    const viewport = plan.viewport || { width: 1280, height: 720 };
    if (
      ![viewport.width, viewport.height].every(
        (n) => Number.isInteger(n) && n >= 240 && n <= 2560,
      )
    )
      throw Error("视口尺寸应为 240 到 2560");
    context = await browser.newContext({
      viewport,
      locale: plan.locale || "zh-CN",
      timezoneId: plan.timezone || "Asia/Shanghai",
      colorScheme: plan.dark ? "dark" : "light",
      isMobile: !!plan.mobile,
      hasTouch: !!plan.mobile,
      serviceWorkers: "block",
      acceptDownloads: false,
      recordHar: plan.har
        ? { path: file("requests.har"), content: "omit" }
        : undefined,
      recordVideo: plan.video ? { dir, size: viewport } : undefined,
    });
    context.setDefaultTimeout(5000);
    const fixtures = plan.mock || [];
    if (!Array.isArray(fixtures) || fixtures.length > 100)
      throw Error("mock 必须为不超过 100 项的数组");
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.route("**/*", async (route) => {
      const request = route.request(),
        u = new URL(request.url()),
        method = request.method();
      if (u.origin !== origin) return route.abort("blockedbyclient");
      if (request.isNavigationRequest() && u.pathname === "/") {
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          headers: {
            "Content-Security-Policy":
              "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'",
          },
          body: String(
            plan.html || "<!doctype html><title>本地测试</title><body></body>",
          ),
        });
      }
      const m = fixtures.find(
        (x) =>
          x.path === u.pathname + u.search &&
          String(x.method || "GET").toUpperCase() === method,
      );
      if (requests.length < 500)
        requests.push({
          path: u.pathname,
          method,
          status: m ? m.status || 200 : 404,
        });
      if (!m) return route.fulfill({ status: 404, body: "未提供模拟响应" });
      if (m.delayMs)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(5000, Math.max(0, m.delayMs))),
        );
      if (m.abort) return route.abort("failed");
      return route.fulfill({
        status: m.status || 200,
        contentType: m.contentType || "application/json",
        body:
          typeof m.body === "string" ? m.body : JSON.stringify(m.body ?? {}),
      });
    });
    const seed = plan.seed || {};
    await context.addCookies(
      Object.entries(dataMap(seed.cookies)).map(([name, value]) => ({
        name,
        value,
        url: origin,
      })),
    );
    await context.addInitScript(
      ({ local, session }) => {
        for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
        for (const [k, v] of Object.entries(session))
          sessionStorage.setItem(k, v);
      },
      { local: dataMap(seed.local), session: dataMap(seed.session) },
    );
    if (plan.trace)
      await context.tracing.start({
        screenshots: true,
        snapshots: true,
        sources: false,
      });
    const page = await context.newPage();
    context.on("page", (p) => {
      if (p !== page) void p.close();
    });
    page.on("pageerror", (e) => {
      if (errors.length < 50) errors.push(e.message.slice(0, 500));
    });
    page.on("console", (m) => {
      if (consoleLog.length < 50) consoleLog.push(m.text().slice(0, 300));
    });
    page.on("dialog", (d) => void d.dismiss());
    await page.goto(origin + "/");
    for (const [i, s] of steps.entries()) {
      const loc = s.selector ? page.locator(s.selector) : null;
      let value = true;
      switch (s.cmd) {
        case "js":
          if (typeof s.code !== "string") throw Error("需要 code 表达式");
          value = await page.evaluate(s.code);
          break;
        case "storage":
          value = await page.evaluate(() => ({
            local: { ...localStorage },
            session: { ...sessionStorage },
          }));
          value.cookies = Object.fromEntries(
            (await context.cookies(origin)).map((c) => [c.name, c.value]),
          );
          break;
        case "click":
          await loc.click();
          break;
        case "dblclick":
          await loc.dblclick();
          break;
        case "hover":
          await loc.hover();
          break;
        case "fill":
          await loc.fill(s.value);
          break;
        case "check":
          await loc.setChecked(s.checked !== false);
          break;
        case "press":
          await loc.press(s.key);
          break;
        case "select":
          value = await loc.selectOption(s.value);
          break;
        case "drag":
          await loc.dragTo(page.locator(s.to));
          break;
        case "wait":
          await loc.waitFor({ state: s.state || "visible" });
          break;
        case "text":
          value = await loc.innerText();
          break;
        case "count":
          value = await loc.count();
          break;
        case "aria":
          value = await (loc || page.locator("body")).ariaSnapshot();
          break;
        case "shot":
          value = file(i + ".png");
          if (loc) await loc.screenshot({ path: value });
          else await page.screenshot({ path: value, fullPage: true });
          break;
        case "pdf":
          value = file(i + ".pdf");
          await page.pdf({ path: value, format: "A4", printBackground: true });
          break;
        case "offline":
          await context.setOffline(!!s.enabled);
          break;
        case "reload":
          await page.reload();
          break;
        default:
          throw Error("未知测试步骤 " + (i + 1));
      }
      if (
        Object.hasOwn(s, "expect") &&
        !require("node:util").isDeepStrictEqual(value, s.expect)
      )
        throw Error("第 " + (i + 1) + " 步断言失败");
      results.push({ cmd: s.cmd, value });
      if (JSON.stringify(results).length > 500000) throw Error("测试输出过大");
    }
    if (plan.trace) await context.tracing.stop({ path: file("trace.zip") });
    await context.close();
    context = null;
    return {
      dir,
      files: fs.readdirSync(dir),
      results,
      requests,
      errors,
      consoleLog,
    };
  } catch (e) {
    if (plan.trace && context)
      await context.tracing.stop({ path: file("trace.zip") }).catch(() => {});
    throw Error(e.message.slice(0, 350) + "；测试目录 " + dir);
  } finally {
    clearTimeout(timer);
    if (context) await context.close().catch(() => {});
    await browser.close();
  }
}
module.exports = { runLab };
