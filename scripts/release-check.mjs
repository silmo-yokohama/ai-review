// 仕様: README.md#release-から-main-の-pr-で省く条件
// release のブランチから既定のブランチへの PR で、中身が全部 AI レビューを通ったものだけなら、AI レビューを省くと決め、PR に知らせを残す。
// 省けるのは、PR のコミットが全部、次のどちらかのときだけ。
// - release に squash で入った PR のコミットで、その PR の最後のコミットへの AI レビューが「マージ可」。
//   既定のブランチを取り込んだ PR と、入れ先を変えた PR は当てない
// - 既定のブランチをぶつかりなく取り込んだマージのコミット（git が自動でするマージと、中身が同じ）
// release のブランチを force push したか、消して作り直したときも省かない。前のレビューが、今の中身を見たものか分からないため。
// 1 つでも外れるもの、確かめられないもの、途中の失敗があれば、省かない（今までどおりレビューする）。
// 知らせを PR に残せなかったときも省かない。省いたことが PR で見えなくなるため。
// 外の部品は使わない（Node の標準と gh と git だけ）。
//   使い方: node scripts/release-check.mjs owner/name PR の番号 head の SHA リポジトリのフォルダ [--dry-run]

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { fetchAll, ghApi, REPO_NAME } from "../tools/lib/github.mjs";
import {
  changedWorkflows,
  hasAiReview,
  isReleasePr,
  latestAiReview,
  MERGEABLE_VERDICT,
  okRequiredOf,
  readPrCommits,
  REVIEW_OK_LABEL,
  SKIP_HEADING,
} from "../tools/lib/pr.mjs";
import { judgePr, safeText } from "./judge-review.mjs";

// GitHub の API を呼ぶ回数の上限。リポジトリごとに 1 時間 1,000 回までなので、続きの AI レビューの分を残す
export const MAX_CALLS = 500;
// 確かめるコミットの上限。1 つにつき 5 回は呼ぶので、これを超えたら、呼び始める前にやめる
export const MAX_COMMITS = MAX_CALLS / 5;
// 理由と番号を並べる数の上限
const MAX_LISTED = 20;
const SHA = /^[0-9a-f]{40}$/;
// PR の入れ先（base）が変わったことを表す、GitHub の出来事の名前の頭
const BASE_CHANGED = /^(base_ref_|automatic_base_change_)/;
// ブランチの前の中身を捨てる動き（GitHub の「repository activity」の種類の名前）
const REWOUND = ["force_push", "branch_deletion"];

/**
 * git を呼ぶ口を作る。merge-tree は、ぶつかると 1 で終わるので、終わりのコードも返す
 * @param {string} dir 履歴を全部取り出したリポジトリのフォルダ
 */
export function gitIn(dir) {
  return (...args) => {
    try {
      const out = execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, out: out.trim() };
    } catch (error) {
      if (typeof error.status !== "number") {
        throw error;
      }
      return {
        code: error.status,
        out: String(error.stdout ?? "").trim(),
        error: String(error.stderr ?? "").trim(),
      };
    }
  };
}

/** 成功するはずの git を呼ぶ。失敗は、省かない理由になるエラーにする */
function must(git, ...args) {
  const result = git(...args);
  if (result.code !== 0) {
    throw new Error(
      `git ${args[0]} が失敗した: ${(result.error ?? "").split("\n")[0]}`,
    );
  }
  return result.out;
}

/**
 * release にたまったコミットを 1 つずつ確かめる。
 * @param {object} options
 * @param {Function} options.api tools/lib/github.mjs の ghApi と同じ形
 * @param {Function} options.git gitIn の返す口
 * @param {string} options.repo owner/name
 * @param {string} options.release release のブランチの名前
 * @param {string} options.base 既定のブランチの先頭（SHA か ref）
 * @param {string} options.head PR の head の SHA
 * @returns {{problems: string[], prs: Array<{number: number}>, merges: number, okReasons: string[]}}
 *   problems が空なら、中身は全部レビュー済み
 */
