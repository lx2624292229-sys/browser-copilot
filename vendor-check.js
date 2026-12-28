"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
function digest(root) {
  const hash = crypto.createHash("sha256");
  function list(dir) {
    for (const name of fs.readdirSync(path.join(root, dir)).sort()) {
      const rel = dir ? dir + "/" + name : name;
      const file = path.join(root, rel),
        stat = fs.lstatSync(file);
      if (stat.isDirectory()) list(rel);
      else if (stat.isFile()) {
        hash.update(rel + "\0" + stat.size + "\0");
        hash.update(fs.readFileSync(file));
      } else throw Error("运行库含意外链接");
    }
  }
  list("");
  return hash.digest("hex");
}
function verify(root) {
  if (
    digest(root) !==
    "6cc5561c6b5302a10885b2996e73bbc4381545cb74fdaa3fae482b3cd75281f5"
  )
    throw Error("测试运行库校验失败，请使用原始离线包");
}
module.exports = verify;
if (require.main === module) {
  const dir = path.join(__dirname, "vendor");
  console.log(digest(dir));
  verify(dir);
}
