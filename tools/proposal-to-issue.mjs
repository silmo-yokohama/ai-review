// 仕様: README.md#作業する-ai-の道具
// AI レビューの提案を 1 件、issue に回す（docs/handling-findings.md の「提案を issue に回す」）。
// 同じファイルの「AI レビューの提案」の issue があれば、作らずに一覧を出して止まる。同じ趣旨かは作業する AI が読んで決め、
// 同じなら --append 番号でその issue にリンクを足し、違えば --new で作る。最後に提案のコメントに返信して畳む。
// 使い方: node tools/proposal-to-issue.mjs --pr 番号 --comment 提案のコメントの番号 --title "ファイル: 中身" --body-file 本文.md
//         [--append issue の番号 | --new] [--footer-file 文.md] [--repo owner/name]

import { parse, runIfMain } from "./lib/cli.mjs";
import {
  commentId,
  fetchAll,
  prNumber,
  resolveRepo,
  ToolError,
  withFooter,
} from "./lib/github.mjs";
import { resolveThread } from "./lib/threads.mjs";

export const LABEL = "AI レビューの提案";
const LABEL_COLOR = "c5def5";
const USAGE =
  'node tools/proposal-to-issue.mjs --pr 番号 --comment 番号 --title "ファイル: 中身" --body-file 本文.md [--append 番号 | --new] [--footer-file 文.md] [--repo owner/name]';
// 同じファイルの issue があって、どうするかを決めていないとき
export const EXIT_NEEDS_DECISION = 3;

/** 題の「ファイル: 中身」から、ファイルの部分を取り出す */
export function fileOfTitle(title) {
  const index = title.indexOf(": ");
  return index > 0 ? title.slice(0, index).trim() : null;
}

export function main(argv, deps) {
  const args = parse(
    argv,
    {
      repo: { type: "string" },
      pr: { type: "string" },
      comment: { type: "string" },
      title: { type: "string" },
      "body-file": { type: "string" },
      append: { type: "string" },
      new: { type: "boolean", default: false },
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
  const comment = commentId(args.comment, "--comment");
  if (args.append !== undefined && args.new) {
    throw new ToolError("--append と --new は一緒に使えない");
  }
  const appendTo =
    args.append === undefined ? null : commentId(args.append, "--append");
  const { api, write } = deps;
  const source = api("GET", `repos/${repo}/pulls/comments/${comment}`);
  const links = `- 出た PR: #${number}\n- 指摘のコメント: ${source.html_url}`;

  let issueNumber;
  let replyText;
  if (appendTo !== null) {
    const issue = api("GET", `repos/${repo}/issues/${appendTo}`);
    if (!(issue.labels ?? []).some((label) => label.name === LABEL)) {
      throw new ToolError(`#${appendTo} は「${LABEL}」の issue ではない`);
    }
    if (issue.state === "closed" && issue.state_reason !== "not_planned") {
      throw new ToolError(
        `#${appendTo} は「完了」で閉じてある（直ったか、当てはまらなくなった）。同じ提案がまた出たなら --new で作る`,
      );
    }
    api("POST", `repos/${repo}/issues/${appendTo}/comments`, {
      body: withFooter(`同じ趣旨の提案がまた出た。\n\n${links}`, footer),
    });
    issueNumber = appendTo;
    replyText =
      issue.state === "closed"
        ? `issue #${appendTo} で対応しないと決めた（リンクを足した）`
        : `前からある issue #${appendTo} に足した`;
  } else {
    const title = (args.title ?? "").trim();
    const file = fileOfTitle(title);
    if (!file || !args["body-file"]) {
      throw new ToolError(
        `--title を「ファイル: 中身」の形で付け、--body-file を付ける\n使い方: ${USAGE}`,
      );
    }
    const body = deps.readFile(args["body-file"]);
    const same = fetchAll(
      api,
      `repos/${repo}/issues?labels=${encodeURIComponent(LABEL)}&state=all`,
    ).filter(
      (issue) => !issue.pull_request && fileOfTitle(issue.title) === file,
    );
    if (same.length > 0 && !args.new) {
      write(
        [
          `同じファイル（${file}）の「${LABEL}」の issue がある。読んで、同じ趣旨なら --append 番号、違うか、同じ趣旨でも「完了」で閉じてあれば --new を付けてもう一度流す。`,
          ...same.map(
            (issue) =>
              `- #${issue.number} ${issue.title}（${issue.state === "open" ? "開いている" : issue.state_reason === "not_planned" ? "「対応しない」で閉じた" : "「完了」で閉じた"}）`,
          ),
          "",
        ].join("\n"),
      );
      return EXIT_NEEDS_DECISION;
    }
    ensureLabel(api, repo);
    const issue = api("POST", `repos/${repo}/issues`, {
      title,
      labels: [LABEL],
      body: withFooter(
        `${body.trimEnd()}\n\n${links}\n\n妥当かどうかは、まだ確かめていない。棚卸しで、そのときの main に照らして決める。`,
        footer,
      ),
    });
    issueNumber = issue.number;
    replyText = `issue #${issue.number} に回した`;
  }

  api("POST", `repos/${repo}/pulls/${number}/comments/${comment}/replies`, {
    body: withFooter(replyText, footer),
  });
  resolveThread(api, repo, number, comment);
  write(`#${issueNumber}: ${replyText}。提案のコメントに返信して畳んだ\n`);
  return 0;
}

/** ラベルがなければ作る */
function ensureLabel(api, repo) {
  try {
    api("GET", `repos/${repo}/labels/${encodeURIComponent(LABEL)}`);
  } catch (error) {
    if (!(error instanceof ToolError && error.status === 404)) {
      throw error;
    }
    api("POST", `repos/${repo}/labels`, { name: LABEL, color: LABEL_COLOR });
  }
}

runIfMain(import.meta.url, main);