export function checkCommits({ api, git, repo, release, base, head }) {
  const rows = must(git, "rev-list", "--parents", `${base}..${head}`)
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "));
  if (rows.length === 0) {
    return { problems: ["確かめるコミットがない"], prs: [], merges: 0, okReasons: [] };
  }
  if (rows.length > MAX_COMMITS) {
    return {
      problems: [`コミットが ${rows.length} 個あり、確かめる上限の ${MAX_COMMITS} 個を超えた`],
      prs: [],
      merges: 0,
      okReasons: [],
    };
  }
  const onBase = new Set(must(git, "rev-list", base).split("\n"));
  const problems = [];
  const reviewed = [];
  let merges = 0;
  for (const [sha, ...parents] of rows) {
    const problem =
      parents.length === 2
        ? mergeProblem(git, onBase, sha, parents)
        : parents.length === 1
          ? null
          : "親のコミットの数が 1 つか 2 つでない";
    if (problem !== null) {
      problems.push(`${sha.slice(0, 7)}: ${problem}`);
    } else if (parents.length === 2) {
      merges += 1;
    } else {
      const found = reviewedPr({ api, repo, release, onBase, sha });
      if (found.problem) {
        problems.push(`${sha.slice(0, 7)}: ${found.problem}`);
      } else {
        reviewed.push(found);
      }
    }
  }
  // OK が要るかを読むのは、省けるときだけ
  const okReasons =
    problems.length > 0 ? [] : okReasonsOf(api, repo, reviewed);
  return { problems, prs: reviewed, merges, okReasons };
}

/**
 * release のブランチを force push したか、消したことがあるか。
 * あると、中の PR のレビューのときにはあって今はないコミットの中身が、PR の squash に混ざって入ることがある
 */
function rewound(api, repo, release) {
  const ref = encodeURIComponent(`refs/heads/${release}`);
  return REWOUND.some((type) => {
    const list = api(
      "GET",
      `repos/${repo}/activity?ref=${ref}&activity_type=${type}&per_page=1`,
    );
    if (!Array.isArray(list)) {
      throw new Error("release のブランチの動きを読めない");
    }
    return list.length > 0;
  });
}

/** 呼ぶ回数が limit を超えたらエラーにする、api の包み */
function limitCalls(api, limit) {
  let calls = 0;
  return (...args) => {
    calls += 1;
    if (calls > limit) {
      throw new Error(`GitHub の API を呼ぶ回数が、上限の ${limit} 回を超えた`);
    }
    return api(...args);
  };
}

/** 既定のブランチを、ぶつかりなく取り込んだマージか。違えば理由を返す */
function mergeProblem(git, onBase, sha, [ours, theirs]) {
  if (!onBase.has(theirs)) {
    return "既定のブランチのほかを取り込んだマージ";
  }
  // 1 行目に、自動のマージでできる中身（tree）が出る。ぶつかると 1 で終わる
  const auto = git("merge-tree", "--write-tree", ours, theirs);
  if (auto.code === 1) {
    return "ぶつかりを直した取り込み";
  }
  if (auto.code !== 0) {
    throw new Error(
      `git merge-tree が失敗した: ${(auto.error ?? "").split("\n")[0]}`,
    );
  }
  return auto.out.split("\n")[0] === must(git, "rev-parse", `${sha}^{tree}`)
    ? null
    : "自動のマージと中身が違う取り込み";
}

/**
 * release に squash で入った、レビュー済みの PR のコミットか。違えば problem に理由を入れる
 * @param {{api: Function, repo: string, release: string, onBase: Set<string>, sha: string}} options onBase は既定のブランチのコミット全部
 */
