(() => {
  if (globalThis.copilotV2) return;
  const doc = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  const all = (selector, root = document) =>
    String(selector)
      .split(/\s*>>>\s*/)
      .reduce(
        (roots, css, index) =>
          roots.flatMap((el) =>
            Array.from(
              (index ? el.shadowRoot : el)?.querySelectorAll(css) ?? [],
            ),
          ),
        [root],
      );
  const scrub = (value) =>
    String(value || "").replace(
      /(bearer\s+|(?:token|passw(?:or)?d|cookie|secret|api[_-]?key|authorization|密码|验证码)["']?\s*[:=：]\s*["']?)[^\s,;]+/gi,
      "$1***",
    );
  const compact = (s, n = 90) =>
    scrub(s).trim().replace(/\s+/g, " ").slice(0, n);
  const safeUrl = () => location.origin + location.pathname;
  const sensitive = (el) =>
    el.type === "password" ||
    /passw|secret|token|otp|one-time-code|验证码|密码|密钥|cardnumber|cc-number/i.test(
      [
        el.name,
        el.id,
        el.placeholder,
        el.labels?.[0]?.innerText,
        el.autocomplete,
        el.getAttribute("aria-label"),
      ].join(" "),
    );
  const visible = (el) =>
    el.isConnected &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === "visible";
  const label = (el) =>
    compact(
      el.getAttribute("aria-label") ||
        el.labels?.[0]?.innerText ||
        el.placeholder ||
        el.innerText ||
        el.title,
    );
  const key = (el) =>
    JSON.stringify([
      el.tagName,
      el.type,
      el.id,
      el.name,
      label(el),
      el.getAttribute("href"),
      el.closest("tr,[role=row]")?.innerText?.slice(0, 240),
    ]);
  const controls =
    "a[href],button,input,textarea,select,[contenteditable=true],[onclick],summary,[role=button],[role=link],[role=checkbox],[role=combobox],[role=option],[role=tab]";
  const ids = new WeakMap(),
    refs = new Map(),
    previous = new Map();
  let next = 0,
    stopped = false,
    recording = false,
    busy = false;
  function takeover(event) {
    if (!event.isTrusted || !busy || recording) return;
    stopped = true;
    chrome.runtime.sendMessage({ takeover: true }).catch(() => {});
  }
  for (const type of ["pointerdown", "keydown", "wheel"])
    document.addEventListener(type, takeover, true);
  function remember(el) {
    if (!ids.has(el) || refs.get(ids.get(el))?.key !== key(el)) {
      refs.delete(ids.get(el));
      ids.set(el, ++next);
    }
    const i = ids.get(el);
    refs.set(i, { el, key: key(el) });
    if (refs.size > 4000) refs.delete(refs.keys().next().value);
    return i;
  }
  // 缓存文档内已唯一匹配的简单 ID。变更后清空，每次仍核验可见性及控件身份。
  const cachedIds = new Map();
  const changes = new MutationObserver(() => cachedIds.clear());
  let observing = false;
  function locate(target, root = document) {
    const s = String(target ?? "").trim();
    if (!s) throw Error("缺少目标");
    if (/^\d+$/.test(s)) {
      const ref = refs.get(Number(s));
      if (
        !ref ||
        !visible(ref.el) ||
        key(ref.el) !== ref.key ||
        (root !== document && !root.contains(ref.el))
      )
        throw Error("编号已失效，请重新读取 state");
      return ref.el;
    }
    const cacheable = root === document && /^#[a-zA-Z_][a-zA-Z0-9_-]*$/.test(s);
    if (cacheable) {
      if (!observing) {
        changes.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["id", "class", "style", "hidden"],
        });
        observing = true;
      }
      if (changes.takeRecords().length) cachedIds.clear();
      const cached = cachedIds.get(s);
      if (
        cached &&
        visible(cached.el) &&
        cached.el.matches(s) &&
        key(cached.el) === cached.key
      )
        return cached.el;
    }
    let list;
    const match = /^(text|label|role)=(.+)$/.exec(s);
    if (match)
      list = all(controls, root).filter((el) =>
        match[1] === "role"
          ? (el.getAttribute("role") || el.localName) === match[2]
          : label(el) === match[2],
      );
    else list = all(s, root);
    list = list.filter(visible);
    if (list.length !== 1)
      throw Error(list.length ? "目标不唯一，请缩小范围" : "未找到可见目标");
    if (cacheable && document.querySelectorAll(s).length === 1) {
      if (cachedIds.size >= 128)
        cachedIds.delete(cachedIds.keys().next().value);
      cachedIds.set(s, { el: list[0], key: key(list[0]) });
    }
    return list[0];
  }
  const cellText = (el, full) =>
    full ? scrub(el.innerText) : compact(el.innerText, 500);
  function grid(table, max, full = false) {
    const result = [],
      spans = [];
    let total = 0;
    for (const row of table.querySelectorAll("tr,[role=row]")) {
      if (!visible(row)) continue;
      if (result.length >= max) break;
      const line = [];
      for (let j = 0; j < spans.length; j++)
        if (spans[j]?.left > 0) {
          line[j] = spans[j].value;
          spans[j].left--;
        }
      let col = 0;
      for (const cell of row.children) {
        if (!visible(cell)) continue;
        while (line[col] !== undefined) col++;
        const w = Number(
            cell.getAttribute("aria-colspan") || cell.colSpan || 1,
          ),
          h = Number(cell.getAttribute("aria-rowspan") || cell.rowSpan || 1);
        if (
          !Number.isInteger(w) ||
          !Number.isInteger(h) ||
          w < 1 ||
          h < 1 ||
          col + w > 512
        )
          throw Error("合并单元格跨度异常");
        const value = cellText(cell, full);
        for (let j = 0; j < w; j++, col++) {
          line[col] = value;
          spans[col] = { left: h - 1, value };
        }
      }
      total += line.length;
      if (total > 50000) throw Error("表格过大，请分批读取");
      result.push(line);
    }
    return result;
  }
  function rowsOf(table, max, full = false) {
    const rows = [];
    for (const tr of table.querySelectorAll("tr,[role=row]")) {
      if (rows.length >= max) break;
      if (visible(tr))
        rows.push(Array.from(tr.children, (td) => cellText(td, full)));
    }
    return rows;
  }
  function snapshot(a) {
    const root = a.scope ? locate(a.scope) : document.body;
    if (!root) throw Error("页面尚未就绪");
    const elements = [],
      tables = [];
    const mode = a.mode || "full";
    for (const [i, ref] of refs)
      if (!ref.el.isConnected || !visible(ref.el)) refs.delete(i);
    const max = Math.min(1000, Math.max(1, a.maxElements || 300));
    let truncated = false;
    if (!["tables", "errors"].includes(mode)) {
      for (const el of root.querySelectorAll(
        mode === "forms"
          ? "input,select,textarea,[role=combobox],[contenteditable=true]"
          : controls,
      )) {
        if (!visible(el)) continue;
        if (
          mode === "compact" &&
          (sensitive(el) ||
            (!a.scope && el.closest("nav,footer,[role=navigation]")))
        )
          continue;
        if (a.visible || mode === "visible") {
          const rect = el.getBoundingClientRect();
          if (
            rect.bottom < 0 ||
            rect.top > innerHeight ||
            rect.left > innerWidth ||
            rect.right < 0
          )
            continue;
        }
        if (elements.length >= max) {
          truncated = true;
          break;
        }
        if (mode === "compact") {
          elements.push([
            remember(el),
            el.getAttribute("role") || el.type || el.localName,
            label(el),
            ...(el.disabled ? ["disabled"] : []),
          ]);
          continue;
        }
        const item = { i: remember(el), tag: el.localName, label: label(el) };
        if (el.disabled) item.disabled = true;
        if (el.type) item.type = el.type;
        if (
          !sensitive(el) &&
          mode !== "brief" &&
          el.value &&
          el.type !== "file"
        )
          item.value = compact(el.value, 60);
        if (el.matches("input[type=checkbox],input[type=radio]"))
          item.checked = el.checked;
        if (el.options && mode !== "brief")
          item.options = Array.from(el.options)
            .slice(0, 30)
            .map((o) => o.text);
        elements.push(item);
      }
    }
    if (["tables", "full", "diff"].includes(mode)) {
      for (const table of (root.matches("table,[role=grid]")
        ? [root]
        : all("table,[role=grid]", root)
      )
        .filter(visible)
        .slice(0, 3))
        tables.push(rowsOf(table, Math.min(200, a.maxTableRows || 15)));
    }
    const result = {
      doc,
      url: safeUrl(),
      title: document.title,
      elements,
      tables,
      truncated,
    };
    if (mode === "errors")
      result.errors = all(
        "[role=alert],:invalid,[aria-invalid=true],.el-form-item__error,.ant-form-item-explain-error,.el-message--error,.ant-message-error",
        root,
      )
        .filter(visible)
        .slice(0, 40)
        .map((el) =>
          compact(el.validationMessage || el.innerText || label(el)),
        );
    if (mode === "full" || mode === "diff")
      result.text = scrub(root.innerText).slice(
        0,
        Math.min(8000, a.maxText ?? 2000),
      );
    if (mode === "full" || mode === "diff") {
      const scope = JSON.stringify([
        a.scope,
        max,
        a.maxTableRows,
        a.maxText,
        a.visible,
      ]);
      const last = previous.get(scope);
      previous.set(scope, structuredClone(result));
      if (previous.size > 10) previous.delete(previous.keys().next().value);
      if (mode === "diff" && last) {
        const old = new Map(last.elements.map((e) => [e.i, JSON.stringify(e)]));
        result.elements = elements.filter(
          (e) => old.get(e.i) !== JSON.stringify(e),
        );
        const currentIds = new Set(elements.map((e) => e.i));
        result.removed = last.elements
          .filter((e) => !currentIds.has(e.i))
          .map((e) => e.i);
        if (last.text === result.text) delete result.text;
        if (JSON.stringify(last.tables) === JSON.stringify(tables))
          delete result.tables;
        result.delta = true;
      }
    }
    return result;
  }
  let deadline = Infinity;
  function check() {
    if (Date.now() >= deadline) throw Error("命令截止时间已过");
    if (stopped) throw Error("任务已停止");
  }
  function until(test, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const end = Date.now() + Math.max(1, Math.min(timeout, 120000));
      let timer;
      const observer = new MutationObserver(run);
      function finish(fn, value) {
        clearTimeout(timer);
        observer.disconnect();
        fn(value);
      }
      function run() {
        clearTimeout(timer);
        try {
          check();
          const value = test();
          if (value) return finish(resolve, value);
          if (Date.now() >= end) throw Error("页面条件等待超时");
          timer = setTimeout(run, Math.min(150, end - Date.now()));
        } catch (e) {
          finish(reject, e);
        }
      }
      observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      run();
    });
  }
  function condition(a) {
    if (!a.selector) throw Error("缺少等待选择器");
    const items = all(a.selector).filter(visible);
    if (a.hidden) return !items.length;
    return items.some(
      (el) =>
        (!a.enabled || !el.matches(":disabled,[aria-disabled=true]")) &&
        (a.text === undefined || (el.innerText || "").includes(a.text)) &&
        (a.value === undefined || (!sensitive(el) && el.value === a.value)),
    );
  }
  function editable(el) {
    if (el.matches(":disabled,[aria-disabled=true]") || el.closest("[inert]"))
      throw Error("目标不可用");
    return el;
  }
  const highRisk =
    /提交|删除|付款|支付|转账|发送|审批|发布|确认|保存|清空|下单|购买|授权|submit|delete|send|purchase|remove|pay now|checkout/i;
  const searchButton =
    /^(查询|搜索|搜一下|百度一下|查找|检索|筛选|search|find|filter)$/i;
  function requireScope(el, a, action, name) {
    const scope = a?.authorization;
    if (!scope && confirm("浏览器副驾驶请求执行：" + name)) return;
    if (!scope) throw Error("用户已取消");
    const container = el.closest("tr,[role=row],li,form,[role=dialog]");
    if (
      !container ||
      a.doc !== doc ||
      !a.target ||
      scope.action !== action ||
      scope.target !== a.target ||
      scope.label !== name ||
      !name ||
      !el.isConnected ||
      typeof scope.object !== "string" ||
      !scope.object.trim() ||
      !container.innerText.split(/\s+/).includes(scope.object.trim()) ||
      name === scope.object.trim()
    )
      throw Error("授权与当前页面、动作或业务对象不匹配，已停止");
  }
  function guardEnter(el, a) {
    check();
    const submit = el.form?.querySelector(
      "button:not([type]),button[type=submit],input[type=submit]",
    );
    const name = submit && (label(submit) || submit.value);
    if (
      (submit &&
        (!searchButton.test(name) ||
          highRisk.test([submit.title, submit.value].join(" ")))) ||
      highRisk.test(label(el))
    )
      requireScope(submit || el, a, "enter", name || label(el));
  }
  function guard(el, hint = "", a) {
    check();
    const owner = editable(
      el.closest("button,a,input,[role=button],[onclick]") || el,
    );
    const name = label(owner) || owner.value;
    if (
      (owner.type === "submit" && owner.form && !searchButton.test(name)) ||
      highRisk.test(
        [
          name,
          owner.title,
          owner.value,
          searchButton.test(name) ? "" : hint,
        ].join(" "),
      )
    )
      requireScope(owner, a, "click", name);
    check();
    if (!visible(el)) throw Error("目标已不可见");
  }
  function clickSafe(el, hint, a) {
    guard(el, hint, a);
    el.scrollIntoView({ block: "nearest" });
    el.click();
  }
  function notify(el) {
    for (const type of ["input", "change"])
      el.dispatchEvent(new Event(type, { bubbles: true }));
  }
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function selectPath(el, values) {
    clickSafe(el);
    for (const value of values) {
      const option = await until(() => {
        const allOptions = all(
          ".el-cascader-node,.ant-cascader-menu-item,[role=option]",
        ).filter((o) => visible(o) && compact(o.innerText) === String(value));
        if (allOptions.length > 1) throw Error("级联选项不唯一");
        return allOptions[0];
      }, 4000);
      clickSafe(option);
    }
  }
  async function write(el, value, kind) {
    editable(el);
    if (sensitive(el)) throw Error("请在浏览器手动填写敏感字段");
    if (
      (kind === "select" || Array.isArray(value)) &&
      !el.matches(
        "select,input,[role=combobox],[aria-haspopup],.el-select,.ant-select,.el-cascader,.ant-cascader",
      )
    )
      throw Error("目标不是下拉控件");
    if (Array.isArray(value)) return selectPath(el, value);
    el.focus();
    const text = String(value);
    if (el.localName === "select") {
      const opts = Array.from(el.options).filter(
        (o) => !o.disabled && (o.value === text || o.text.trim() === text),
      );
      if (opts.length !== 1) throw Error("选项缺失或不唯一");
      el.value = opts[0].value;
      notify(el);
      if (el.value !== opts[0].value) throw Error("选项回读失败");
    } else if (el.matches("input[type=checkbox],input[type=radio]")) {
      if (!/^(true|false|1|0)$/.test(text)) throw Error("请指定布尔值");
      const checked = text === "true" || text === "1";
      if (el.checked !== checked) clickSafe(el);
      if (el.checked !== checked) throw Error("勾选失败");
    } else if (
      kind === "select" ||
      el.matches("[role=combobox],.el-select,.ant-select")
    ) {
      clickSafe(el);
      const option = await until(() => {
        const options = all(
          "[role=option],.el-select-dropdown__item,.ant-select-item-option,.el-cascader-node,.ant-cascader-menu-item",
        ).filter((o) => visible(o) && compact(o.innerText) === text);
        if (options.length > 1) throw Error("下拉选项不唯一");
        return options[0];
      }, 4000);
      clickSafe(option);
    } else if (el.isContentEditable) {
      el.textContent = text;
      notify(el);
    } else {
      if (
        el.readOnly &&
        el.matches("input") &&
        el.closest(".ant-picker,.el-date-editor")
      ) {
        clickSafe(el);
        const date = await until(
          () =>
            all(".ant-picker-cell[title],.el-date-table [aria-label]").find(
              (o) =>
                visible(o) &&
                (o.title === text || o.getAttribute("aria-label") === text),
            ),
          4000,
        );
        clickSafe(date);
        await until(() => el.value === text, 3000);
        return;
      }
      if (
        !el.matches("input,textarea") ||
        el.readOnly ||
        /^(file|hidden|submit|button|reset|image)$/.test(el.type)
      )
        throw Error("字段不可编辑");
      const proto =
        el.localName === "textarea"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
      notify(el);
      if (el.value !== text) throw Error("输入值校验失败");
    }
  }
  function enter(el, a) {
    guardEnter(el, a);
    check();
    el.focus();
    for (const type of ["keydown", "keypress", "keyup"])
      el.dispatchEvent(
        new KeyboardEvent(type, {
          key: "Enter",
          code: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
  }
  // 翻页时只观察表格容器，连续变化合并为一次快照。显式 ready 和 pageKey 可用于异步业务页。
  async function tablePages(a) {
    const result = [],
      seen = new Set(),
      uniq = new Set(),
      warnings = [];
    const limit = Math.min(a.rows ?? 20000, 20000),
      max = Math.min(a.pages ?? 1, 100);
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      !Number.isInteger(max) ||
      max < 1
    )
      throw Error("行数与页数应为正整数");
    const table = () => locate(a.target || "table");
    const scroller = a.scroller && locate(a.scroller);
    let count = 0,
      duplicates = 0;
    const ready = () =>
      !table().matches("[aria-busy=true]") &&
      !table().querySelector(
        "[aria-busy=true],.loading,.skeleton,[role=progressbar]",
      ) &&
      (!a.ready ||
        condition(
          typeof a.ready === "string" ? { selector: a.ready } : a.ready,
        ));
    function read() {
      const rows = (a.merged ? grid : rowsOf)(table(), limit + 1, true);
      const key = a.pageKey ? locate(a.pageKey).innerText : "";
      return { rows, key, signature: JSON.stringify(rows) };
    }
    async function settled(prev) {
      const end = Date.now() + (a.timeoutMs || 10000);
      let dirty = Date.now(),
        lastScan = 0,
        lastNode,
        observer = new MutationObserver(() => {
          dirty = Date.now();
        });
      // DOM 重建时等新表格出现后再绑定监听。
      try {
        while (Date.now() < end) {
          check();
          await pause(45);
          if (Date.now() - dirty < 120) continue;
          let snap;
          try {
            if (!ready()) continue;
            const node = table();
            if (
              lastNode === node &&
              lastScan > dirty &&
              Date.now() - lastScan < 450
            )
              continue;
            if (lastNode !== node) {
              observer.disconnect();
              observer.observe(node, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true,
                attributeFilter: ["aria-busy", "class"],
              });
              lastNode = node;
            }
            lastScan = Date.now();
            snap = read();
          } catch (e) {
            if (/未找到可见/.test(e.message)) continue;
            throw e;
          }
          if (a.pageKey && snap.key === prev.key) continue;
          if (
            !snap.rows.length ||
            snap.signature === prev.signature ||
            /^(加载中|请稍候|loading)[.。…\s]*$/i.test(
              snap.rows.at(-1)?.join("").trim() || "",
            )
          )
            continue;
          return snap;
        }
        throw Error("分页等待超时，未确认新数据");
      } finally {
        observer.disconnect();
      }
    }
    await until(ready, a.timeoutMs);
    let snapshot = read();
    for (let index = 0; index < max; index++) {
      check();
      const { rows, signature } = snapshot;
      if (seen.has(signature)) throw Error("分页重复，已停止");
      seen.add(signature);
      if (rows.length > limit) {
        warnings.push("第" + (index + 1) + "页超过行数上限");
        rows.length = limit;
      }
      const kept = a.dedupe
        ? rows.filter((r) => {
            const k = JSON.stringify(r);
            if (uniq.has(k)) {
              duplicates++;
              return false;
            }
            uniq.add(k);
            return true;
          })
        : rows;
      count += kept.length;
      if (count > 20000) throw Error("跨页结果超过两万行，请拆分采集");
      result.push(kept);
      const hasNext = scroller
        ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1
        : a.next &&
          all(a.next).some(
            (n) =>
              visible(n) &&
              !n.matches(
                ":disabled,[aria-disabled=true],.disabled,.is-disabled",
              ),
          );
      if (!hasNext) break;
      if (index + 1 === max) {
        warnings.push("达到页数上限，仍有后续页");
        break;
      }
      if (scroller) scroller.scrollBy(0, scroller.clientHeight);
      else clickSafe(locate(a.next));
      snapshot = await settled(snapshot);
    }
    return {
      pages: result,
      rows: count,
      unique: a.dedupe ? uniq.size : undefined,
      duplicates,
      truncated: !!warnings.length,
      warnings,
    };
  }
  function record(event) {
    if (!event.isTrusted || !recording) return;
    const el = event.target.closest(controls);
    if (!el || sensitive(el) || el.type === "file" || el.isContentEditable)
      return;
    const change = event.type === "change";
    if (!change && el.matches("input,textarea,select")) return;
    const target = el.id
      ? "#" + CSS.escape(el.id)
      : el.name
        ? el.localName + "[name=" + CSS.escape(el.name) + "]"
        : "label=" + label(el);
    try {
      if (locate(target) !== el) return;
    } catch {
      return;
    }
    const args = { target };
    if (
      change &&
      el.matches("input,textarea") &&
      !el.matches("[type=checkbox],[type=radio]")
    ) {
      args.text = el.value;
    }
    if (change && args.text === undefined)
      args.value = el.matches("[type=checkbox],[type=radio]")
        ? el.checked
        : el.value;
    chrome.runtime
      .sendMessage({
        record: true,
        step: {
          cmd: change
            ? el.localName === "select"
              ? "select"
              : "type"
            : "click",
          args,
        },
      })
      .catch(() => {});
  }
  for (const event of ["click", "change"])
    document.addEventListener(event, record, true);
  async function run(cmd, a) {
    if (cmd === "cancel") {
      stopped = true;
      recording = false;
      busy = false;
      return;
    }
    if (cmd === "busy") {
      busy = a.busy;
      stopped = false;
      return true;
    }
    deadline = a.deadline || Infinity;
    if (!busy) stopped = false;
    check();
    if (a.doc && doc !== a.doc) throw Error("页面已经导航，请重新读取");
    if (cmd === "record") {
      recording = a.action === "start";
      return { recording };
    }
    if (cmd === "documentCheck") return true;
    if (cmd === "find" || cmd === "extract") {
      const search = cmd === "find";
      const root = a.scope ? locate(a.scope) : document;
      const q = String(a.query || "")
        .toLowerCase()
        .trim();
      if (search ? !q : !a.target) throw Error("缺少查询条件");
      const limit = Math.max(1, Math.min(200, Number(a.limit) || 30));
      const items = [];
      for (const el of all(search ? controls : a.target, root)) {
        if (!visible(el) || sensitive(el)) continue;
        const text = search
          ? label(el)
          : compact(el.innerText || label(el), 500);
        if (search && !text.toLowerCase().includes(q)) continue;
        if (items.length >= limit) return { items, truncated: true, doc };
        const item = { tag: el.localName, text };
        if (search) item.i = remember(el);
        if (el.localName === "a" && /^https?:/.test(el.protocol))
          item.url = el.origin + el.pathname;
        items.push(item);
      }
      return { items, truncated: false, doc };
    }
    if (cmd === "resolve") {
      if (
        !Array.isArray(a.candidates) ||
        !a.candidates.length ||
        a.candidates.length > 8 ||
        !a.label
      )
        throw Error("请提供精确标签和1至8个备选定位");
      const found = new Set();
      const root = a.scope ? locate(a.scope) : document;
      if (
        a.object &&
        (!a.scope || !root.innerText.split(/\s+/).includes(a.object))
      )
        throw Error("目标业务对象不匹配");
      if (
        a.writing &&
        root !== document &&
        root.matches("tr,li,[role=row]") &&
        !a.object
      )
        throw Error("行内写操作需绑定业务对象");
      for (const selector of a.candidates) {
        if (typeof selector !== "string" || selector.length > 300)
          throw Error("定位无效");
        try {
          const el = locate(selector, root);
          if (!sensitive(el) && label(el) === a.label) found.add(el);
        } catch (e) {
          if (!/未找到|已失效/.test(e.message)) throw e;
        }
      }
      if (!found.size && (!a.writing || (a.scope && a.object))) {
        for (const el of all(controls, root).filter(visible))
          if (!sensitive(el) && label(el) === a.label) found.add(el);
      }
      if (found.size !== 1) throw Error("目标不存在或不唯一，请缩小范围");
      const el = [...found][0];
      if (
        a.writing &&
        el.closest("tr,li,[role=row]") &&
        (!a.object || !a.scope || el.closest("tr,li,[role=row]") !== root)
      )
        throw Error("行内操作必须锁定对应行及业务对象");
      return {
        doc,
        target: String(remember(el)),
        label: label(el),
        tag: el.localName,
      };
    }
    if (cmd === "visual") {
      const root = a.scope ? locate(a.scope) : document,
        boxes = [];
      for (const el of all(controls + ",canvas,svg,img", root)) {
        if (boxes.length >= Math.min(150, a.limit || 60)) break;
        if (!visible(el) || sensitive(el)) continue;
        const r = el.getBoundingClientRect();
        if (
          r.right <= 0 ||
          r.bottom <= 0 ||
          r.left >= innerWidth ||
          r.top >= innerHeight
        )
          continue;
        const x = Math.floor(
            (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2,
          ),
          y = Math.floor(
            (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2,
          );
        const hit = document.elementFromPoint(x, y);
        boxes.push([
          remember(el),
          el.localName,
          label(el),
          ...[r.x, r.y, r.width, r.height].map(Math.round),
          hit === el || el.contains(hit),
        ]);
      }
      return {
        doc,
        viewport: [innerWidth, innerHeight, devicePixelRatio],
        boxes,
      };
    }
    if (cmd === "dismiss") {
      if (!a.doc) throw Error("请先读取当前页面 doc");
      const dialog = locate(a.scope);
      if (
        !dialog.matches(
          "dialog,[role=dialog], [role=banner],.toast,.notice,.guide,.advertisement",
        ) ||
        dialog.querySelector("form,input,textarea,[contenteditable]") ||
        highRisk.test(dialog.innerText) ||
        /验证码|登录|认证|隐私|同意|授权|权限|安全|captcha|consent|permission|login|sign in|authentication/i.test(
          dialog.innerText,
        )
      )
        throw Error("仅允许关闭普通提示");
      const el = locate(a.target, dialog);
      if (
        !dialog.contains(el) ||
        !el.matches("button,[role=button]") ||
        el.closest("form,a") ||
        !/^(关闭|稍后再说|跳过引导|不再提示|×|close|dismiss)$/i.test(label(el))
      )
        throw Error("不是普通关闭按钮");
      clickSafe(el);
      await until(() => !visible(dialog), a.timeoutMs);
      return { closed: true };
    }
    if (cmd === "inspect") {
      const el = locate(a.target);
      const { x, y, width, height } = el.getBoundingClientRect();
      return {
        doc,
        tag: el.localName,
        label: sensitive(el) ? "敏感字段" : label(el),
        disabled: el.matches(":disabled,[aria-disabled=true]"),
        checked: el.checked,
        rect: { x, y, width, height },
        options:
          el.options && !sensitive(el)
            ? Array.from(el.options)
                .slice(0, 60)
                .map((o) => compact(o.text))
            : undefined,
      };
    }
    if (cmd === "count") {
      if (!a.selector) throw Error("缺少 CSS");
      return { count: all(a.selector).filter(visible).length };
    }
    if (cmd === "waiturl" || cmd === "waittext") {
      if (cmd === "waittext" && !a.text) throw Error("缺少文本");
      await until(
        () =>
          cmd === "waiturl"
            ? location.pathname === a.path
            : condition({ selector: a.selector || "body", text: a.text }),
        a.timeoutMs,
      );
      return { matched: true };
    }
    if (cmd === "attributes") {
      const e = locate(a.target),
        out = {};
      for (const name of [
        "role",
        "type",
        "title",
        "aria-label",
        "aria-disabled",
        "aria-expanded",
        "aria-selected",
        "aria-checked",
        "aria-required",
        "placeholder",
        "readonly",
        "disabled",
        "required",
        "tabindex",
        "alt",
        "lang",
      ])
        if (e.hasAttribute(name)) out[name] = compact(e.getAttribute(name));
      return { attributes: out };
    }
    if (cmd === "aria")
      return {
        items: all(controls, a.scope ? locate(a.scope) : document)
          .filter(visible)
          .slice(0, Math.max(1, Math.min(500, a.limit || 100)))
          .map((e) => ({
            role: e.getAttribute("role") || e.localName,
            name: sensitive(e) ? "敏感字段" : label(e),
            expanded: e.getAttribute("aria-expanded"),
            checked: e.checked,
            disabled: e.disabled,
          })),
      };
    if (cmd === "state") return snapshot(a);
    if (cmd === "table") return tablePages(a);
    if (cmd === "storage")
      return {
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
      };
    if (cmd === "wait" || cmd === "verify") {
      await until(() => condition(a), cmd === "verify" ? 1 : a.timeoutMs);
      return { matched: true };
    }
    if (cmd === "scroll") {
      const root = a.target ? locate(a.target) : window;
      if (a.deltaY != null) root.scrollBy(0, a.deltaY);
      else root.scrollTo(a.x || 0, a.y || 0);
      return { scrolled: true };
    }
    check();
    const expected =
      typeof a.after === "string" ? { selector: a.after } : a.after;
    const fingerprint = () =>
      JSON.stringify(
        all(expected.selector)
          .filter(visible)
          .map((el) => [
            el.innerText,
            sensitive(el) ? null : el.value,
            el.getAttribute("data-status"),
          ]),
      );
    const fresh =
      expected &&
      (a.fresh ||
        cmd === "upload" ||
        a.authorization ||
        (cmd === "click" && condition(expected)));
    const before = fresh ? fingerprint() : null;
    if (
      a.failure &&
      condition(
        typeof a.failure === "string" ? { selector: a.failure } : a.failure,
      )
    )
      throw Error("页面存在业务错误，先核对");
    const verifyAfter = async () => {
      let changedAt = 0,
        last;
      await until(() => {
        if (
          a.failure &&
          condition(
            typeof a.failure === "string" ? { selector: a.failure } : a.failure,
          )
        )
          throw Error("页面报告业务失败，已停止");
        if (!condition(expected)) {
          changedAt = 0;
          return false;
        }
        if (!fresh) return true;
        const now = fingerprint();
        if (
          now === before ||
          /^(加载中|请稍候|loading)[.。…\s]*$/i.test(
            all(expected.selector)
              .filter(visible)
              .map((el) => el.innerText)
              .join("")
              .trim(),
          )
        ) {
          changedAt = 0;
          return false;
        }
        if (now !== last || !changedAt) {
          last = now;
          changedAt = Date.now();
        }
        return Date.now() - changedAt >= 75;
      }, a.timeoutMs);
    };
    if (cmd === "fill") {
      const entries = Object.entries(a.fields || {});
      if (!entries.length) throw Error("缺少字段");
      const fields = entries.map(([target, value]) => [
        editable(locate(target)),
        value,
      ]);
      if (fields.some(([el]) => sensitive(el)))
        throw Error("请在浏览器手动填写敏感字段");
      for (const [el, value] of fields) {
        check();
        if (!el.isConnected) throw Error("字段已变化，请重新读取");
        await write(el, value);
      }
      if (a.enter) enter(fields.at(-1)[0], { ...a, target: entries.at(-1)[0] });
      if (a.after) await verifyAfter();
      return { filled: fields.length };
    }
    let target;
    if (cmd === "upload" && !/^\d+$/.test(a.target)) {
      const matches = all(a.target);
      if (matches.length !== 1 || !matches[0].matches("input[type=file]"))
        throw Error("请指定唯一文件输入控件");
      target = matches[0];
    } else target = locate(a.target);
    const el = editable(target);
    if (a.locator?.scope) {
      const owner = locate(a.locator.scope);
      if (
        !owner.contains(el) ||
        (a.locator.object &&
          !owner.innerText.split(/\s+/).includes(a.locator.object))
      )
        throw Error("目标已变化，已停止");
    }
    if (cmd === "focus") {
      el.focus();
      if (!el.matches(":focus")) throw Error("聚焦失败");
    } else if (cmd === "check" || cmd === "clear") {
      if (
        cmd === "check" &&
        (!el.matches("input[type=checkbox],input[type=radio]") ||
          typeof a.value !== "boolean")
      )
        throw Error("请指定可勾选控件与布尔值");
      if (
        cmd === "clear" &&
        !el.matches(
          "input:not([type=checkbox],[type=radio]),textarea,[contenteditable=true]",
        )
      )
        throw Error("仅支持文本输入");
      await write(el, cmd === "clear" ? "" : String(a.value), "type");
    } else if (cmd === "dblclick" || cmd === "contextmenu") {
      guard(el);
      if (cmd === "dblclick") {
        el.click();
        check();
        if (!visible(el)) throw Error("目标已改变");
        el.click();
      }
      el.dispatchEvent(
        new MouseEvent(cmd, {
          button: cmd === "dblclick" ? 0 : 2,
          bubbles: true,
          cancelable: true,
          composed: true,
          detail: cmd === "dblclick" ? 2 : 1,
        }),
      );
    } else if (cmd === "hover") {
      el.scrollIntoView({ block: "nearest" });
      const r = el.getBoundingClientRect();
      for (const t of [
        "pointerover",
        "pointerenter",
        "mouseover",
        "mouseenter",
        "mousemove",
      ]) {
        const EventClass = t.startsWith("pointer") ? PointerEvent : MouseEvent;
        el.dispatchEvent(
          new EventClass(t, {
            bubbles: !t.endsWith("enter"),
            composed: true,
            clientX: r.x + r.width / 2,
            clientY: r.y + r.height / 2,
          }),
        );
      }
    } else if (cmd === "key") {
      if (
        sensitive(el) ||
        ![
          "Enter",
          "Escape",
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
        ].includes(a.key)
      )
        throw Error("敏感控件或不支持的按键");
      if (a.key === "Enter") guardEnter(el, a);
      check();
      el.focus();
      for (const t of ["keydown", "keyup"])
        el.dispatchEvent(
          new KeyboardEvent(t, {
            key: a.key,
            code: a.key,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
    } else if (cmd === "drag") {
      const to = editable(locate(a.to));
      guard(el);
      guard(to);
      const dataTransfer = new DataTransfer();
      const emit = (node, t) =>
        node.dispatchEvent(
          new DragEvent(t, {
            dataTransfer,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      if (!emit(el, "dragstart")) throw Error("网页拒绝拖放");
      try {
        emit(to, "dragenter");
        if (emit(to, "dragover")) throw Error("网页不接受拖放");
        check();
        emit(to, "drop");
      } finally {
        emit(el, "dragend");
      }
    } else if (cmd === "click") {
      clickSafe(el, a.target, a);
    } else if (cmd === "type" || cmd === "select") {
      await write(el, a.text ?? a.value ?? "", cmd);
      if (a.enter) enter(el, a);
    } else if (cmd === "upload") {
      if (
        el.type !== "file" ||
        !a.files?.length ||
        (!el.multiple && a.files.length > 1)
      )
        throw Error("上传控件或文件数量不匹配");
      if (
        !confirm(
          "浏览器副驾驶请求将以下文件交给当前网页，网页可能立即上传：\n" +
            a.files.map((f) => f.name).join("、"),
        )
      )
        throw Error("用户已取消");
      check();
      const dt = new DataTransfer();
      for (const f of a.files)
        dt.items.add(
          new File(
            [Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))],
            f.name,
            { type: f.type },
          ),
        );
      el.files = dt.files;
      notify(el);
      if (a.after) await verifyAfter();
      return { files: dt.files.length, verified: !!a.after };
    } else throw Error("未知页面命令");
    if (a.after) await verifyAfter();
    else if (a.waitMs != null)
      await pause(Math.min(30000, Math.max(0, a.waitMs)));
    // 同步动作无需固定睡眠，异步组件通过 after 或 wait 等待。
    return { executed: true, verified: !!a.after };
  }

  globalThis.copilotV2 = run;
})();
