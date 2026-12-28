"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const home =
  process.env.COP_HOME ||
  path.join(require("node:os").homedir(), ".browser-copilot");
const port = Number(process.env.COP_PORT || 30007);
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
function secret(role) {
  const file = path.join(home, role + ".key");
  if (!fs.existsSync(file)) {
    try {
      fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const key = fs.readFileSync(file, "utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("配对文件异常");
  return key;
}
module.exports = { home, port, secret };
