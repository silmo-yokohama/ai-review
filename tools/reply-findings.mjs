// 仕様: README.md#作業する-ai-の道具
// AI レビューの指摘のコメントに返信し、そのスレッドを畳む（docs/handling-findings.md の 5 と 6）。
// 返信は JSON のファイルで渡す: [{"comment": 指摘のコメントの番号, "body": "返信の文"}, ...]
// 返信は済んで畳むのだけが失敗したときは、--only-resolve で畳むのだけをやり直す（返信が 2 つにならないように）。
// 使い方: node tools/reply-findings.mjs --pr 番号 --file 返信.json [--no-resolve | --only-resolve] [--footer-file 文.md] [--repo owner/name]

import { parse, runIfMain } from "./lib/cli.mjs";
import {
  commentId,
  prNumber,
  resolveRepo,
  ToolError,
  withFooter,
} from "./lib/github.mjs";
import { resolveThread } from "./lib/threads.mjs";

const USAGE =
  "node tools/reply-findings.mjs --pr 番号 --file 返信.json [--no-resolve | --only-resolve] [--footer-file 文.md] [--repo owner/name]";

/** 返信のファイルを読み、形を確かめる */
export function readReplies(text) {
  let items;
  try {
    items = JSON.parse(text);
  } catch (error) {
    throw new ToolError(
      `返信のファイルが JSON として読めない: ${error.message}`,
    );
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ToolError("返信のファイルは、1 件以上の並びにする");
  }
  return items.map((item, index) => {
    const where = `${index + 1} 番目の返信`;
    if (typeof item?.body !== "string" || item.body.trim() === "") {
      throw new ToolError(`${where}に body（返信の文）がない`);
    }
    return {
      comment: commentId(item.comment, `${where}の comment`),
      body: item.body,
    };
  });
}

export function main(argv, deps) {
  const args = parse(
    argv,
    {
      repo: { type: "string" },
      pr: { type: "string" },
      file: { type: "string" },
      "no-resolve": { type: "boolean", default: false },
      "only-resolve": { type: "boolean", default: false },
      "footer-file": { type: "string" },
    },
    USAGE,
  );
  const repo = resolveRepo(args.repo, deps.readOrigin);
  // 書くコメントの後ろに足す文（署名など）。--- で始まる文も渡せるよう、ファイルで受け取る
  const footer = args["footer-file"]
    ? deps.readFile(args["footer-file"])
    : undefined;
  const number = prNumber(args.pr);
  if (!args.file) {
    throw new ToolError(`--file を付ける\n使い方: ${USAGE}`);
  }
  if (args["no-resolve"] && args["only-resolve"]) {
    throw new ToolError("--no-resolve と --only-resolve は一緒に使えない");
  }
  const replies = readReplies(deps.readFile(args.file));
  const failures = [];
  for (const reply of replies) {
    let replied = false;
    try {
      if (!args["only-resolve"]) {
        deps.api(
          "POST",
          `repos/${repo}/pulls/${number}/comments/${reply.comment}/replies`,
          { body: withFooter(reply.body, footer) },
        );
        replied = true;
      }
      if (!args["no-resolve"]) {
        resolveThread(deps.api, repo, number, reply.comment);
      }
      deps.write(`✓ ${reply.comment}\n`);
    } catch (error) {
      failures.push(
        replied
          ? `${reply.comment}（返信は済み。--only-resolve で畳む）`
          : `${reply.comment}`,
      );
      deps.write(`✗ ${reply.comment}: ${error.message}\n`);
    }
  }
  if (failures.length > 0) {
    deps.write(`できなかったもの: ${failures.join("、")}\n`);
    return 1;
  }
  return 0;
}

runIfMain(import.meta.url, main);
