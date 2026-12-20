// 仕様: README.md#作業する-ai-の道具
// AI レビューを頼む。push ではレビューが動かないので、直したあとや、指摘に理由を返しただけのときに使う。
// PR を下書きに戻してから外し、「下書きを外した」イベントでレビューを動かす。手で流す（workflow_dispatch）のと違い、
// infra の役割の条件にリポジトリを足さなくても、どのリポジトリでも同じに動く。下書きを外したときのレビューは、
// 同じコミットへのレビューがあっても、返した理由を読んでレビューし直す（再利用ワークフローの manual）。
// 使い方: node tools/request-review.mjs --pr 番号 [--repo owner/name]

import { parse, runIfMain } from "./lib/cli.mjs";
import { prNumber, resolveRepo, ToolError, tryCcr } from "./lib/github.mjs";
import { markReady } from "./open-pr.mjs";

const USAGE = "node tools/request-review.mjs --pr 番号 [--repo owner/name]";

export function main(argv, deps) {
  const args = parse(
    argv,
    { repo: { type: "string" }, pr: { type: "string" } },
    USAGE,
  );
  const repo = resolveRepo(args.repo, deps.readOrigin);
  const number = prNumber(args.pr);
  const pr = deps.api("GET", `repos/${repo}/pulls/${number}`);
  if (pr.state !== "open") {
    throw new ToolError(`#${number} は開いていない（${pr.state}）`);
  }
  if (!pr.draft) {
    convertToDraft(deps.api, repo, pr);
    deps.write(`#${number} を下書きに戻した\n`);
  }
  try {
    markReady(deps.api, repo, pr);
  } catch (error) {
    // 戻したあとに外せないと、PR は下書きのまま残り、レビューもマージもできない。そのことを伝える
    throw new ToolError(
      `#${number} の下書きを外せなかった。PR は下書きのまま残っているので、もう一度流す: ${error.message}`,
    );
  }
  deps.write(
    `#${number} の下書きを外した（AI レビューが動く。ラベルを使うリポジトリでは、そのラベルが付いているときだけ）\n`,
  );
  return 0;
}

/** 下書きに戻す。REST にはこの道がないので、ccr の道か GraphQL を使う（markReady と同じ） */
export function convertToDraft(api, repo, pr) {
  const viaCcr = tryCcr(() =>
    api("POST", `repos/${repo}/pulls/${pr.number}/ccr/convert_to_draft`),
  );
  if (viaCcr !== undefined) {
    return;
  }
  const result = api("POST", "graphql", {
    query:
      "mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
    variables: { id: pr.node_id },
  });
  if (result?.data?.convertPullRequestToDraft?.pullRequest?.isDraft !== true) {
    throw new ToolError(`#${pr.number} を下書きに戻せなかった`);
  }
}

runIfMain(import.meta.url, main);
