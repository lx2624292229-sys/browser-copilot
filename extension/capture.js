// 仅在授权页按需启用。主世界只留脱敏诊断摘要，不接收任何浏览器控制命令。
function diagnostics(action, kind, filter, limit, clear, since) {
  const name = "__browserCopilotDiagnosticsV2";
  let state = window[name];
  if (action === "off") {
    state?.restore();
    return { enabled: false };
  }
  if (!state) {
    const original = [],
      records = { net: [], console: [], dialogs: [] };
    let cursor = 0;
    const mask = (s) =>
      String(s)
        .slice(0, 500)
        .replace(
          /(bearer\s+|(?:token|password|cookie|secret|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s,;]+/gi,
          "$1***",
        );
    function add(type, data) {
      const rows = records[type];
      rows.push({ ...data, i: ++cursor, t: Date.now() });
      if (rows.length > 200) rows.shift();
    }
    function hook(obj, key, wrapper) {
      const old = obj[key];
      const fn = wrapper(old);
      obj[key] = fn;
      original.push(() => {
        if (obj[key] === fn) obj[key] = old;
      });
    }
    function track(method, url) {
      const start = Date.now();
      let safe = "";
      try {
        const u = new URL(url, location.href);
        safe = u.origin + u.pathname;
      } catch {}
      return (status) =>
        add("net", { url: mask(safe), method, status, ms: Date.now() - start });
    }
    hook(
      window,
      "fetch",
      (old) =>
        function (input, init) {
          const done = track(
            init?.method || input?.method || "GET",
            input?.url || input,
          );
          const result = old.apply(this, arguments);
          result.then(
            (r) => done(r.status),
            () => done(0),
          );
          return result;
        },
    );
    const requests = new WeakMap();
    hook(
      XMLHttpRequest.prototype,
      "open",
      (old) =>
        function (method, url) {
          requests.set(this, [method, url]);
          return old.apply(this, arguments);
        },
    );
    hook(
      XMLHttpRequest.prototype,
      "send",
      (old) =>
        function () {
          if (requests.has(this)) {
            const done = track(...requests.get(this));
            this.addEventListener("loadend", () => done(this.status), {
              once: true,
            });
          }
          return old.apply(this, arguments);
        },
    );
    for (const level of ["warn", "error", "info", "log", "debug"])
      hook(
        console,
        level,
        (old) =>
          function (...args) {
            add("console", {
              level,
              text: mask(
                args
                  .map((x) => (typeof x === "object" ? "[对象]" : String(x)))
                  .join(" "),
              ),
            });
            return old.apply(this, args);
          },
      );
    for (const kind of ["alert", "confirm", "prompt"])
      hook(
        window,
        kind,
        (old) =>
          function (message) {
            add("dialogs", { kind, msg: mask(message) });
            return old.apply(this, arguments);
          },
      );
    state = {
      records,
      restore() {
        for (const restore of original.reverse()) restore();
        delete window[name];
      },
    };
    window[name] = state;
  }
  const rows = state.records[kind] || [];
  const entries = rows
    .filter(
      (row) =>
        row.i > since &&
        (!filter || String(row.url || row.text || row.msg).includes(filter)),
    )
    .slice(-limit);
  if (clear) rows.length = 0;
  return {
    enabled: true,
    cleared: clear,
    count: entries.length,
    entries: clear ? [] : entries,
  };
}