function reviewedPr({ api, repo, release, onBase, sha }) {
  const listed = fetchAll(api, `repos/${repo}/commits/${sha}/pulls`).find(
    (candidate) =>
      candidate.merged_at &&
      candidate.merge_commit_sha === sha &&
      candidate.base?.ref === release &&
      candidate.base?.repo?.full_name === repo,
  );
  if (!listed) {
    return { problem: "release に squash で入った PR のコミットではない" };
  }
  const number = listed.number;
  const review = latestAiReview(
    fetchAll(api, `repos/${repo}/pulls/${number}/reviews`),
  );
  if (review === null || review.skipped) {
    return { problem: `#${number} に AI レビューがない` };
  }
  if (review.commitId !== listed.head.sha) {
    return { problem: `#${number} の最後のコミットに AI レビューがない` };
  }
  if (review.verdict !== MERGEABLE_VERDICT) {
    return { problem: `#${number} の AI レビューが「マージ可」でない` };
  }
  // 入れ先が変わると、同じコミットでも差分が変わる。前の入れ先で見たレビューは、中身の全部を見ていないことがある。
  // レビューは始まったときの入れ先で差分を読むので、結果の時刻より前の変更でも、見ていないことがある。時刻は比べない
  const moved = fetchAll(api, `repos/${repo}/issues/${number}/events`).some(
    ({ event }) => BASE_CHANGED.test(event),
  );
  if (moved) {
    return { problem: `#${number} は、入れ先が変わったことがある` };
  }
  // 既定のブランチを取り込んだ PR を squash で入れると、ぶつかりを直した分がふつうの変更と見分けられなくなる
  const pr = api("GET", `repos/${repo}/pulls/${number}`);
  const commits = readPrCommits(api, repo, number, pr?.commits);
  if (commits.list === null || !commits.complete) {
    return { problem: `#${number} のコミットを読みきれない` };
  }
  if (commits.list.some((commit) => onBase.has(commit.sha))) {
    return {
      problem: `#${number} は、既定のブランチの取り込みを squash で入れた`,
    };
  }
  return { number, pr, commits, review };
}

/**
 * 中の PR から、SilMo さんの OK が要る理由を集める。PR の本文か AI レビューが「要る」か、OK の行を読めないとき。
 * どれも「要らない」なら、ワークフローに触れた PR があるかも見る。そういう PR は、AI レビューの書き手の名前を信じきれないため
 * （tools/lib/pr.mjs の WORKFLOW_PATHS）
 */
function okReasonsOf(api, repo, reviewed) {
  const asked = reviewed.filter(({ pr, review }) =>
    okRequiredOf({ body: pr.body, review, workflows: [] }),
  );
  if (asked.length > 0) {
    return [
      `中の PR の本文か AI レビューが「要る」か、読めない（${numbers(asked)}）`,
    ];
  }
  const touched = reviewed.filter(({ number, pr, commits, review }) =>
    okRequiredOf({
      body: pr.body,
      review,
      workflows: changedWorkflows(api, repo, number, {
        changedFiles: pr.changed_files,
        commits,
      }),
    }),
  );
  return touched.length > 0
    ? [
        `中の PR がワークフローに触れるか、確かめられない（${numbers(touched)}）`,
      ]
    : [];
}

/** PR の番号を、小さい順に並べる */
function numbers(list) {
  const shown = list
    .map(({ number }) => number)
    .sort((a, b) => a - b)
    .slice(0, MAX_LISTED)
    .map((number) => `#${number}`)
    .join("、");
  return list.length > MAX_LISTED
    ? `${shown}、ほか ${list.length - MAX_LISTED} 件`
    : shown;
}

/**
 * 担当と OK の一覧の機械の判定から、OK が要る理由を集める。判定できなければ要るとする（迷ったら要る）
 * @param {() => {result: {approval: Array<{item: string}>}}} judge
 */
function okReasonsFromList(judge) {
  try {
    return judge().result.approval.map(
      ({ item }) => `担当と OK の一覧の「${safeText(item)}」`,
    );
  } catch {
    return ["担当と OK の一覧で判定できなかった"];
  }
}

/** PR に残す知らせ。PR から来る文（題やブランチの名前）は入れない */
export function skipNotice({ head, prs, merges, okReasons }) {
  return [
    SKIP_HEADING,
    "",
    "release から既定のブランチへの PR で、中身が全部、AI レビューを通ったものだけなので省いた。自動の検査は省いていない。",
    "",
    `対象: ${head}`,
    "",
    `- ${REVIEW_OK_LABEL} ${okReasons.length > 0 ? `要る（${okReasons.join("、")}）` : "要らない（中の PR の本文と AI レビューが、どれも「要らない」）"}`,
    `- レビュー済みの PR: ${prs.length} 件${prs.length > 0 ? `（${numbers(prs)}）` : ""}`,
    `- 既定のブランチの取り込み: ${merges} 件（どれも、ぶつかりなし）`,
    "",
    "省く条件は [ai-review の README](https://github.com/silmo-yokohama/ai-review/blob/v1/README.md#release-から-main-の-pr-で省く条件) にある。",
    "",
  ].join("\n");
}

