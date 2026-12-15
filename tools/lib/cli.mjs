// 仕様: README.md#作業する-ai-の道具
// 道具の入り口で使う部品。引数を読み、エラーを分かる文にして終わる。

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { ghApi, ToolError } from "./github.mjs";

/** 道具が外とやりとりする口。テストでは偽物を渡す */
export function defaultDeps() {
  return {
    api: ghApi,
    write: (text) => process.stdout.write(text),
    readFile: (path) =>
      path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8"),
  };
}

/**
 * 引数を読む。知らない引数はエラーにする（書き間違いで条件を外さないため）。
 * @param {string[]} argv
 * @param {Record<string, {type: "string" | "boolean"}>} options
 * @param {string} usage
 */
export function parse(argv, options, usage) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: false }).values;
  } catch (error) {
    throw new ToolError(`${error.message}\n使い方: ${usage}`);
  }
}

/** 道具を、コマンドとして動かす。ファイルが直接動かされたときだけ動く */
export function runIfMain(metaUrl, main) {
  if (metaUrl !== pathToFileURL(process.argv[1] ?? "").href) {
    return;
  }
  try {
    const code = main(process.argv.slice(2), defaultDeps());
    process.exitCode = typeof code === "number" ? code : 0;
  } catch (error) {
    const message =
      error instanceof ToolError
        ? error.message
        : `思わぬエラー: ${error?.stack ?? error}`;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
