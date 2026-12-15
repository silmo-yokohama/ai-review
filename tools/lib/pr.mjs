// 仕様: README.md#作業する-ai-の道具
// PR の本文、AI レビュー、自動の検査を読み、共通のマージの条件（rules/workflow.md#マージの条件）を確かめる。
// 条件を足したり減らしたりはしない。機械で確かめられない条件（仕様書と決定記録）は、確かめた結果に「人が見る」として残す。

import { fetchAll, ToolError } from "./github.mjs";

const REVIEW_HEADING = "## レビュー結果";
const OK_HEADING = "SilMo さんの OK";
const ACCEPTED_HEADING = "受け入れる警告";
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
 * 本文の「SilMo さんの OK」から、OK が要るかを読む。欄がない、どちらとも書いていない、両方書いてあるときは要るとする
 * （共通の決まりの「迷ったら要る」）。ひな形の「要る／要らない:」の語は読まない。
 * @returns {{required: boolean, reason: string}}
 */
export function okFromBody(body) {
  const text = section(body, OK_HEADING);
  if (text === null) {
    return { required: true, reason: "本文に「SilMo さんの OK」の欄がない" };
  }
  const plain = text.replaceAll("要る／要らない", "");
  const needs = plain.includes("要る");
  const notNeeded = plain.includes("要らない");
  if (needs && !notNeeded) {
    return { required: true, reason: "本文の欄が「要る」" };
  }
  if (notNeeded && !needs) {
    return { required: false, reason: "本文の欄が「要らない」" };
  }
  return {
    required: true,
    reason: needs
      ? "本文の欄に「要る」と「要らない」の両方がある"
      : "本文の欄に「要る」も「要らない」もない",
  };
}

/** 本文の「受け入れる警告」に、警告が書いてあるか。欄がない、空、「なし」なら書いていない */
export function acceptedWarnings(body) {
  const text = section(body, ACCEPTED_HEADING);
  return text !== null && text !== "" && text !== "なし" ? text : null;
}

/**
 * PR のレビューから、いちばん新しい AI レビューを読む。AI レビューは本文が「## レビュー結果」で始まる。
 * @returns {null | {commitId: string, verdict: string, okRequired: boolean | null, counts: Record<string, number>, url: string}}
 */
export function latestAiReview(reviews) {
  const ai = reviews.filter((review) =>
    String(review.body ?? "").startsWith(REVIEW_HEADING),
  );
  const last = ai.at(-1);
  if (!last) {
    return null;
  }
  const body = String(last.body);
  const verdict =
    body
      .slice(REVIEW_HEADING.length)
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? "";
  const ok = /\*\*SilMo さんの OK:\*\*\s*(要らない|要る)/.exec(body)?.[1];
  const count = (label) =>
    Number(new RegExp(`${label}: (\\d+) 件`).exec(body)?.[1] ?? 0);
  return {
    commitId: last.commit_id,
    verdict,
    okRequired: ok === undefined ? null : ok === "要る",
    counts: {
      critical: count("クリティカル"),
      warning: count("警告"),
      suggestion: count("提案"),
    },
    url: last.html_url,
  };
}

/**
 * コミットの自動の検査をまとめる。待っているもの、落ちたものの名前を返す。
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
  const total = checkRuns.length + (combinedStatus?.statuses ?? []).length;
  return {
    passed: pending.length === 0 && failed.length === 0 && total > 0,
    pending,
    failed,
    total,
  };
}

/**
 * PR を GitHub から読み、マージの条件を 1 つずつ確かめる。
 * @param {Function} api
 * @param {string} repo
 * @param {number} number
 * @param {{ok?: string}} [options] ok は SilMo さんの OK（言葉か、それがある場所）
 */
export function evaluate(api, repo, number, { ok } = {}) {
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
  const okRequired = okBody.required || review?.okRequired === true;
  const accepted = acceptedWarnings(pr.body);
  const hasOk = typeof ok === "string" && ok.trim() !== "";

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
        checks.total === 0 ? "検査がまだない" : "",
        checks.pending.length ? `待ち: ${checks.pending.join("、")}` : "",
        checks.failed.length ? `不合格: ${checks.failed.join("、")}` : "",
      ]
        .filter(Boolean)
        .join("。"),
    },
    {
      name: "最新のコミットに対する AI レビューがあり、結果が「マージ可」",
      met:
        review !== null &&
        review.commitId === head &&
        review.verdict === "マージ可",
      detail:
        review === null
          ? "AI レビューがない"
          : review.commitId !== head
            ? `最新の AI レビューは ${review.commitId.slice(0, 7)} へのもので、先頭は ${head.slice(0, 7)}`
            : `結果は「${review.verdict}」`,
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
      name: "OK が要る変更は、SilMo さんがマージに OK を出している",
      met: !okRequired || hasOk,
      detail: `${okRequired ? "要る" : "要らない"}（${okBody.reason}${review?.okRequired === true ? "。AI レビューも「要る」" : ""}）${okRequired ? (hasOk ? "。--ok あり" : "。--ok がない") : ""}`,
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
  return { pr, head, checks, review, okRequired, accepted, conditions };
}

/** コミットの check run を全部読む。この道は並びでなく { check_runs } の形で返る */
function fetchCheckRuns(api, repo, sha) {
  const runs = [];
  for (let page = 1; page <= 5; page += 1) {
    const result = api(
      "GET",
      `repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`,
    );
    const batch = result?.check_runs ?? [];
    runs.push(...batch);
    if (batch.length < 100) {
      return runs;
    }
  }
  throw new ToolError("check run を 500 件までで読みきれなかった");
}

/** 機械では確かめられず、マージの前に人（作業する AI）が見る条件 */
export const MANUAL_CONDITIONS = [
  "仕様が変わる変更は、同じ PR で仕様書を直している",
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
