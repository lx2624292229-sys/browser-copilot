"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const root = path.join(process.env.LOCALAPPDATA, "Browser-Co-Pilot", "2.2.0");
const extension = path.join(root, "extension");
const node = process.execPath;
const hash = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function install() {
  if (path.resolve(__dirname) === root) return;
  const files = [
    "skill-client.cjs",
    "client.js",
    "workflow.js",
    "reports.js",
    "升级说明.md",
    "工作流与任务中心.md",
    "lab.js",
    "lab-example.json",
    "vendor-check.js",
    "bridge.js",
    "local.js",
    "cop.js",
    "mcp.js",
    "install-eclipse.js",
    "agents.js",
    "SKILL.md",
    "测试与下载.md",
    "setup.js",
    "install.cmd",
    "check.cmd",
    "agent.cmd",
    "start-edge.cmd",
  ];
  const pairs = files.map((f) => [f, f]);
  for (const file of [
    "manifest.json",
    "icon16.png",
    "icon20.png",
    "icon24.png",
    "icon32.png",
    "icon48.png",
    "icon64.png",
    "icon128.png",
    "content.js",
    "capture.js",
    "background.js",
    "popup.html",
    "popup.js",
    "tools.js",
    "center.js",
    "record.html",
    "record.js",
  ])
    pairs.push(["extension-template/" + file, "extension/" + file]);
  fs.mkdirSync(extension, { recursive: true });
  // 只替换旧发行包中内容完全匹配的部署脚本，保留用户修改和配对数据。
  const legacy = new Map([
    [
      "setup.js",
      "32378b76a4a6624a33a2b6b349f8ce50b20c469d2ad7f54c13ba472b459590f6",
    ],
    [
      "start-edge.cmd",
      "81a52ef47ad96de8d121ad78843c6dae6228e73103942acc46a865bdae748349",
    ],
  ]);
  const previous = {
    "extension/popup.js":
      "775fc054def38a21affd1c8858cab53d76ff54b6e2b24baac75b7553ca1256ce",
    "client.js":
      "7c893422a47684fd1972c19cabe373b3472cadc8ca49ff6801518a35e0b9868f",
    "check.cmd":
      "df885650a7aa17e8d45703e4a0755f0dde0cc6187ba4dbdda9e09ac79317ec3e",
    "mcp.js":
      "4efdb10c24130beeadf8532ba133b606a77d2d70c25346817f1ad751bf1e752c",
    "agents.js":
      "1576406f5ae10f3caf3177d2c28a4a88a8f48418658ad9c14dd2d5274cb442fd",
    "extension/capture.js":
      "2abbabee00629239b869d98e8c2abf8dd3607c895bb9c2d3a4bc1ea5c33ab04b",
    "extension/manifest.json":
      "097469068e0146a94d60ea5179d8b378a83043b747d05792a76c558d4d8fc84c",
    "install-eclipse.js":
      "af3e916c40c5b987966b948cecf616b98930f5fd1b0b6b61113e1214d1ca5814",
    "skill-client.cjs":
      "cdcc45682ed12246c464b415df66b0f40a4a84f0d742541c84f78a4bb683c0c9",
    "SKILL.md":
      "d09906cc862fe203c952253bc1a4a379e86e36ccb849cb61e3e53e94b166692a",
    "setup.js":
      "0e9971a594a22e757e5f51df4b67b1a853fc99860581d4a3f0ef3fec3ec890b9",
    "bridge.js":
      "f4889ab60669b99917dc8c746c4c7081c945f44a0e4ffaa6847231b0af77a4da",
    "install.cmd":
      "bacfa34bb27f8e1dd7a2b73621b4f4362916ebd6af7f00842ed6a20fabd56cbb",
    "start-edge.cmd":
      "4e68b078cc8fb9ff271aa4b0099c15dcb07b44bcff39dbe1d3f8de4d7a3a46c3",
    "extension/popup.html":
      "71ec483c9bd83b4686f573cda18145fd1a1740dc7ef3ced45847acef9731e456",
    "local.js":
      "28f1b73eaa7b54305f8317c44cf87f62c6ee4941ce0f556d0bc9878be19fbabe",
    "extension/background.js":
      "c75661be4f7f14aad50d700461a9b9d5724e28b7860e509783f72b59f6857b7b",
    "cop.js":
      "8278d34d718eaeac3d3a54fd7c99e789fbe59c9a5bdaa0ad88be6e974cc64c5b",
    "agent.cmd":
      "2b671ed9e807bf6a419be05ac0d08be852d7e9377438765a6eb056e74bee4253",
    "extension/content.js":
      "34fa90736069a1ab5ef410b4ed147195d2304fc1ae9bcf2dafcacfc666e3bd49",
  };
  const release230 = {
    "agents.js":
      "142b3d5c940af065152942ff024a89915fc57140e0202bc0a9149d27b6af8dc3",
    "bridge.js":
      "f4889ab60669b99917dc8c746c4c7081c945f44a0e4ffaa6847231b0af77a4da",
    "client.js":
      "ded32a2be22add1d22a265ce98678370f63e532da246edf83fe89d3808474d46",
    "cop.js":
      "6f3ed19e3932d777942974d18cbe2da20e5986afeb28f73afdfa7fa66638aae4",
    "install-eclipse.js":
      "af3e916c40c5b987966b948cecf616b98930f5fd1b0b6b61113e1214d1ca5814",
    "lab.js":
      "283668cdc2e61a9582920bbc1c460d9b778a946ca7dc8d8084754b72eb13973c",
    "local.js":
      "28f1b73eaa7b54305f8317c44cf87f62c6ee4941ce0f556d0bc9878be19fbabe",
    "mcp.js":
      "d3eabbabfafdda4e6716a56053ce06710587e125441d23904a144eb856324037",
    "README.md":
      "b4bd930c3d77a4b7981a9141903c2430d58804cc27deaa58e4d84c967b0ad2ab",
    "setup.js":
      "bfd8723cb9cd09086bd51d8eff13733ec1c17f2ee9cba6ad8da7a8492d7fbe40",
    "skill-client.cjs":
      "7d5e735376ecf4437bac110730caf1f1a7fa4cc1e48dc1f3d4fcaf3274ad50f0",
    "SKILL.md":
      "02cb47fcd5b3e2d3dd3b0af86b42160d993e382877085d250ade47d1c7b9e35b",
    "Skill接入.md":
      "c6da8a94f2de9a770663ab9428ae8c2246f53356ed2d1093d6757994b3b60dd6",
    "test-agents.js":
      "a159bb3abb9a3b03fd65469706a6fcc927ce2dbc8392ca1b8ee804a5f0f559da",
    "test-bridge.js":
      "bf62f059d7c8551abde55693aa77d1afb3bb988e3dc208f855593efc2f2298ce",
    "test-browser.js":
      "49e83f0d72ece890d1968ffc281fcede16d4c2871bc32bc2be08807b393b2303",
    "test-lab.js":
      "bbb940df9e7adc2748982f7f78f5f892c36431cc7dfd535f5d39378cc198a820",
    "vendor-check.js":
      "a45a6f58ca7bf888db5e4f210b0e5620b6dd40852ff8b46bf33f9df584e7ede2",
    "使用说明.md":
      "ea44a4be89804901f1fd399b0b66e2685296b4b7aa0d156a01a57cdee3817e8d",
    "多Agent部署.md":
      "d59a92d355b5c4bb1085aaf72bfd8bcacb10869ac7547d6f92f44e66d67ffe2e",
    "测试与下载.md":
      "4ca2912733cde77570835b54fde0001e3d26b4be567977b6f1535c7fa28b0690",
    "给内网AI.md":
      "6753f1f2677c0764188e0a8e7ce9f3e70a77592965f57bb50edeba5942146fb2",
    "extension/background.js":
      "2615086b7e543ab744f358395ca4c6c7a1b5828646291ab43f95e00ea1584c4f",
    "extension/capture.js":
      "2abbabee00629239b869d98e8c2abf8dd3607c895bb9c2d3a4bc1ea5c33ab04b",
    "extension/content.js":
      "5ede49bb135a0dc3d7d9ef5f5847149d8bd3c64a14271c2596dd21689601cf7f",
    "extension/manifest.json":
      "12539615ecee9ad2a0370892b11a157a55e54279f3ca8965d04b7441c9db2073",
    "extension/popup.html":
      "6d7f39312c4cd6dfd499e5f7b9e14f3886da36b9b3940da1ccbd5d282a6e15aa",
    "extension/popup.js":
      "0d034d2c62c5519388ea59c76d9d60d08bd8d1f3caa9b0fc1ab1ca34c41df92c",
    "extension/record.html":
      "7c383e92e85f03cf173f9ce2691722d654bb218e4bd6ed9d94eecac4bdb8cd90",
    "extension/record.js":
      "26567fdc6ee8a441a9eea73d596f6adfcb24f6dd8e17bad25f80159bae77fc6b",
    "extension/tools.js":
      "331f9cd8f1441b79607c39591226eb4ab4bb39da15d620fb0aa5a4eb7c7c3246",
  };
  const release240 = {
    "agents.js":
      "d425b11e07d246182d1a0085bcf490d8af6cb7a1197946c08204baffd7735fab",
    "bridge.js":
      "f4889ab60669b99917dc8c746c4c7081c945f44a0e4ffaa6847231b0af77a4da",
    "client.js":
      "ded32a2be22add1d22a265ce98678370f63e532da246edf83fe89d3808474d46",
    "cop.js":
      "a06bd76eaed4b9a513d06e67a0eca3e2202bb51ae549b53b9de8fcd8b47bd43a",
    "install-eclipse.js":
      "af3e916c40c5b987966b948cecf616b98930f5fd1b0b6b61113e1214d1ca5814",
    "lab.js":
      "283668cdc2e61a9582920bbc1c460d9b778a946ca7dc8d8084754b72eb13973c",
    "local.js":
      "28f1b73eaa7b54305f8317c44cf87f62c6ee4941ce0f556d0bc9878be19fbabe",
    "mcp.js":
      "bd8f1aeb53786a4cb38b0ea45d6033ac046b752f85ce19824617c0806dbfa4f6",
    "README.md":
      "65430c3703aa934905fd11b17ede8afc121bd8a3b4f8e0f032c9dce71023120b",
    "setup.js":
      "1e49abb54bfb06050ebe83b68846dbe4ed0344ccb6cb3a4c8f937bd24b5f8cd2",
    "skill-client.cjs":
      "927ccc22e28f69bd4e0ab223d12d0bce79420ae06c97a0e9a4e6990aece714ab",
    "SKILL.md":
      "5dff08786685e85a2c2a8f282d0761c4d810045ef9327d5de74d97571cc445f7",
    "Skill接入.md":
      "b0487526727b7735289eccf0d9d2ad670ce01fd742e0467a23751ad1cf580cd8",
    "test-agents.js":
      "a159bb3abb9a3b03fd65469706a6fcc927ce2dbc8392ca1b8ee804a5f0f559da",
    "test-bridge.js":
      "bf62f059d7c8551abde55693aa77d1afb3bb988e3dc208f855593efc2f2298ce",
    "test-browser.js":
      "48bc89fd0f4812e20379f4735b7d041b75d06d509e3aa13918615750daac72e1",
    "test-lab.js":
      "bbb940df9e7adc2748982f7f78f5f892c36431cc7dfd535f5d39378cc198a820",
    "vendor-check.js":
      "a45a6f58ca7bf888db5e4f210b0e5620b6dd40852ff8b46bf33f9df584e7ede2",
    "使用说明.md":
      "e81d18d6007aadb282f675384740c13c4c9e83e175d7da6fe3cea1f13d7f1558",
    "多Agent部署.md":
      "4da04c445b2bedaca93b6f454cd2745de083eb29d6db94f9accfdc89ac8050ef",
    "测试与下载.md":
      "16f152e3fa01516c3b5b1d3020fd47a44f0328b82bf3bc79bfb1262163d5cfe0",
    "测速对照.md":
      "20bcc64783878ce2d833c8060fa705d7a11d9287088a4efcb522656ceff4a0c1",
    "给内网AI.md":
      "6207f085ae52b24447f8ade2e7da7aeffdd59b6f0d2cc171aa77f68f9e392b81",
    "extension/background.js":
      "0f89b55ee863bad604dffc0cba96702d381105552bb48565f8503362bdf5e1cc",
    "extension/capture.js":
      "2abbabee00629239b869d98e8c2abf8dd3607c895bb9c2d3a4bc1ea5c33ab04b",
    "extension/content.js":
      "3daa5a130b656548aa1a95c62747ced4cb9a71752c674c858203dec553748d99",
    "extension/manifest.json":
      "8f45d89138e5b27e61fdc2f5ffdf968e4937cb661017741f485fc6e811517580",
    "extension/popup.html":
      "dbd04a2a1a6c65e97d464deebe3257d12de236fbb5d81fcafd40f41ab9cb20c5",
    "extension/popup.js":
      "0d034d2c62c5519388ea59c76d9d60d08bd8d1f3caa9b0fc1ab1ca34c41df92c",
    "extension/record.html":
      "7c383e92e85f03cf173f9ce2691722d654bb218e4bd6ed9d94eecac4bdb8cd90",
    "extension/record.js":
      "26567fdc6ee8a441a9eea73d596f6adfcb24f6dd8e17bad25f80159bae77fc6b",
    "extension/tools.js":
      "4c81470b1115d5210a2f8b023f437b9df9b637a5fc380d9890b8423d64c8b5c5",
  };
  const release300 = {
    "agents.js":
      "10fad7a5c0ecdf605802cc6ce084096cc4ba2d301b1857a7d2a2eebf40fd9d39",
    "bridge.js":
      "f4889ab60669b99917dc8c746c4c7081c945f44a0e4ffaa6847231b0af77a4da",
    "client.js":
      "72a67183afc0e20afee5d73e5ddeb4b5c612542a13818e240806f46a2d2a8840",
    "cop.js":
      "5d92894c6cb3458a842ff03eac0589b392a547057dbd98a9b95b9cfd7d727e81",
    "icons.cjs":
      "1dc1d03dba9dccd88749c50f96c0a706a4f583d2d1551bc62065bfa44a8dd0f8",
    "install-eclipse.js":
      "af3e916c40c5b987966b948cecf616b98930f5fd1b0b6b61113e1214d1ca5814",
    "lab.js":
      "283668cdc2e61a9582920bbc1c460d9b778a946ca7dc8d8084754b72eb13973c",
    "local.js":
      "28f1b73eaa7b54305f8317c44cf87f62c6ee4941ce0f556d0bc9878be19fbabe",
    "mcp.js":
      "386f48e972b92fced70d7484a2cae7e3bf1fe1255bab56c66109c980c33157b7",
    "README.md":
      "f6846cc9189823aacc75f14b32f74d3e812fb233759dc7895ff5ed6e8bc3b9b4",
    "setup.js":
      "58c345f4e407c55571973ac17fdb5b40c4a513e8f008e6a91d2fcc95c11eb51d",
    "skill-client.cjs":
      "a4a7dea7473c91e36c4329ee77b3cda103ca845b750a05b750362a39a49ee1cc",
    "SKILL.md":
      "401bbb47e8d21c6bdfed2fa443e17ec8403e111ddca125354547097ec5aa8f27",
    "Skill接入.md":
      "91f35b553cc8d0a70fbac47762d6ad520e68fc7f2def5f92f6ac51893bcb2830",
    "test-agents.js":
      "a159bb3abb9a3b03fd65469706a6fcc927ce2dbc8392ca1b8ee804a5f0f559da",
    "test-bridge.js":
      "bf62f059d7c8551abde55693aa77d1afb3bb988e3dc208f855593efc2f2298ce",
    "test-browser.js":
      "062e34997280e5378364fb539e8050908599d4a94bba02ce6d773f4454eca989",
    "test-flow.js":
      "4e939b2b88022a989fd9c33b76be6b53ab949465d6414a111a7d84fe531f931b",
    "test-lab.js":
      "bbb940df9e7adc2748982f7f78f5f892c36431cc7dfd535f5d39378cc198a820",
    "vendor-check.js":
      "a45a6f58ca7bf888db5e4f210b0e5620b6dd40852ff8b46bf33f9df584e7ede2",
    "workflow.js":
      "db16306e02256602b9814f709927d3df5b74b531bae24babf80ad89bc351735b",
    "使用说明.md":
      "186d1f594628f7964085a7279fc1d07dfba603bde2ca1d11bb276cd636d8e43b",
    "多Agent部署.md":
      "25528d619f7389d7924120b60d8a8f3364d5ecdd0fad6d15c05efc3259b12f95",
    "工作流与任务中心.md":
      "cd6c240858e931c841bff79dc0ce54a0f0afdbd7cc9167e668e469c1463b2bd6",
    "测试与下载.md":
      "123c7c86eca80dc2957588e3e8d8696fa5c83c9a007ac9f10378d0f8b963279b",
    "测速对照.md":
      "ebaee4ded5c41050e97172d9504d61d026590daf6261e03777c5fbd4fed77180",
    "给内网AI.md":
      "becf24303ca9cc3cf3317ed69dc819e38a3abdfa1e17297745581bacfe5e93b1",
    "extension/background.js":
      "b7703d728f894cef02ba0ee23b17b1e928b3be44d6d5f62dc247fc6f3caa5f90",
    "extension/capture.js":
      "2abbabee00629239b869d98e8c2abf8dd3607c895bb9c2d3a4bc1ea5c33ab04b",
    "extension/center.js":
      "5dd08663ac9d3954cd643113dec544f68069f13dbac55ae9a48f6b9ed1c2d7b2",
    "extension/content.js":
      "8f101a4b287e23e682b088c95df1c11848b409b4c4b38aed0dc5064713817d93",
    "extension/manifest.json":
      "5f92834d1a7aee968826ecad6fb23b056e5e480ec81d1ccaac5a9827b69d4ce6",
    "extension/popup.html":
      "746779afe73986b09207e06a519e4952362419a647c6ed5174b2c370ea31d02d",
    "extension/popup.js":
      "aa01c631fa39bd22f58091fe22ecd9b382a74ef1a2ecb129865e47b34a473213",
    "extension/record.html":
      "7c383e92e85f03cf173f9ce2691722d654bb218e4bd6ed9d94eecac4bdb8cd90",
    "extension/record.js":
      "26567fdc6ee8a441a9eea73d596f6adfcb24f6dd8e17bad25f80159bae77fc6b",
    "extension/tools.js":
      "4884e98744b9e112b1ed3d5659594177c03394a7b1349593b29783a9d5a01c6b",
  };
  const upgrades = [];
  for (const [src, dst] of pairs) {
    const from = path.join(__dirname, src),
      to = path.join(root, dst);
    if (!fs.existsSync(to))
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    const old = hash(to);
    if (old !== hash(from)) {
      if (
        legacy.get(dst) !== old &&
        previous[dst] !== old &&
        release230[dst] !== old &&
        release240[dst] !== old &&
        release300[dst] !== old
      )
        throw Error("目标文件与发行包不同，保留现场：" + dst);
      upgrades.push({ from, to, old });
    }
  }
  const vendor = path.join(__dirname, "vendor");
  if (fs.existsSync(vendor)) {
    const verify = require("./vendor-check");
    verify(vendor);
    const target = path.join(root, "vendor");
    if (!fs.existsSync(target)) {
      const tmp = target + ".tmp-" + process.pid;
      fs.cpSync(vendor, tmp, { recursive: true });
      verify(tmp);
      fs.renameSync(tmp, target);
    }
    verify(target);
  } else if (!fs.existsSync(path.join(root, "vendor")))
    throw Error("缺少测试运行库，请使用离线包或按 README 准备 vendor");
  const { home, secret } = require("./local");
  fs.mkdirSync(path.join(home, "uploads"), { recursive: true });
  const connection = path.join(extension, "connection.json");
  const data = JSON.stringify({ key: secret("browser") });
  if (!fs.existsSync(connection))
    fs.writeFileSync(connection, data, { flag: "wx", mode: 0o600 });
  if (fs.readFileSync(connection, "utf8") !== data)
    throw Error("本机连接文件与用户不匹配");
  for (const { from, to, old } of upgrades) {
    if (hash(to) !== old) throw Error("部署脚本已变化，请重新检查");
    const tmp = to + ".upgrade-" + process.pid;
    fs.copyFileSync(from, tmp, fs.constants.COPYFILE_EXCL);
    fs.renameSync(tmp, to);
  }
}
function tools(check, upgrading = false) {
  const calls = [
    [
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "offline-check", version: "1" },
      },
    ],
    ["tools/list", {}],
  ];
  if (check)
    calls.push([
      "tools/call",
      { name: "browser_ping", arguments: { timeoutMs: 6000 } },
    ]);
  const input =
    calls
      .map(([method, params], id) =>
        JSON.stringify({ jsonrpc: "2.0", id: id + 1, method, params }),
      )
      .join("\n") + "\n";
  const lines = execFileSync(node, [path.join(root, "mcp.js")], {
    input,
    encoding: "utf8",
    windowsHide: true,
    timeout: 18000,
  })
    .trim()
    .split(/\r?\n/)
    .map((x) => JSON.parse(x).result);
  if (
    lines[0]?.serverInfo.version !== "3.1.0" ||
    ![
      "browser_flow",
      "browser_template",
      "browser_parallel",
      "browser_files",
      "browser_tasks",
      "browser_visual",
      "browser_resolve",
      "browser_dismiss",
      "browser_lab",
      "browser_trace",
      "browser_video",
      "browser_download",
      "browser_claim",
      "browser_release",
      "browser_leases",
      "browser_ping",
      "browser_open",
      "browser_navigate",
      "browser_extract",
      "browser_batch",
      "browser_state",
    ].every((name) => lines[1]?.tools.some((t) => t.name === name))
  )
    throw Error("MCP 工具检查失败");
  console.log("MCP_TOOLS=" + lines[1].tools.length);
  if (check) {
    if (!lines[2] || lines[2].isError)
      throw Error(
        "浏览器未连接，请确认 Edge 加载的是安装目录下的 extension 并已启用",
      );
    const ping = JSON.parse(lines[2].content[0].text);
    if (upgrading && ping.version !== "3.1.0") {
      console.log("EDGE_RELOAD_REQUIRED 请重新加载扩展后执行 check.cmd");
      return;
    }
    if (ping.version !== "3.1.0" || ping.paused)
      throw Error("请核对扩展版本及暂停状态");
    console.log("BROWSER_PING=3.1.0 READY");
  }
}
// 仅在安装时替换旧桥接。确认端口、进程、完整脚本路径和空闲状态，不关闭浏览器或 AI 客户端。
async function bridgeInfo(check) {
  const client = require(path.join(root, "client.js"));
  let info = await client.start();
  if (info.revision === 31) return info;
  if (check || info.running || info.pending)
    throw Error("原桥接版本未更新或有任务，待空闲后执行 install.cmd");
  const port = require(path.join(root, "local.js")).port;
  const ps = [
    '$ErrorActionPreference="Stop"',
    "$listeners=@(Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort ([int]$env:COP_UPGRADE_PORT))",
    'if($listeners.Count -ne 1){throw "Unexpected listener"}',
    '$proc=Get-CimInstance Win32_Process -Filter ("ProcessId="+$listeners[0].OwningProcess)',
    '$cmd=($proc.CommandLine -replace [char]34,"").Replace("/","\\")',
    'if($proc.Name -ne "node.exe" -or $cmd -ne ($proc.ExecutablePath+" "+$env:COP_UPGRADE_FILE)){throw "Unexpected process"}',
    "$proc.ProcessId",
  ].join("\n");
  const pid = Number(
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 18000,
        env: {
          ...process.env,
          COP_UPGRADE_PORT: String(port),
          COP_UPGRADE_FILE: path.join(root, "bridge.js"),
        },
      },
    ).trim(),
  );
  info = await client.start();
  if (info.revision === 31) return info;
  if (!Number.isSafeInteger(pid) || pid <= 0 || info.running || info.pending)
    throw Error("旧服务正在使用中，未停止");
  process.kill(pid);
  await new Promise((r) => setTimeout(r, 400));
  info = await client.start();
  if (info.revision !== 31) throw Error("旧版桥接尚未退出，请稍后重试");
  return info;
}
async function main() {
  if (
    process.platform !== "win32" ||
    Number(process.versions.node.split(".")[0]) < 20
  )
    throw Error("需要 Windows 和 Node.js 20 或以上");
  console.log("NODE=" + process.execPath + " " + process.version);
  const check = process.argv[2] === "--check";
  if (!check && process.argv[2] !== "--install")
    throw Error("请运行 install.cmd 或 check.cmd");
  if (!check) install();
  if (!fs.existsSync(path.join(root, "setup.js")))
    throw Error("请先执行 install.cmd");
  if (path.resolve(__dirname).toLowerCase() !== root.toLowerCase()) {
    execFileSync(node, [path.join(root, "setup.js"), process.argv[2]], {
      windowsHide: true,
      stdio: "inherit",
    });
    return;
  }
  console.log("EDGE_EXTENSION=" + extension);
  const info = await bridgeInfo(check);
  if (!check) tools(false);
  execFileSync(
    node,
    [path.join(root, "install-eclipse.js"), check ? "--check" : "--install"],
    { windowsHide: true, stdio: "inherit" },
  );
  execFileSync(
    node,
    [path.join(root, "agents.js"), check ? "--check" : "--install"],
    { windowsHide: true, stdio: "inherit" },
  );
  require("./vendor-check")(path.join(root, "vendor"));
  if (check || info.extension === "connected") tools(true, !check);
  else
    console.log(
      "CONFIGURED_WAITING_FOR_EDGE 请在日常 Edge 的 edge://extensions/ 加载以上目录，随后运行 check.cmd",
    );
}
main().catch((e) => {
  console.error("FAILED", e.message);
  process.exitCode = 1;
});
