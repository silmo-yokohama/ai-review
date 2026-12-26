// 仕様: README.md#作業する-ai-の道具
// PR の今の状態を見る: 最新の AI レビュー、自動の検査、畳んでいない指摘、SilMo さんの OK、マージの条件。何も書き込まない。
// 使い方: node tools/pr-status.mjs --pr 番号 [--json] [--repo owner/name]

import { parse, runIfMain } from "./lib/cli.mjs";
import { prNumber, resolveRepo } from "./lib/github.mjs";
import { evaluate, formatConditions } from "./lib/pr.mjs";
import { listThreads } from "./lib/threads.mjs";

const USAGE = "node tools/pr-status.mjs --pr 番号 [--json] [--repo owner/name]";

export function main(argv, deps) {
  const args = parse(
    argv,
    {
      repo: { type: "string" },
      pr: { type: "string" },
      json: { type: "boolean", default: false },
    },
    USAGE,
  );
  const repo = resolveRepo(args.repo, deps.readOrigin);
  const number = prNumber(args.pr);
  const result = evaluate(deps.api, repo, number);
  const open = listThreads(deps.api, repo, number).filter(
    (thread) => !thread.resolved,
  );
  const summary = {
    number,
    title: result.pr.title,
    url: result.pr.html_url,
    head: result.head,
    review: result.review,
    checks: result.checks,
    okRequired: result.okRequired,
    acceptedWarnings: result.accepted,
    unresolvedThreads: open.map((thread) => ({
      path: thread.path,
      firstComment: thread.commentIds[0],
    })),
    conditions: result.conditions,
  };
  if (args.json) {
    deps.write(`${JSON.stringify(summary, null, 2)}\n`);
    return 0;
  }
  const review = result.review;
  deps.write(
    [
      `#${number} ${result.pr.title}`,
      `先頭のコミット: ${result.head.slice(0, 7)}`,
      review?.skipped
        ? `最新の AI レビュー: 省いた（${review.commitId.slice(0, 7)} で。理由は ${review.url}）`
        : review
          ? `最新の AI レビュー: ${review.verdict}（${review.commitId.slice(0, 7)} へ。クリティカル ${review.counts.critical}、警告 ${review.counts.warning}、提案 ${review.counts.suggestion}）`
          : "最新の AI レビュー: まだない",
      `畳んでいない指摘: ${open.length} 件${open.length ? `（${open.map((thread) => `${thread.path} ${thread.commentIds[0]}`).join("、")}）` : ""}`,
      `SilMo さんの OK: ${result.okRequired ? "要る" : "要らない"}`,
      "",
      "マージの条件（--ok を付けないときの見え方）:",
      formatConditions(result.conditions),
      "",
    ].join("\n"),
  );
  return 0;
}

runIfMain(import.meta.url, main);
