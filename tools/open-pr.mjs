// 仕様: README.md#作業する-ai-の道具
// PR を出す。本文の「SilMo さんの OK」に「要る」か「要らない」のどちらかがはっきり書いてあるかを、出す前に確かめる。
// 共通の PR の流れのとおり、下書きで出してラベルを付けてから下書きを外す（ラベルの付く前に AI レビューが動かないように）。
// --draft なら下書きのまま残す。
// 使い方: node tools/open-pr.mjs --title 題 --body-file 本文.md [--label ラベル ...] [--draft] [--base main] [--head ブランチ] [--repo owner/name]

import { execFileSync } from "node:child_process";
import { parse, runIfMain } from "./lib/cli.mjs";
import { resolveRepo, ToolError, tryCcr } from "./lib/github.mjs";
import { okFromBody } from "./lib/pr.mjs";

const USAGE =
  "node tools/open-pr.mjs --title 題 --body-file 本文.md [--label ラベル ...] [--draft] [--base main] [--head ブランチ] [--repo owner/name]";

export function main(argv, deps) {
  const args = parse(
    argv,
    {
      repo: { type: "string" },
      title: { type: "string" },
      "body-file": { type: "string" },
      base: { type: "string", default: "main" },
      head: { type: "string" },
      draft: { type: "boolean", default: false },
      label: { type: "string", multiple: true, default: [] },
    },
    USAGE,
  );
  const repo = resolveRepo(args.repo, deps.readOrigin);
  const title = (args.title ?? "").trim();
  if (title === "" || !args["body-file"]) {
    throw new ToolError(`--title と --body-file を付ける\n使い方: ${USAGE}`);
  }
  const body = deps.readFile(args["body-file"]);
  const ok = okFromBody(body);
  if (/ない$|両方がある$/.test(ok.reason)) {
    throw new ToolError(
      `${ok.reason}。「SilMo さんの OK」に「要る」か「要らない」のどちらかと、その理由を書く`,
    );
  }
  const head = args.head ?? (deps.currentBranch ?? currentBranch)();
  if (!head || head === args.base) {
    throw new ToolError(
      "出す元のブランチが決まらない。作業のブランチで動かすか --head を付ける",
    );
  }
  const owner = repo.split("/")[0];
  const open = deps.api(
    "GET",
    `repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`,
  );
  if (open.length > 0) {
    throw new ToolError(
      `${head} の PR はもう開いている: #${open[0].number} ${open[0].html_url}`,
    );
  }
  const pr = deps.api("POST", `repos/${repo}/pulls`, {
    title,
    head,
    base: args.base,
    body,
    draft: true,
  });
  deps.write(`#${pr.number} を下書きで出した: ${pr.html_url}\n`);
  if (args.label.length > 0) {
    deps.api("POST", `repos/${repo}/issues/${pr.number}/labels`, {
      labels: args.label,
    });
    deps.write(`ラベルを付けた: ${args.label.join("、")}\n`);
  }
  if (!args.draft) {
    markReady(deps.api, repo, pr);
    deps.write("下書きを外した（AI レビューが動く）\n");
  }
  deps.write(`SilMo さんの OK: ${ok.required ? "要る" : "要らない"}\n`);
  return 0;
}

/** 下書きを外す。REST にはこの道がないので、ccr の道か GraphQL を使う */
export function markReady(api, repo, pr) {
  const viaCcr = tryCcr(() =>
    api("POST", `repos/${repo}/pulls/${pr.number}/ccr/ready_for_review`),
  );
  if (viaCcr !== undefined) {
    return;
  }
  const result = api("POST", "graphql", {
    query:
      "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
    variables: { id: pr.node_id },
  });
  if (
    result?.data?.markPullRequestReadyForReview?.pullRequest?.isDraft !== false
  ) {
    throw new ToolError(`#${pr.number} の下書きを外せなかった`);
  }
}

function currentBranch() {
  return execFileSync("git", ["branch", "--show-current"], {
    encoding: "utf8",
  }).trim();
}

runIfMain(import.meta.url, main);
