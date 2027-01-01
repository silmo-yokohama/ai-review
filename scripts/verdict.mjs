// 仕様: README.md#判定を-main-の守りに伝える
// AI レビューの check run は、動き終われば、判定が「マージ不可」でも成功になる。飛ばされたときも、必須の検査では合格と同じに扱われる。
// そこで、判定を読んで、同じ名前の印（commit status）を PR の最新のコミットに付ける。
// 必須の検査と同じ名前の check run と commit status が両方あれば、GitHub は両方の合格を求める。
// - どの PR がきっかけかは見ず、開いている PR を毎回全部見る。手で流した再レビューの実行は main のコミットに付き、PR をたどれないため。
//   前の回で付け損ねた印も、次の回で直る
// - 判断するのはこのスクリプトで、AI ではない。印のほかには何も書き込まない

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  fetchAll,
  ghApi,
  PER_PAGE,
  REPO_NAME,
  ToolError,
} from "../tools/lib/github.mjs";
import {
  aiReviewState,
  latestAiReview,
  REVIEW_AUTHOR,
} from "../tools/lib/pr.mjs";

// main の守りの必須の検査の名前。呼び出し口のジョブ（review）と、review.yml のジョブ（review）から、GitHub がこう付ける
export const CONTEXT = "review / review";

// AI レビューの状態ごとの印。進めてよい状態だけを合格にし、ほかはすべて止まる側に倒す
const PENDING = {
  state: "pending",
  description: "最新のコミットへの AI レビューがまだない",
};
const STATUS = {
  mergeable: { state: "success", description: "AI レビューの結果はマージ可" },
  skipped: {
    state: "success",
    description: "中身がレビュー済みなので省いた",
  },
  "not-mergeable": {
    state: "failure",
    description: "AI レビューの結果がマージ可ではない",
  },
  "skip-not-allowed": {
    state: "failure",
    description: "AI レビューを省ける PR ではない",
  },
  outdated: PENDING,
  missing: PENDING,
};
// 止まる側から順に並べる
const STRICTEST_FIRST = ["failure", "pending", "success"];

/**
 * PR の最新のコミットに付ける印を決める。
 * @returns {{state: "success" | "failure" | "pending", description: string}}
 */
export function statusOf(pr, reviews) {
  return STATUS[aiReviewState(pr, latestAiReview(reviews))];
}

/** 今付いている印と同じか。GitHub Actions が付けたものだけを見る（必須の検査は出どころも見るため） */
function alreadySet(statuses, next) {
  const last = statuses.find((status) => status.context === CONTEXT);
  return (
    last?.creator?.login === REVIEW_AUTHOR &&
    last.state === next.state &&
    last.description === next.description
  );
}

/**
 * 開いている PR の印を全部そろえる。1 つのコミットで失敗しても、残りを続ける。
 * 印は PR ではなくコミットに付く。同じコミットを先頭にする PR が何本かあれば、いちばん止まる側の判定を 1 回だけ付ける
 * @param {string} repo
 * @param {{api?: Function, write?: Function}} [deps]
 * @returns {{failed: number[], set: {numbers: number[], state: string}[]}}
 */
export function syncVerdicts(repo, { api = ghApi, write = report } = {}) {
  if (!REPO_NAME.test(repo)) {
    throw new ToolError("リポジトリの形が正しくない");
  }
  const byCommit = new Map();
  for (const pr of fetchAll(api, `repos/${repo}/pulls?state=open`)) {
    byCommit.set(pr.head.sha, [...(byCommit.get(pr.head.sha) ?? []), pr]);
  }
  const result = { failed: [], set: [] };
  for (const [sha, prs] of byCommit) {
    const numbers = prs.map((pr) => pr.number);
    const names = numbers.map((number) => `#${number}`).join("、");
    try {
      const { pr, next } = strictest(api, repo, prs);
      // 新しい順に返るので、同じ名前のうち先頭が、今効いている印
      const statuses = api(
        "GET",
        `repos/${repo}/commits/${sha}/statuses?per_page=${PER_PAGE}`,
      );
      if (!alreadySet(statuses, next)) {
        api("POST", `repos/${repo}/statuses/${sha}`, {
          ...next,
          context: CONTEXT,
          target_url: pr.html_url,
        });
        result.set.push({ numbers, state: next.state });
      }
      write(`- ${names}: ${next.state}（${next.description}）\n`);
    } catch (error) {
      result.failed.push(...numbers);
      write(`- ${names}: 印を付けられなかった: ${error.message}\n`);
    }
  }
  return result;
}

/** 同じコミットを先頭にする PR から、いちばん止まる側の判定を選ぶ */
function strictest(api, repo, prs) {
  const all = prs.map((pr) => ({
    pr,
    next: statusOf(pr, fetchAll(api, `repos/${repo}/pulls/${pr.number}/reviews`)),
  }));
  return STRICTEST_FIRST.map((state) =>
    all.find(({ next }) => next.state === state),
  ).find(Boolean);
}

function report(text) {
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { failed } = syncVerdicts(process.argv[2] ?? "");
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}
