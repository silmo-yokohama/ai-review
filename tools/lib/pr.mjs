// 仕様: README.md#作業する-ai-の道具
// PR の本文、AI レビュー、自動の検査を読み、共通のマージの条件（dev-guideline の FLOW-11）を確かめる。
// 条件を足したり減らしたりはしない。機械で確かめられない条件（仕様書、設計書、決定記録）は、確かめた結果に「人が見る」として残す。

import { fetchAll, ToolError } from "./github.mjs";

const REVIEW_HEADING = "## レビュー結果";
// release から既定のブランチへの PR で AI レビューを省いたときに、release-check（scripts/release-check.mjs）が残すレビューの見出し
export const SKIP_HEADING = "## AI レビューを省いた";
// AI レビューの結果のうち、マージしてよいもの
export const MERGEABLE_VERDICT = "マージ可";
// AI レビューを書くのは、AI レビューのワークフローが GITHUB_TOKEN で動かす GitHub Actions の利用者
export const REVIEW_AUTHOR = "github-actions[bot]";
// AI レビューの結果の形（prompt/review-prompt.md）の「概要」にある、OK が要るかの行の頭
export const REVIEW_OK_LABEL = "SilMo さんの OK:";
const OK_HEADING = "SilMo さんの OK";
const ACCEPTED_HEADING = "受け入れる警告";
// PR の中から GITHUB_TOKEN で動くものを変えられる場所。ここに触れる PR は、AI レビューの書き手の名前を信じきれない。
// 前提: 書き込みの権限で PR のファイルを動かすワークフローが、ここのほかにないこと（ai-review はそう。
// 各リポジトリでこの前提が崩れると、ここに触れずに同じ名前でレビューを出せる。README の「AI レビューの見分け方」）
export const WORKFLOW_PATHS = [".github/workflows/", ".github/actions/"];
// 検査の結果のうち、合格として扱うもの
const PASSING = new Set(["success", "neutral", "skipped"]);

/**
 * PR の本文から、見出し（## の行）の下の文を取り出す。HTML のコメントは消す。見出しがなければ null。
 * @param {string | null} body
 * @param {string} heading
 */