/**
 * PR を読んで、省くかを決める。書き込みはしない。
 * @param {object} options
 * @param {string} options.repo
 * @param {number} options.number
 * @param {string} options.head イベントが渡した head の SHA。今の head と違えば省かない
 * @returns {{skip: boolean, reasons: string[], notice?: string, noticed?: boolean}} noticed は、同じコミットに知らせがもうあるか
 */
export function decide({ api, git, repo, number, head, judge }) {
  if (!REPO_NAME.test(repo)) {
    return { skip: false, reasons: ["リポジトリの形が正しくない"] };
  }
  if (!SHA.test(head)) {
    return { skip: false, reasons: ["head のコミットの形が正しくない"] };
  }
  const pr = api("GET", `repos/${repo}/pulls/${number}`);
  if (!isReleasePr(pr)) {
    return { skip: false, reasons: ["release から既定のブランチへの PR ではない"] };
  }
  if (pr.head.sha !== head) {
    return { skip: false, reasons: ["確かめている間に、新しいコミットが入った"] };
  }
  const reviews = fetchAll(api, `repos/${repo}/pulls/${number}/reviews`);
  // 一度レビューしたら、最後まで AI レビューで見る。前の「マージ不可」を、省いた知らせで上書きしないため
  if (hasAiReview(reviews)) {
    return { skip: false, reasons: ["この PR に、もう AI レビューが出ている"] };
  }
  if (rewound(api, repo, pr.head.ref)) {
    return {
      skip: false,
      reasons: ["release のブランチを force push したか、消したことがある"],
    };
  }
  const { problems, prs, merges, okReasons } = checkCommits({
    api,
    git,
    repo,
    release: pr.head.ref,
    base: `refs/remotes/origin/${pr.base.ref}`,
    head,
  });
  if (problems.length > 0) {
    return { skip: false, reasons: problems };
  }
  const last = latestAiReview(reviews);
  return {
    skip: true,
    reasons: [],
    noticed: last?.skipped === true && last.commitId === head,
    notice: skipNotice({
      head,
      prs,
      merges,
      okReasons: [...okReasonsFromList(judge), ...okReasons],
    }),
  };
}

/**
 * コマンドの入り口。省くと決めたら知らせを PR に残し、そのあとで skip=true を出す。どんな失敗でも、省かない側で終わる。
 * @param {string[]} args
 * @param {{api?: Function, git?: Function, judge?: Function, write?: Function, output?: Function, summary?: Function}} [deps] テストで差し替える口
 */
export function main(args, deps = {}) {
  const [repo = "", prNumber = "", head = "", dir = "."] = args;
  const dryRun = args.includes("--dry-run");
  const {
    api = ghApi,
    git = gitIn(dir),
    judge = () => judgePr(repo, prNumber),
    write = (text) => process.stdout.write(text),
    output = appendTo(process.env.GITHUB_OUTPUT),
    summary = appendTo(process.env.GITHUB_STEP_SUMMARY),
  } = deps;
  let result;
  try {
    const number = Number(prNumber);
    result = decide({
      api: limitCalls(api, MAX_CALLS),
      git,
      repo,
      number,
      head,
      judge,
    });
    if (result.skip && !result.noticed && !dryRun) {
      api("POST", `repos/${repo}/pulls/${number}/reviews`, {
        commit_id: head,
        event: "COMMENT",
        body: result.notice,
      });
    }
  } catch (error) {
    result = {
      skip: false,
      reasons: [`確かめられなかった: ${error?.message ?? error}`],
    };
  }
  const shown = result.reasons.slice(0, MAX_LISTED);
  const text = result.skip
    ? result.notice
    : [
        "## AI レビューを省かない",
        "",
        ...shown.map((reason) => `- ${safeText(reason)}`),
        ...(result.reasons.length > shown.length
          ? [`- ほか ${result.reasons.length - shown.length} 件`]
          : []),
        "",
      ].join("\n");
  write(text);
  summary(text);
  output(`skip=${result.skip}\n`);
  return result;
}

function appendTo(path) {
  return (text) => {
    if (path) {
      appendFileSync(path, text);
    }
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2));
}