export function section(body, heading) {
  const lines = String(body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) {
    return null;
  }
  const rest = lines.slice(start + 1);
  // 次の見出しか、区切りの線（本文の後ろに足す署名の前に置く ---）までを、その欄とする
  const end = rest.findIndex((line) => /^##\s|^---\s*$/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

/**
 * 1 行の Markdown の飾りを外す。前後の空白、行頭の箇条書きの記号、太字（** と __）。
 * 本文の欄と AI レビューの行を、同じ決まりで読むため。
 * @param {string} line
 */
export function plainLine(line) {
  return String(line)
    .trim()
    .replace(/^[-*]\s+/, "")
    .replace(/\*\*|__/g, "")
    .trim();
}

/** OK の欄の書き出しから、飾りと、ひな形の「要る／要らない:」を外す */
function okHead(text) {
  return plainLine(text ?? "")
    .replace(/^要る／要らない\s*[:：]\s*/, "")
    .trim();
}

/**
 * 文の頭の語だけで、OK が要るかを読む。「要る」「要ります」なら true、「要らない」「要りません」なら false、
 * どちらでもなければ null。後ろに続く理由の文（「OK が要る変更には当たらない」など）は読まない。
 * 頭の箇条書きの記号、太字、ひな形の「要る／要らない:」は飛ばす。
 * @param {string} text
 * @returns {boolean | null}
 */
export function readOkWord(text) {
  const head = okHead(text);
  if (/^(要らない|要りません)/.test(head)) {
    return false;
  }
  if (/^(要る|要ります)/.test(head)) {
    return true;
  }
  return null;
}

/**
 * 本文の「SilMo さんの OK」から、OK が要るかを読む。欄の最初の中身のある行の頭の語だけで決め、後ろは理由として読まない。
 * 欄がない、頭の語が「要る」でも「要らない」でもないときは、要るとし、はっきりしないとする（共通の決まりの「迷ったら要る」）。
 * @returns {{required: boolean, explicit: boolean, reason: string}}
 */
export function okFromBody(body) {
  const text = section(body, OK_HEADING);
  if (text === null) {
    return {
      required: true,
      explicit: false,
      reason: "本文に「SilMo さんの OK」の欄がない",
    };
  }
  const first = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const word = readOkWord(first);
  if (word === null) {
    return {
      required: true,
      explicit: false,
      reason: "本文の欄の書き出しが「要る」でも「要らない」でもない",
    };
  }
  return word
    ? { required: true, explicit: true, reason: "本文の欄が「要る」" }
    : { required: false, explicit: true, reason: "本文の欄が「要らない」" };
}

/** 本文の「受け入れる警告」に、警告が書いてあるか。欄がない、空、「なし」なら書いていない */
export function acceptedWarnings(body) {
  const text = section(body, ACCEPTED_HEADING);
  return text !== null && text !== "" && text !== "なし" ? text : null;
}

// 大きい変更をためるブランチの名前（dev-guideline の FLOW-14）
const RELEASE_BRANCH = /^release\/[\w.-]+$/;
// OK の欄に出る ID の形と、そのうちの画面の ID（dev-guideline の rules/approval.md）。
// どの番号が「OK が要る変更」かは写さない。番号が増えたときに、読み落として後でもらう側に倒れないようにするため
const APV_ID = /APV-\d{2}/g;
const SCREEN_ID = "APV-01";
// 「要る」の理由が画面だけの形。担当と OK の一覧の項目の名前（「APV-01 仕様と画面」）と、文の終わりの「に当たる。」はあってもよい
const SCREEN_ITEM = `${SCREEN_ID}(?: 仕様と画面)?`;
const ONLY_SCREEN = new RegExp(
  `^${SCREEN_ITEM}(?:、${SCREEN_ITEM})*(?:に当たる)?。?$`,
);

/** release のブランチへの PR か */
export function intoRelease(pr) {
  return RELEASE_BRANCH.test(pr?.base?.ref ?? "");
}

/** 同じリポジトリの release のブランチから、既定のブランチへの PR か。AI レビューを省けるのは、この形の PR だけ */
export function isReleasePr(pr) {
  const repo = pr?.base?.repo;
  return (
    typeof repo?.full_name === "string" &&
    pr.head?.repo?.full_name === repo.full_name &&
    pr.base.ref === repo.default_branch &&
    RELEASE_BRANCH.test(pr.head.ref ?? "")
  );
}

/** AI レビューのワークフロー（REVIEW_AUTHOR）が、その見出しで出したレビューだけを残す。下書きと取り下げられたものは数えない */
function byWorkflow(reviews, headings) {
  return reviews.filter(
    (review) =>
      review.user?.login === REVIEW_AUTHOR &&
      review.user?.type === "Bot" &&
      review.state !== "PENDING" &&
      review.state !== "DISMISSED" &&
      headings.some((heading) =>
        String(review.body ?? "").startsWith(heading),
      ),
  );
}

/** AI レビューが一度でも出ているか。省いた知らせは数えない */
export function hasAiReview(reviews) {
  return byWorkflow(reviews, [REVIEW_HEADING]).length > 0;
}

/**
 * PR のレビューから、いちばん新しい AI レビューを読む。AI レビューは、AI レビューのワークフロー（REVIEW_AUTHOR）が出し、
 * 本文が「## レビュー結果」で始まるもの。ほかの人が同じ見出しで出したもの、下書きと取り下げられたものは数えない。
 * 省いた知らせ（SKIP_HEADING）も同じように読み、skipped を true にする。verdict は空にし、「マージ可」と取り違えないようにする。
 * okRequired は、結果の形の「SilMo さんの OK:」の行の頭の語で読み、行がない、読めないときは null。
 * @returns {null | {commitId: string, skipped: boolean, verdict: string, okRequired: boolean | null, okText: string, counts: Record<string, number>, url: string}}
 */
export function latestAiReview(reviews) {
  const last = byWorkflow(reviews, [REVIEW_HEADING, SKIP_HEADING]).at(-1);
  if (!last) {
    return null;
  }
  const body = String(last.body);
  const skipped = body.startsWith(SKIP_HEADING);
  const verdict = skipped
    ? ""
    : (body
        .slice(REVIEW_HEADING.length)
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line !== "") ?? "");
  const okLine = body
    .split("\n")
    .map(plainLine)
    .find((line) => line.startsWith(REVIEW_OK_LABEL));
  const okRequired =
    okLine === undefined
      ? null
      : readOkWord(okLine.slice(REVIEW_OK_LABEL.length));
  const count = (label) =>
    Number(new RegExp(`${label}: (\\d+) 件`).exec(body)?.[1] ?? 0);
  return {
    commitId: last.commit_id,
    skipped,
    verdict,
    okRequired,
    okText: okLine?.slice(REVIEW_OK_LABEL.length).trim() ?? "",
    counts: {
      critical: count("クリティカル"),
      warning: count("警告"),
      suggestion: count("提案"),
    },
    url: last.html_url,
  };
}

/**
 * 最新のコミットへの AI レビューで、先へ進めてよいか。マージの道具と、main の守りに付ける印（scripts/verdict.mjs）の両方が、この答えで決める。
 * 省いた知らせは、release から既定のブランチへの PR でだけ、AI レビューの代わりにする
 * @param {object} pr
 * @param {ReturnType<typeof latestAiReview>} review
 * @returns {"mergeable" | "skipped" | "not-mergeable" | "skip-not-allowed" | "outdated" | "missing"} 合否は REVIEW_OUTCOME
 */
export function aiReviewState(pr, review) {
  if (review === null) {
    return "missing";
  }
  if (review.commitId !== pr.head.sha) {
    return "outdated";
  }
  if (review.skipped) {
    return isReleasePr(pr) ? "skipped" : "skip-not-allowed";
  }
  return review.verdict === MERGEABLE_VERDICT ? "mergeable" : "not-mergeable";
}

/** AI レビューの状態（aiReviewState の答え）ごとの合否。進めてよいのは success だけ。main の守りに付ける印も、この表で決める */
export const REVIEW_OUTCOME = {
  mergeable: "success",
  skipped: "success",
  "not-mergeable": "failure",
  "skip-not-allowed": "failure",
  outdated: "pending",
  missing: "pending",
};

/**
 * AI レビューの check run の名前。再利用ワークフローなので「呼び出し口のジョブ / review.yml のジョブ」になる。
 * 後ろは .github/workflows/review.yml のジョブの ID と合わせる（テストで突き合わせる）。
 * AI の評価だけを合格の条件にしないため、検査の数に入れない（dev-guideline の QA-01）
 */
export const AI_REVIEW_RUN = / \/ (guideline|review)$/;

/**
 * コミットの自動の検査をまとめる。待っているもの、落ちたものの名前を返す。
 * total は、AI レビュー（check run と、scripts/verdict.mjs が付ける印）のほかに回った検査の数。飛ばされたものは数えない。0 なら合格にしない
 * @returns {{passed: boolean, pending: string[], failed: string[], total: number}}
 */
export function summarizeChecks(checkRuns, combinedStatus) {
  const pending = [];
  const failed = [];
  for (const run of checkRuns) {
    if (run.status !== "completed") {
      pending.push(run.name);
    } else if (!PASSING.has(run.conclusion)) {
      failed.push(`${run.name}（${run.conclusion}）`);
    }
  }
  for (const status of combinedStatus?.statuses ?? []) {
    if (status.state === "pending") {
      pending.push(status.context);
    } else if (status.state !== "success") {
      failed.push(`${status.context}（${status.state}）`);
    }
  }
  const total =
    checkRuns.filter(
      (run) => !AI_REVIEW_RUN.test(run.name) && run.conclusion !== "skipped",
    ).length +
    (combinedStatus?.statuses ?? []).filter(
      (status) => !AI_REVIEW_RUN.test(status.context),
    ).length;
  return {
    passed: pending.length === 0 && failed.length === 0 && total > 0,
    pending,
    failed,
    total,
  };
}

/**
 * SilMo さんの OK が要るか。本文の欄、AI レビュー、ワークフローに触れたかの、どれかで要れば要る。
 * マージの道具（evaluate）と、省いた知らせ（scripts/release-check.mjs）の両方が、ここで決める。
 * AI レビューがない（null）ときは、レビューの条件で止まるので、ここでは見ない
 * @param {{body: string | null, review: null | {okRequired: boolean | null}, workflows: string[] | null}} pr
 *   workflows は changedWorkflows の結果。読みきれなければ null で、要るとする
 */
export function okRequiredOf({ body, review, workflows }) {
  return (
    okFromBody(body).required ||
    (review !== null && review.okRequired !== false) ||
    workflows === null ||
    workflows.length > 0
  );
}

/**
 * 「要る」の理由が、画面（APV-01）だけかを読む。「要る（APV-01）」か「要る: APV-01（理由）」の形で、項目を「、」で並べたものだけを読む。
 * ID のない項目（各リポジトリが一覧に足したものなど）や、この形で読めない文が 1 つでもあれば false。知らないものを画面と取り違えて、OK を後に回さないため。
 * 項目の後ろの（）の中は理由として飛ばす。ただし、ほかの APV の ID があれば false。
 * @param {string | null} text 「要る」で始まる文
 */
function onlyScreen(text) {
  const flat = okHead(text)
    .replace(/\(/g, "（")
    .replace(/\)/g, "）")
    .replace(/\s+/g, " ");
  if ((flat.match(APV_ID) ?? []).some((id) => id !== SCREEN_ID)) {
    return false;
  }
  const reason = /^要る(?:（(.*)）|[:：] ?(.*))$/.exec(flat);
  let items = reason?.[1] ?? reason?.[2] ?? "";
  // 内側の（）から順に外す
  for (let before = ""; before !== items; ) {
    before = items;
    items = items.replace(/（[^（）]*）/g, "");
  }
  return ONLY_SCREEN.test(items.trim());
}

/**
 * PR を GitHub から読み、マージの条件を 1 つずつ確かめる。
 * @param {Function} api
 * @param {string} repo
 * @param {number} number
 * @param {{ok?: string, screenLater?: boolean}} [options] ok は SilMo さんの OK（言葉か、それがある場所）。
 *   screenLater は、release への PR の画面の OK（APV-01）を、main へ入れる PR でもらうとき（dev-guideline の FLOW-11）
 */
export function evaluate(api, repo, number, { ok, screenLater = false } = {}) {
  const pr = api("GET", `repos/${repo}/pulls/${number}`);
  if (!pr) {
    throw new ToolError(`PR #${number} が見つからない`);
  }
  const head = pr.head.sha;
  const checkRuns = fetchCheckRuns(api, repo, head);
  const status = api("GET", `repos/${repo}/commits/${head}/status`);
  const checks = summarizeChecks(checkRuns, status);
  const review = latestAiReview(
    fetchAll(api, `repos/${repo}/pulls/${number}/reviews`),
  );
  const okBody = okFromBody(pr.body);
  // AI レビューが「要る」か、OK の行を読めないときも要るとする（迷ったら要る）。AI レビューがないときは、レビューの条件で止まる
  const reviewOk =
    review === null
      ? ""
      : review.okRequired === true
        ? "。AI レビューも「要る」"
        : review.okRequired === null
          ? "。AI レビューの OK の行を読めないので要るとした"
          : "";
  const reviewState = aiReviewState(pr, review);
  // AI レビューの書き手は名前でしか見分けられず、PR がワークフローを足したり変えたりすれば同じ名前で出せる。
  // そういう PR は、AI レビューが何と言っても要るとする
  // PR のコミットは 1 回だけ読み、ワークフローの守りとマージのコミットの本文の両方に使う
  const commits = readPrCommits(api, repo, number, pr.commits);
  const workflows = changedWorkflows(api, repo, number, {
    changedFiles: pr.changed_files,
    commits,
  });
  const workflowOk =
    workflows === null
      ? "。変わったファイルかコミットを読みきれず、ワークフローに触れていないと確かめられないので要るとした"
      : workflows.length > 0
        ? `。ワークフローに触れる（${workflows.slice(0, 3).join("、")}${workflows.length > 3 ? ` ほか ${workflows.length - 3} 件` : ""}）ので要るとした`
        : "";
  const okRequired = okRequiredOf({ body: pr.body, review, workflows });
  const accepted = acceptedWarnings(pr.body);
  // --ok が要るのは、OK が要る PR と、受け入れる警告がある PR。マージの道具もこの値を使う
  const okNeeded = okRequired || accepted !== null;
  const hasOk = typeof ok === "string" && ok.trim() !== "";
  // 後でもらえるのは、画面の OK だけが要る PR。本文と AI レビューの両方が、画面の項目だけを挙げているときに限る。
  // ほかの項目が書いてあるか、どちらかの要る理由を読めないときは、今もらう
  const later =
    screenLater &&
    intoRelease(pr) &&
    okBody.explicit &&
    review !== null &&
    review.okRequired !== null &&
    workflows?.length === 0 &&
    onlyScreen(section(pr.body, OK_HEADING)) &&
    onlyScreen(review.okText);
  const okText = hasOk
    ? "。--ok あり"
    : later
      ? "。画面の OK は、main へ入れる PR でもらう"
      : screenLater
        ? "。--ok がない。後でもらえるのは、release への PR で、画面（APV-01）の OK だけが要るとき。本文の欄は「要る: APV-01（理由）」の形で書く"
        : "。--ok がない";

  const conditions = [
    {
      name: "PR が開いていて、下書きでない",
      met: pr.state === "open" && !pr.draft,
      detail:
        pr.state !== "open" ? `状態は ${pr.state}` : pr.draft ? "下書き" : "",
    },
    {
      name: "自動の検査が全部合格している",
      met: checks.passed,
      detail: [
        checks.total === 0 ? "AI レビューのほかに、回った検査がない" : "",
        checks.pending.length ? `待ち: ${checks.pending.join("、")}` : "",
        checks.failed.length ? `不合格: ${checks.failed.join("、")}` : "",
      ]
        .filter(Boolean)
        .join("。"),
    },
    {
      name: "最新のコミットに対する AI レビューがあり、結果が「マージ可」（release から main の PR は、省いた知らせでもよい）",
      met: REVIEW_OUTCOME[reviewState] === "success",
      detail: {
        missing: () => "AI レビューがない",
        outdated: () =>
          `最新の AI レビューは ${review.commitId.slice(0, 7)} へのもので、先頭は ${head.slice(0, 7)}`,
        skipped: () =>
          `中身がレビュー済みの PR だけなので省いた（${review.url}）`,
        "skip-not-allowed": () =>
          "省いた知らせがあるが、release から既定のブランチへの PR ではない",
        mergeable: () => `結果は「${review.verdict}」`,
        "not-mergeable": () => `結果は「${review.verdict}」`,
      }[reviewState](),
    },
    {
      name: "「受け入れる警告」は SilMo さんが受け入れてよいと言っている",
      met: accepted === null || hasOk,
      detail:
        accepted === null
          ? "受け入れる警告はない"
          : hasOk
            ? "--ok あり"
            : "受け入れる警告があり、--ok がない",
    },
    {
      name: "OK が要る変更は、SilMo さんの OK が出ている（作る前の OK で兼ねるときは dev-guideline の ROLE-04）",
      met: !okRequired || hasOk || later,
      detail: `${okRequired ? "要る" : "要らない"}（${okBody.reason}${reviewOk}${workflowOk}）${okRequired ? okText : ""}`,
    },
    {
      name: "GitHub の上で、ぶつかりなくマージできる",
      met: pr.mergeable === true,
      detail:
        pr.mergeable === null
          ? "GitHub がまだ計算中。少し待ってからもう一度"
          : pr.mergeable === false
            ? "ぶつかりがある。base を取り込んで直す"
            : "",
    },
  ];
  return {
    pr,
    head,
    checks,
    review,
    okRequired,
    accepted,
    okNeeded,
    ok:
      okNeeded && hasOk
        ? ok.trim()
        : okRequired && later
          ? "画面（APV-01）は、main へ入れる PR でもらう"
          : null,
    commits,
    conditions,
  };
}

/**
 * PR のコミットを読む。GitHub が PR のコミットを返すのは 250 件までなので、PR が言う数（total）より少ないか、数が分からなければ complete は false。
 * 読む途中で失敗したら list は null。ワークフローの守りとマージのコミットの本文は、この 1 回の読みを使う。
 * @param {Function} api
 * @param {string} repo
 * @param {number} number
 * @param {number} [total] PR が言うコミットの数
 * @returns {{list: object[] | null, complete: boolean, total: number | null}}
 */
export function readPrCommits(api, repo, number, total) {
  const known = typeof total === "number" ? total : null;
  try {
    const list = fetchAll(api, `repos/${repo}/pulls/${number}/commits`, {
      maxPages: 3,
    });
    // 数が分からないと、GitHub が 250 件で切ったかを確かめられないので、読みきれたとしない（迷ったら要る）
    return {
      list,
      complete: known !== null && list.length >= known,
      total: known,
    };
  } catch (error) {
    if (error instanceof ToolError) {
      return { list: null, complete: false, total: known };
    }
    throw error;
  }
}

/**
 * PR が触れた、GITHUB_TOKEN で動くもの（WORKFLOW_PATHS の下）のファイルを返す。最後の差分だけでなく、PR のコミットの 1 つ 1 つも見る
 * （途中のコミットで足して、あとで消したワークフローも、そのあいだに動けるため）。名前を変えたものは前の名前も見る。
 * base を取り込んだマージのコミットも見るので、base で変わったワークフローにも当たる（迷ったら要るの向き）。
 * 見るのは、今の PR のコミットの一覧にあるコミットだけ。force push で履歴から外したコミットで足したワークフローや、
 * 別のブランチの push で動くワークフローは見分けられない（この守りの外。README の「AI レビューの見分け方」）。
 * 読みきれないとき（GitHub が全部を返さない、読む途中で失敗した）は null（確かめられないので、呼ぶ側は要るとする）。
 * @param {Function} api
 * @param {string} repo
 * @param {number} number
 * @param {{changedFiles?: number, commits?: {list: object[] | null, complete: boolean}}} [expected]
 *   PR が言う変わったファイルの数と、readPrCommits で読んだコミット（渡さないと、読みきれないとして null を返す）
 * @returns {string[] | null}
 */
export function changedWorkflows(api, repo, number, expected = {}) {
  const touched = new Set();
  const add = (files) => {
    for (const file of files) {
      for (const name of [file?.filename, file?.previous_filename]) {
        if (
          typeof name === "string" &&
          WORKFLOW_PATHS.some((prefix) => name.startsWith(prefix))
        ) {
          touched.add(name);
        }
      }
    }
  };
  try {
    const files = fetchAll(api, `repos/${repo}/pulls/${number}/files`, {
      maxPages: 30,
    });
    if (
      typeof expected.changedFiles === "number" &&
      files.length < expected.changedFiles
    ) {
      return null;
    }
    add(files);
    const commits = expected.commits;
    if (!commits || commits.list === null || !commits.complete) {
      return null;
    }
    for (const commit of commits.list) {
      add(
        fetchAll(api, `repos/${repo}/commits/${commit.sha}`, {
          maxPages: 30,
          pick: (result) => result?.files ?? [],
        }),
      );
    }
  } catch (error) {
    if (error instanceof ToolError) {
      return null;
    }
    throw error;
  }
  return [...touched];
}

/** コミットの check run を全部読む。この道は並びでなく { check_runs } の形で返る */
function fetchCheckRuns(api, repo, sha) {
  return fetchAll(api, `repos/${repo}/commits/${sha}/check-runs`, {
    maxPages: 5,
    pick: (result) => result?.check_runs ?? [],
  });
}

/** 機械では確かめられず、マージの前に人（作業する AI）が見る条件 */
export const MANUAL_CONDITIONS = [
  "仕様や作りが変わる変更は、同じ PR で仕様書と設計書を直している",
  "決定記録の書く基準に当たる決定があれば、決定記録がある",
];

/** 確かめた結果を、人が読む文にする */
export function formatConditions(conditions) {
  const lines = conditions.map(
    (condition) =>
      `${condition.met ? "✓" : "✗"} ${condition.name}${condition.detail ? `: ${condition.detail}` : ""}`,
  );
  lines.push(...MANUAL_CONDITIONS.map((text) => `- （人が見る）${text}`));
  return lines.join("\n");
}
