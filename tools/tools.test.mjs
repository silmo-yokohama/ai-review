// 仕様: README.md#作業する-ai-の道具
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { main as mergePr, EXIT_NOT_READY } from "./merge-pr.mjs";
import { main as openPr } from "./open-pr.mjs";
import { main as prStatus } from "./pr-status.mjs";
import {
  EXIT_NEEDS_DECISION,
  fileOfTitle,
  LABEL,
  main as proposalToIssue,
} from "./proposal-to-issue.mjs";
import { main as replyFindings, readReplies } from "./reply-findings.mjs";
import {
  fetchAll,
  parseOrigin,
  resolveRepo,
  ToolError,
  withFooter,
} from "./lib/github.mjs";
import {
  acceptedWarnings,
  changedWorkflows,
  latestAiReview,
  okFromBody,
  readOkWord,
  readPrCommits,
  REVIEW_OK_LABEL,
  section,
  summarizeChecks,
  AI_REVIEW_RUN,
} from "./lib/pr.mjs";
import { listThreads, resolveThread } from "./lib/threads.mjs";

const REPO = "o/r";
const HEAD = "1111111aaaaaaa";

/**
 * GitHub の偽物。道（メソッドと道）ごとに答えを決め、呼ばれたものを残す。
 * 答えが関数なら、本文を渡して呼ぶ。決めていない道は 404 にする。
 */
function fakeGitHub(routes) {
  const calls = [];
  const api = (method, path, body) => {
    calls.push({ method, path, body });
    const full = `${method} ${path}`;
    // 道は、同じか、? の前までが同じなら当たる。? を含む道は、頭が同じなら当たる
    const key = Object.keys(routes)
      .filter(
        (candidate) =>
          full === candidate ||
          full.startsWith(`${candidate}?`) ||
          (candidate.includes("?") && full.startsWith(candidate)),
      )
      .sort((a, b) => b.length - a.length)[0];
    if (key === undefined) {
      throw new ToolError(`gh api ${method} ${path} が失敗した: HTTP 404`, {
        status: 404,
      });
    }
    const answer = routes[key];
    return typeof answer === "function" ? answer(body, path) : answer;
  };
  return { api, calls };
}

function deps(api, files = {}) {
  let out = "";
  return {
    api,
    readFile: (path) => files[path],
    readOrigin: () => "git@github.com:o/r.git",
    currentBranch: () => "feature",
    write: (text) => {
      out += text;
    },
    output: () => out,
  };
}

const okBody = (value) =>
  `## 何を変えたか\n\nx\n\n## SilMo さんの OK\n\n<!-- 説明 -->\n\n要る／要らない: ${value}\n\n## 受け入れる警告\n\nなし\n`;

const aiReview = (commitId, verdict, ok = "要らない", extra = {}) => ({
  body: `## レビュー結果\n\n${verdict}\n\n対象: ${commitId}\n\n## 概要\n\n- 🚫 クリティカル: 0 件\n- ⚠️ 警告: 1 件\n- 🤔 提案: 2 件\n- SilMo さんの OK: ${ok}\n\n## その他\n\nなし\n`,
  commit_id: commitId,
  html_url: "https://example.invalid/review",
  user: { login: "github-actions[bot]", type: "Bot" },
  state: "COMMENTED",
  ...extra,
});

/** マージの条件がそろった PR の世界。上書きして条件を崩す */
function prWorld({
  body = okBody("要らない"),
  reviews = [aiReview(HEAD, "マージ可")],
  checkRuns = [{ name: "test", status: "completed", conclusion: "success" }],
  statuses = [],
  files = [{ filename: "tools/x.mjs" }],
  changedFiles = files.length,
  commitFiles = {},
  commitCount = 3,
  mergeable = true,
  state = "open",
  draft = false,
  merge = { merged: true, sha: "merged0000" },
} = {}) {
  return {
    "GET repos/o/r/pulls/5/reviews": reviews,
    "GET repos/o/r/pulls/5": {
      number: 5,
      title: "題",
      html_url: "https://example.invalid/pr/5",
      state,
      draft,
      body,
      head: { sha: HEAD },
      mergeable,
      changed_files: changedFiles,
      commits: commitCount,
    },
    "GET repos/o/r/pulls/5/files": files,
    [`GET repos/o/r/commits/${HEAD}/check-runs`]: { check_runs: checkRuns },
    [`GET repos/o/r/commits/${HEAD}/status`]: { statuses },
    "GET repos/o/r/pulls/5/ccr/review_threads": [
      { resolved: false, path: "a.js", comment_ids: [10, 11] },
      { resolved: true, path: "b.js", comment_ids: [12] },
    ],
    "GET repos/o/r/pulls/5/commits": [
      { sha: "c1", commit: { message: "feat: 足す\n\n- 中身" }, parents: [{}] },
      {
        sha: "c2",
        commit: { message: "Merge branch 'main'" },
        parents: [{}, {}],
      },
      { sha: "c3", commit: { message: "fix: 指摘を直す" }, parents: [{}] },
    ],
    ...Object.fromEntries(
      ["c1", "c2", "c3"].map((sha) => [
        `GET repos/o/r/commits/${sha}`,
        { sha, files: commitFiles[sha] ?? [{ filename: "tools/x.mjs" }] },
      ]),
    ),
    "PUT repos/o/r/pulls/5/merge": merge,
  };
}

describe("lib/github", () => {
  it("origin の URL から owner/name を読む", () => {
    assert.equal(parseOrigin("git@github.com:o/r.git\n"), "o/r");
    assert.equal(parseOrigin("https://github.com/o/r"), "o/r");
    assert.equal(parseOrigin("https://example.com/o/r.git"), null);
  });

  it("リポジトリが決まらなければエラー", () => {
    assert.throws(() => resolveRepo(undefined, () => ""), ToolError);
    assert.equal(
      resolveRepo("a/b", () => ""),
      "a/b",
    );
  });

  it("一覧はページを送って読み、取り出す関数で包みをはがし、上限を超えたらエラー", () => {
    const items = Array.from({ length: 101 }, (_, i) => i);
    const page = (path) => Number(/[?&]page=(\d+)/.exec(path)[1]);
    const api = (method, path) => ({
      runs: items.slice((page(path) - 1) * 100, page(path) * 100),
    });
    assert.equal(
      fetchAll(api, "x", { pick: (result) => result.runs }).length,
      101,
    );
    assert.throws(
      () => fetchAll(api, "x", { maxPages: 1, pick: (result) => result.runs }),
      /1 ページ（100 件）までで読みきれなかった/,
    );
  });

  it("--footer は空行をはさんで足す", () => {
    assert.equal(withFooter("本文\n", "---\nx"), "本文\n\n---\nx\n");
    assert.equal(withFooter("本文", undefined), "本文");
  });
});

describe("lib/pr", () => {
  it("見出しの下の文を、HTML のコメントを消して取り出す", () => {
    assert.equal(
      section(okBody("要る"), "SilMo さんの OK"),
      "要る／要らない: 要る",
    );
    assert.equal(section("x", "SilMo さんの OK"), null);
    assert.equal(
      section("## 受け入れる警告\n\nなし\n\n---\n_署名_\n", "受け入れる警告"),
      "なし",
    );
  });

  it("OK が要るかを本文の欄の書き出しの語で読み、迷うときは要るとする", () => {
    const read = (body) => {
      const { required, explicit } = okFromBody(body);
      return { required, explicit };
    };
    assert.deepEqual(read(okBody("要らない")), {
      required: false,
      explicit: true,
    });
    assert.deepEqual(read(okBody("要る（4 に当たる）")), {
      required: true,
      explicit: true,
    });
    // 理由の文に「要る」があっても、書き出しの語だけで読む
    assert.deepEqual(
      read(okBody("要らない。テストだけの変更で、OK が要る変更には当たらない")),
      { required: false, explicit: true },
    );
    assert.deepEqual(
      read("## SilMo さんの OK\n\n要る。\n\n- 要らない変更ではない\n"),
      { required: true, explicit: true },
    );
    assert.deepEqual(read("## SilMo さんの OK\n\n**要りません**\n"), {
      required: false,
      explicit: true,
    });
    for (const body of [
      okBody(""),
      okBody("たぶん要る"),
      "## SilMo さんの OK\n\n- 理由だけ\n",
      "本文だけ",
    ]) {
      assert.deepEqual(read(body), { required: true, explicit: false });
    }
  });

  it("OK の語は、頭の語だけで読む", () => {
    assert.equal(readOkWord("要る"), true);
    assert.equal(readOkWord("- **要ります**"), true);
    assert.equal(readOkWord("要る／要らない: 要らない"), false);
    assert.equal(readOkWord("要りません。理由"), false);
    assert.equal(readOkWord("OK が要る"), null);
    assert.equal(readOkWord(""), null);
  });

  it("受け入れる警告は、なしや空なら null", () => {
    assert.equal(acceptedWarnings(okBody("要らない")), null);
    assert.equal(
      acceptedWarnings("## 受け入れる警告\n\n- 警告 1: 理由\n"),
      "- 警告 1: 理由",
    );
  });

  it("いちばん新しい AI レビューの結果と OK を読む", () => {
    const review = latestAiReview([
      aiReview("old", "マージ不可", "要る"),
      { body: "人のレビュー", commit_id: "x" },
      aiReview(HEAD, "マージ可"),
    ]);
    assert.equal(review.commitId, HEAD);
    assert.equal(review.verdict, "マージ可");
    assert.equal(review.okRequired, false);
    assert.deepEqual(review.counts, { critical: 0, warning: 1, suggestion: 2 });
    assert.equal(latestAiReview([]), null);
  });

  it("AI レビューの OK の行は、太字の有無や言い回しが違っても頭の語で読み、ないときは null", () => {
    const withLine = (line) =>
      latestAiReview([
        {
          ...aiReview(HEAD, "マージ可"),
          body: `## レビュー結果\n\nマージ可\n\n## その他\n\n${line}\n`,
        },
      ]).okRequired;
    assert.equal(withLine("- **SilMo さんの OK:** 要ります"), true);
    assert.equal(withLine("- **SilMo さんの OK:** 要る。"), true);
    assert.equal(withLine("- SilMo さんの OK: 要らない"), false);
    assert.equal(withLine("- **SilMo さんの OK:** 要りません"), false);
    assert.equal(withLine("- **SilMo さんの OK:** 判断できない"), null);
    assert.equal(withLine("- 回した担当: 汎用"), null);
  });

  it("AI レビューのワークフローが出したものだけを AI レビューとして読む", () => {
    const fake = aiReview(HEAD, "マージ可", "要らない", {
      user: { login: "someone", type: "User" },
    });
    const sameNameUser = aiReview(HEAD, "マージ可", "要らない", {
      user: { login: "github-actions[bot]", type: "User" },
    });
    const dismissed = aiReview(HEAD, "マージ可", "要らない", {
      state: "DISMISSED",
    });
    const pending = aiReview(HEAD, "マージ可", "要らない", {
      state: "PENDING",
    });
    const otherApp = aiReview(HEAD, "マージ可", "要らない", {
      user: { login: "other-app[bot]", type: "Bot" },
    });
    const notHeading = {
      ...aiReview(HEAD, "マージ可"),
      body: "途中\n\n## レビュー結果\n\nマージ可\n\n- SilMo さんの OK: 要らない\n",
    };
    const real = aiReview("real000", "マージ不可");
    const review = latestAiReview([
      real,
      fake,
      sameNameUser,
      otherApp,
      notHeading,
      dismissed,
      pending,
    ]);
    assert.equal(review.commitId, "real000");
    assert.equal(review.verdict, "マージ不可");
    assert.equal(latestAiReview([fake]), null);
  });

  it("AI レビューの手順の結果の形に、道具が読む OK の行がある", () => {
    const prompt = readFileSync(
      new URL("../prompt/review-prompt.md", import.meta.url),
      "utf8",
    );
    assert.match(
      prompt,
      new RegExp(`^- ${REVIEW_OK_LABEL} 要る ／ 要らない`, "m"),
    );
  });

  it("検査は、待ちと不合格がなく、1 つ以上あれば合格", () => {
    assert.equal(summarizeChecks([], { statuses: [] }).passed, false);
    const result = summarizeChecks(
      [
        { name: "a", status: "in_progress" },
        { name: "b", status: "completed", conclusion: "failure" },
        { name: "c", status: "completed", conclusion: "skipped" },
      ],
      { statuses: [{ context: "d", state: "pending" }] },
    );
    assert.deepEqual(result.pending, ["a", "d"]);
    assert.deepEqual(result.failed, ["b（failure）"]);
    assert.equal(result.passed, false);
  });

  it("AI レビューの成功だけでは合格にしない。ほかの検査が 1 つあれば合格", () => {
    const review = ["review / guideline", "review / review"].map((name) => ({
      name,
      status: "completed",
      conclusion: "success",
    }));
    const only = summarizeChecks(review, { statuses: [] });
    assert.equal(only.total, 0);
    assert.equal(only.passed, false);
    const check = { name: "check", status: "completed", conclusion: "success" };
    assert.equal(summarizeChecks([...review, check], null).passed, true);
    const waiting = { name: "review / review", status: "in_progress" };
    assert.deepEqual(summarizeChecks([check, waiting], null).pending, [
      "review / review",
    ]);
    const broken = {
      name: "review / review",
      status: "completed",
      conclusion: "failure",
    };
    const failed = summarizeChecks([check, broken], null);
    assert.deepEqual(failed.failed, ["review / review（failure）"]);
    assert.equal(failed.passed, false);
  });

  it("AI レビューの判定の印は、検査の数に入れないが、待ちと不合格なら止める", () => {
    const mark = (state) => ({
      statuses: [{ context: "review / review", state }],
    });
    const only = summarizeChecks([], mark("success"));
    assert.equal(only.total, 0);
    assert.equal(only.passed, false);
    const check = { name: "check", status: "completed", conclusion: "success" };
    assert.equal(summarizeChecks([check], mark("success")).passed, true);
    assert.equal(summarizeChecks([check], mark("failure")).passed, false);
    assert.equal(summarizeChecks([check], mark("pending")).passed, false);
  });

  it("AI レビューのほかの検査が全部飛ばされていたら、合格にしない", () => {
    const run = (name, conclusion) => ({
      name,
      status: "completed",
      conclusion,
    });
    const review = run("review / review", "success");
    const skipped = run("check", "skipped");
    assert.equal(summarizeChecks([review, skipped], null).passed, false);
    const ran = run("test", "success");
    assert.equal(summarizeChecks([review, skipped, ran], null).passed, true);
  });

  it("AI レビューに似た名前の検査は、数える", () => {
    for (const name of ["review", "x / reviewer", "review / guideline-check"]) {
      const run = { name, status: "completed", conclusion: "success" };
      assert.equal(summarizeChecks([run], null).total, 1, name);
    }
  });

  it("review.yml のジョブは、どれも AI レビューの check run と見分ける", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/review.yml", import.meta.url),
      "utf8",
    );
    const jobs = workflow
      .split(/^jobs:$/m)[1]
      .match(/^ {2}[\w-]+(?=:\s*(?:#.*)?$)/gm);
    assert.deepEqual(
      jobs.map((job) => job.trim()),
      ["guideline", "review"],
    );
    for (const job of jobs) {
      assert.match(`review / ${job.trim()}`, AI_REVIEW_RUN);
    }
  });

  it("commit status も、成功以外は不合格、成功だけなら合格", () => {
    const errored = summarizeChecks([], {
      statuses: [{ context: "e", state: "error" }],
    });
    assert.deepEqual(errored.failed, ["e（error）"]);
    assert.equal(errored.passed, false);
    assert.equal(
      summarizeChecks([], { statuses: [{ context: "s", state: "success" }] })
        .passed,
      true,
    );
    assert.equal(
      summarizeChecks(
        [{ name: "n", status: "completed", conclusion: null }],
        null,
      ).passed,
      false,
    );
  });
});

describe("lib/threads", () => {
  it("ccr の道があればそれを使う", () => {
    const { api, calls } = fakeGitHub({
      "GET repos/o/r/pulls/5/ccr/review_threads": [
        { resolved: false, path: "a", comment_ids: [1] },
      ],
      "POST repos/o/r/pulls/5/ccr/comments/1/resolve": { resolved: true },
    });
    assert.deepEqual(listThreads(api, REPO, 5), [
      { resolved: false, path: "a", commentIds: [1] },
    ]);
    resolveThread(api, REPO, 5, 1);
    assert.ok(!calls.some((call) => call.path === "graphql"));
  });

  it("ccr の道がなければ（404）GraphQL で読んで畳む", () => {
    const { api, calls } = fakeGitHub({
      "POST graphql": (body) =>
        body.query.includes("mutation")
          ? { data: { resolveReviewThread: { thread: { isResolved: true } } } }
          : {
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        {
                          id: "T1",
                          isResolved: false,
                          path: "a",
                          comments: { nodes: [{ databaseId: 7 }] },
                        },
                      ],
                    },
                  },
                },
              },
            },
    });
    resolveThread(api, REPO, 5, 7);
    const mutation = calls.find((call) =>
      call.body?.query?.includes("mutation"),
    );
    assert.deepEqual(mutation.body.variables, { id: "T1" });
  });

  it("ccr のほかのエラーは GraphQL に回さず、そのまま出す", () => {
    const api = () => {
      throw new ToolError("拒まれた", { status: 403 });
    };
    assert.throws(() => listThreads(api, REPO, 5), /拒まれた/);
  });
});

describe("open-pr", () => {
  it("OK の欄がはっきりしなければ出さない", () => {
    const { api, calls } = fakeGitHub({});
    const d = deps(api, { "body.md": okBody("") });
    assert.throws(
      () => openPr(["--title", "題", "--body-file", "body.md"], d),
      /「要る」か「要らない」/,
    );
    assert.equal(calls.length, 0);
  });

  it("理由の文に「要る」があっても、書き出しが「要らない」なら欄ははっきりしているとして先へ進む", () => {
    const { api } = fakeGitHub({
      "GET repos/o/r/pulls?state=open": [{ number: 3, html_url: "u" }],
    });
    const d = deps(api, {
      "body.md": okBody("要らない。テストだけで、OK が要る変更には当たらない"),
    });
    // 欄の確かめを通り、開いている PR の確かめで止まる
    assert.throws(
      () => openPr(["--title", "題", "--body-file", "body.md"], d),
      /#3/,
    );
  });

  it("同じブランチの PR が開いていれば出さない", () => {
    const { api } = fakeGitHub({
      "GET repos/o/r/pulls?state=open": [{ number: 3, html_url: "u" }],
    });
    const d = deps(api, { "body.md": okBody("要らない") });
    assert.throws(
      () => openPr(["--title", "題", "--body-file", "body.md"], d),
      /#3/,
    );
  });

  it("今のブランチから下書きで出し、ラベルを付けてから下書きを外す", () => {
    const { api, calls } = fakeGitHub({
      "GET repos/o/r/pulls?state=open": [],
      "POST repos/o/r/pulls": {
        number: 9,
        html_url: "https://x/9",
        node_id: "N9",
      },
      "POST repos/o/r/issues/9/labels": [],
      "POST graphql": {
        data: {
          markPullRequestReadyForReview: { pullRequest: { isDraft: false } },
        },
      },
    });
    const d = deps(api, { "body.md": okBody("要る") });
    assert.equal(
      openPr(
        ["--title", " 題 ", "--body-file", "body.md", "--label", "app-change"],
        d,
      ),
      0,
    );
    const post = calls.find((call) => call.path === "repos/o/r/pulls");
    assert.deepEqual(
      { ...post.body, body: undefined },
      {
        title: "題",
        head: "feature",
        base: "main",
        draft: true,
        body: undefined,
      },
    );
    assert.ok(calls[0].path.includes(encodeURIComponent("o:feature")));
    assert.deepEqual(
      calls.slice(2).map((call) => call.path),
      [
        "repos/o/r/issues/9/labels",
        "repos/o/r/pulls/9/ccr/ready_for_review",
        "graphql",
      ],
    );
    assert.equal(calls.at(-1).body.variables.id, "N9");
    assert.match(
      d.output(),
      /#9 を下書きで出した[\s\S]*下書きを外した[\s\S]*要る/,
    );
  });

  it("--draft なら下書きのまま", () => {
    const { api, calls } = fakeGitHub({
      "GET repos/o/r/pulls?state=open": [],
      "POST repos/o/r/pulls": { number: 9, html_url: "u" },
    });
    const d = deps(api, { "body.md": okBody("要らない") });
    openPr(["--title", "題", "--body-file", "body.md", "--draft"], d);
    assert.ok(!calls.some((call) => call.path.includes("ready_for_review")));
  });

  it("知らない引数はエラー", () => {
    assert.throws(
      () =>
        openPr(
          ["--titel", "x"],
          deps(() => null),
        ),
      ToolError,
    );
  });
});

describe("reply-findings", () => {
  it("返信のファイルの形を確かめる", () => {
    assert.throws(() => readReplies("[]"), /1 件以上/);
    assert.throws(() => readReplies('[{"comment": "a", "body": "x"}]'), /数/);
    assert.throws(() => readReplies('[{"comment": 1}]'), /body/);
    assert.deepEqual(readReplies('[{"comment": "5", "body": "x"}]'), [
      { comment: 5, body: "x" },
    ]);
  });

  it("返信して畳み、失敗したものを分けて出す", () => {
    const { api, calls } = fakeGitHub({
      "POST repos/o/r/pulls/5/comments/1/replies": {},
      "POST repos/o/r/pulls/5/ccr/comments/1/resolve": {},
      "POST repos/o/r/pulls/5/comments/2/replies": {},
      "POST repos/o/r/pulls/5/ccr/comments/2/resolve": () => {
        throw new ToolError("畳めない", { status: 500 });
      },
    });
    const d = deps(api, {
      "r.json": JSON.stringify([
        { comment: 1, body: "**判断**: 妥当" },
        { comment: 2, body: "**判断**: 妥当でない" },
      ]),
      "foot.md": "---\nfoot\n",
    });
    const code = replyFindings(
      ["--pr", "5", "--file", "r.json", "--footer-file", "foot.md"],
      d,
    );
    assert.equal(code, 1);
    assert.equal(calls[0].body.body, "**判断**: 妥当\n\n---\nfoot\n");
    assert.match(d.output(), /✓ 1\n/);
    assert.match(d.output(), /2（返信は済み。--only-resolve で畳む）/);
  });

  it("--only-resolve は返信せずに畳むだけ", () => {
    const { api, calls } = fakeGitHub({
      "POST repos/o/r/pulls/5/ccr/comments/2/resolve": {},
    });
    const d = deps(api, { "r.json": '[{"comment": 2, "body": "x"}]' });
    assert.equal(
      replyFindings(["--pr", "5", "--file", "r.json", "--only-resolve"], d),
      0,
    );
    assert.deepEqual(
      calls.map((call) => call.path),
      ["repos/o/r/pulls/5/ccr/comments/2/resolve"],
    );
  });
});

describe("proposal-to-issue", () => {
  const base = {
    "GET repos/o/r/pulls/comments/20": { html_url: "https://x/c20" },
    "POST repos/o/r/pulls/5/comments/20/replies": {},
    "POST repos/o/r/pulls/5/ccr/comments/20/resolve": {},
  };
  const argv = [
    "--pr",
    "5",
    "--comment",
    "20",
    "--title",
    "src/a.ts: 名前をそろえる",
    "--body-file",
    "b.md",
  ];

  it("題のファイルの部分を読む", () => {
    assert.equal(fileOfTitle("src/a.ts: 中身"), "src/a.ts");
    assert.equal(fileOfTitle("中身だけ"), null);
  });

  it("同じファイルの issue があれば、作らずに止まる", () => {
    const { api, calls } = fakeGitHub({
      ...base,
      "GET repos/o/r/issues?labels=": [
        { number: 4, title: "src/a.ts: 別の話", state: "open" },
        { number: 6, title: "src/b.ts: 別のファイル", state: "open" },
      ],
    });
    const d = deps(api, { "b.md": "本文" });
    assert.equal(proposalToIssue(argv, d), EXIT_NEEDS_DECISION);
    assert.match(d.output(), /#4 src\/a\.ts: 別の話（開いている）/);
    assert.doesNotMatch(d.output(), /#6/);
    assert.ok(!calls.some((call) => call.method === "POST"));
  });

  it("--new で issue を作り、ラベルがなければ作り、返信して畳む", () => {
    const { api, calls } = fakeGitHub({
      ...base,
      "GET repos/o/r/issues?labels=": [
        { number: 4, title: "src/a.ts: 別の話", state: "open" },
      ],
      "POST repos/o/r/labels": {},
      "POST repos/o/r/issues": { number: 30 },
    });
    const d = deps(api, { "b.md": "本文\n" });
    assert.equal(proposalToIssue([...argv, "--new"], d), 0);
    const created = calls.find((call) => call.path === "repos/o/r/issues");
    assert.deepEqual(created.body.labels, [LABEL]);
    assert.match(
      created.body.body,
      /出た PR: #5[\s\S]*https:\/\/x\/c20[\s\S]*まだ確かめていない/,
    );
    assert.ok(calls.some((call) => call.path === "repos/o/r/labels"));
    const reply = calls.find((call) => call.path.endsWith("/replies"));
    assert.equal(reply.body.body, "issue #30 に回した");
  });

  it("--append で開いている issue にリンクを足す", () => {
    const { api, calls } = fakeGitHub({
      ...base,
      "GET repos/o/r/issues/4": { state: "open", labels: [{ name: LABEL }] },
      "POST repos/o/r/issues/4/comments": {},
    });
    const d = deps(api);
    assert.equal(
      proposalToIssue(["--pr", "5", "--comment", "20", "--append", "4"], d),
      0,
    );
    const reply = calls.find((call) => call.path.endsWith("/replies"));
    assert.equal(reply.body.body, "前からある issue #4 に足した");
  });

  it("対応しないで閉じた issue なら、そう返信する。直して閉じた issue には足さない", () => {
    const { api, calls } = fakeGitHub({
      ...base,
      "GET repos/o/r/issues/4": {
        state: "closed",
        state_reason: "not_planned",
        labels: [{ name: LABEL }],
      },
      "POST repos/o/r/issues/4/comments": {},
      "GET repos/o/r/issues/8": {
        state: "closed",
        state_reason: "completed",
        labels: [{ name: LABEL }],
      },
    });
    proposalToIssue(
      ["--pr", "5", "--comment", "20", "--append", "4"],
      deps(api),
    );
    const reply = calls.find((call) => call.path.endsWith("/replies"));
    assert.match(reply.body.body, /issue #4 で対応しないと決めた/);
    assert.throws(
      () =>
        proposalToIssue(
          ["--pr", "5", "--comment", "20", "--append", "8"],
          deps(api),
        ),
      /--new/,
    );
  });
});

describe("pr-status", () => {
  it("AI レビューを省いたときは、そう出す", () => {
    const { api } = fakeGitHub(
      prWorld({
        reviews: [
          {
            ...aiReview(HEAD, ""),
            body: "## AI レビューを省いた\n\n- SilMo さんの OK: 要らない\n",
          },
        ],
      }),
    );
    const d = deps(api);
    assert.equal(prStatus(["--pr", "5"], d), 0);
    assert.match(d.output(), /最新の AI レビュー: 省いた（1111111 で/);
  });

  it("レビュー、畳んでいない指摘、条件を出す", () => {
    const { api } = fakeGitHub(prWorld());
    const d = deps(api);
    assert.equal(prStatus(["--pr", "5"], d), 0);
    assert.match(d.output(), /最新の AI レビュー: マージ可/);
    assert.match(d.output(), /畳んでいない指摘: 1 件（a\.js 10）/);
    assert.match(d.output(), /✓ 自動の検査が全部合格している/);
  });

  it("--json で同じ中身を出す", () => {
    const { api } = fakeGitHub(prWorld());
    const d = deps(api);
    prStatus(["--pr", "5", "--json"], d);
    const summary = JSON.parse(d.output());
    assert.equal(summary.okRequired, false);
    assert.equal(summary.unresolvedThreads.length, 1);
  });
});

describe("merge-pr", () => {
  const merged = (calls) => calls.some((call) => call.method === "PUT");

  it("条件がそろえば、確かめた先頭のコミットで squash マージする", () => {
    const { api, calls } = fakeGitHub(prWorld());
    const d = deps(api);
    assert.equal(mergePr(["--pr", "5"], d), 0);
    const put = calls.find((call) => call.method === "PUT");
    assert.deepEqual(put.body, {
      merge_method: "squash",
      sha: HEAD,
      commit_title: "題 (#5)",
      commit_message: "- feat: 足す\n- fix: 指摘を直す",
    });
  });

  it("最新のコミットへの AI レビューがなければマージしない", () => {
    const { api, calls } = fakeGitHub(
      prWorld({ reviews: [aiReview("old0000", "マージ可")] }),
    );
    const d = deps(api);
    assert.equal(mergePr(["--pr", "5"], d), EXIT_NOT_READY);
    assert.match(d.output(), /✗ 最新のコミットに対する AI レビュー.*old0000/);
    assert.ok(!merged(calls));
  });

  // release から既定のブランチへの PR で、AI レビューを省いた知らせ（scripts/release-check.mjs が残す）
  const skipNotice = (commitId, ok = "要らない", extra = {}) => ({
    ...aiReview(commitId, "", ok, extra),
    body: `## AI レビューを省いた\n\n理由\n\n- SilMo さんの OK: ${ok}\n`,
  });
  const releaseWorld = (options, ref = "release/v2") => {
    const world = prWorld(options);
    const repo = { full_name: REPO, default_branch: "main" };
    const pr = world["GET repos/o/r/pulls/5"];
    pr.base = { ref: "main", repo };
    pr.head = { ...pr.head, ref, repo };
    return world;
  };

  it("release から main の PR は、最新のコミットに省いた知らせがあればマージする", () => {
    const { api } = fakeGitHub(releaseWorld({ reviews: [skipNotice(HEAD)] }));
    const d = deps(api);
    assert.equal(mergePr(["--pr", "5"], d), 0);
    assert.match(d.output(), /中身がレビュー済みの PR だけなので省いた/);
  });

  // release への PR
  const intoRelease = (ok, reviewOk = ok, options = {}) => {
    const world = prWorld({
      body: okBody(ok),
      reviews: [aiReview(HEAD, "マージ可", reviewOk)],
      ...options,
    });
    world["GET repos/o/r/pulls/5"].base = { ref: "release/v2" };
    return world;
  };

  it("release への PR は、画面の OK だけが要るなら、--screen-later で先に入れられる", () => {
    const { api, calls } = fakeGitHub(intoRelease("要る（APV-01）"));
    assert.equal(mergePr(["--pr", "5"], deps(api)), EXIT_NOT_READY);
    assert.equal(mergePr(["--pr", "5", "--screen-later"], deps(api)), 0);
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(put.body.merge_method, "squash");
    assert.match(put.body.commit_message, /画面（APV-01）は、main へ入れる PR でもらう/);
  });

  it("--screen-later は、画面の項目の名前と理由が付いていても読める", () => {
    for (const world of [
      intoRelease("要る: APV-01（画面が変わる。色、文）に当たる。", "要る（APV-01）"),
      intoRelease(
        "要る（APV-01 仕様と画面（画面を描く部品の大きい版上げ））",
        "要る（APV-01、APV-01 仕様と画面（文））",
      ),
      intoRelease("要る: APV-01（画面が変わる）。"),
    ]) {
      const { api } = fakeGitHub(world);
      assert.equal(mergePr(["--pr", "5", "--screen-later"], deps(api)), 0);
    }
  });

  it("--screen-later でも、画面のほかの OK が要るか、release への PR でなければマージしない", () => {
    const toMain = intoRelease("要る（APV-01）");
    toMain["GET repos/o/r/pulls/5"].base = { ref: "main" };
    for (const world of [
      toMain,
      intoRelease("要る（APV-01、APV-05）"),
      // 知らない番号も、画面のほかとして数える
      intoRelease("要る（APV-01、APV-15）"),
      // AI レビューが、要る理由の ID を書いていない
      intoRelease("要る（APV-01）", "要る"),
      intoRelease("要る（APV-01）", "要る（APV-02）"),
      intoRelease("要る（理由）"),
      // 本文だけが、画面のほかの OK も要るとしているか、要る理由の ID を書いていない
      intoRelease("要る（APV-01、APV-04）", "要る（APV-01）"),
      intoRelease("要る（理由）", "要る（APV-01）"),
      intoRelease("要る: APV-01（画面と、APV-04 の部品）", "要る（APV-01）"),
      // ID のない項目がある。各リポジトリが一覧に足したものなど
      intoRelease("要る（APV-01）", "要る（APV-01、ai-review を変える PR）"),
      intoRelease("要る（APV-01）", "要る（APV-01（画面）、独自の項目（理由））"),
      intoRelease("要る: APV-01（画面）と独自の項目に当たる。", "要る（APV-01）"),
      intoRelease("要る: APV-01（画面）\n\n- 独自の項目", "要る（APV-01）"),
      intoRelease("要る（APV-01）", "はっきりしない（APV-01）"),
      intoRelease("要る（APV-01）", undefined, {
        files: [{ filename: ".github/workflows/x.yml" }],
      }),
      // 受け入れる警告は、今もらう
      intoRelease("要る（APV-01）", undefined, {
        body: okBody("要る（APV-01）").replace("なし", "残す警告"),
      }),
    ]) {
      const { api, calls } = fakeGitHub(world);
      assert.equal(
        mergePr(["--pr", "5", "--screen-later"], deps(api)),
        EXIT_NOT_READY,
      );
      assert.ok(!merged(calls));
    }
  });

  it("--merge-commit は、release への PR だけをマージのコミットで入れる", () => {
    const { api, calls } = fakeGitHub(intoRelease("要らない"));
    assert.equal(mergePr(["--pr", "5", "--merge-commit"], deps(api)), 0);
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(put.body.merge_method, "merge");
    const main = fakeGitHub(prWorld());
    assert.throws(
      () => mergePr(["--pr", "5", "--merge-commit"], deps(main.api)),
      /release のブランチへの PR にだけ使える/,
    );
    assert.ok(!merged(main.calls));
  });

  it("省いた知らせがあっても、条件が崩れていればマージしない", () => {
    for (const world of [
      // release からの PR ではない
      releaseWorld({ reviews: [skipNotice(HEAD)] }, "feat/x"),
      prWorld({ reviews: [skipNotice(HEAD)] }),
      // 前のコミットへの知らせ
      releaseWorld({ reviews: [skipNotice("old0000")] }),
      // あとから手で流したレビューが「マージ不可」
      releaseWorld({
        reviews: [skipNotice(HEAD), aiReview(HEAD, "マージ不可")],
      }),
      // 書いたのが AI レビューのワークフローではない
      releaseWorld({
        reviews: [
          skipNotice(HEAD, "要らない", {
            user: { login: "someone", type: "User" },
          }),
        ],
      }),
      // 知らせが「要る」なのに --ok がない
      releaseWorld({ reviews: [skipNotice(HEAD, "要る（APV-01）")] }),
      // 自動の検査は省かない
      releaseWorld({ reviews: [skipNotice(HEAD)], checkRuns: [] }),
    ]) {
      const { api, calls } = fakeGitHub(world);
      assert.equal(mergePr(["--pr", "5"], deps(api)), EXIT_NOT_READY);
      assert.ok(!merged(calls));
    }
  });

  it("マージ不可、検査の待ちや不合格、ぶつかり、閉じた PR、下書きではマージしない", () => {
    for (const world of [
      prWorld({ reviews: [aiReview(HEAD, "マージ不可")] }),
      prWorld({ checkRuns: [{ name: "review", status: "in_progress" }] }),
      prWorld({
        checkRuns: [
          { name: "test", status: "completed", conclusion: "failure" },
        ],
      }),
      prWorld({ statuses: [{ context: "ci", state: "failure" }] }),
      prWorld({ mergeable: null }),
      prWorld({ mergeable: false }),
      prWorld({ state: "closed" }),
      prWorld({ draft: true }),
      prWorld({
        reviews: [
          aiReview(HEAD, "マージ可", "要らない", {
            user: { login: "someone", type: "User" },
          }),
        ],
      }),
      prWorld({
        reviews: [
          aiReview(HEAD, "マージ可", "要らない", {
            user: { login: "other-app[bot]", type: "Bot" },
          }),
        ],
      }),
    ]) {
      const { api, calls } = fakeGitHub(world);
      assert.equal(mergePr(["--pr", "5"], deps(api)), EXIT_NOT_READY);
      assert.ok(!merged(calls));
    }
  });

  it("OK が要る PR は、--ok がなければマージしない", () => {
    for (const world of [
      prWorld({ body: okBody("要る") }),
      prWorld({ reviews: [aiReview(HEAD, "マージ可", "要る")] }),
      prWorld({ reviews: [aiReview(HEAD, "マージ可", "要ります")] }),
      prWorld({ reviews: [aiReview(HEAD, "マージ可", "どちらとも言えない")] }),
      prWorld({ body: "欄のない本文" }),
    ]) {
      const { api, calls } = fakeGitHub(world);
      const d = deps(api);
      assert.equal(mergePr(["--pr", "5"], d), EXIT_NOT_READY);
      assert.match(d.output(), /✗ OK が要る変更/);
      assert.ok(!merged(calls));
    }
  });

  it("--ok があればマージし、OK をマージのコミットに残す", () => {
    const { api, calls } = fakeGitHub(prWorld({ body: okBody("要る") }));
    assert.equal(
      mergePr(["--pr", "5", "--ok", "12/15 のチャットで OK"], deps(api)),
      0,
    );
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(
      put.body.commit_message,
      "- feat: 足す\n- fix: 指摘を直す\n\nSilMo さんの OK: 12/15 のチャットで OK",
    );
  });

  it("受け入れる警告がある PR も --ok が要り、渡せばマージして OK を残す", () => {
    const body = okBody("要らない").replace(
      "## 受け入れる警告\n\nなし",
      "## 受け入れる警告\n\n- 警告: 理由",
    );
    const first = fakeGitHub(prWorld({ body }));
    assert.equal(mergePr(["--pr", "5"], deps(first.api)), EXIT_NOT_READY);
    assert.ok(!merged(first.calls));

    const second = fakeGitHub(prWorld({ body }));
    assert.equal(
      mergePr(["--pr", "5", "--ok", "  受け入れてよい  "], deps(second.api)),
      0,
    );
    const put = second.calls.find((call) => call.method === "PUT");
    assert.match(
      put.body.commit_message,
      /\n\nSilMo さんの OK: 受け入れてよい$/,
    );
  });

  it("ワークフローに触れる PR と、変わったファイルやコミットを読みきれない PR は、AI レビューが要らないと言っても --ok が要る", () => {
    for (const [world, why] of [
      [
        prWorld({ files: [{ filename: ".github/workflows/fake.yml" }] }),
        /ワークフローに触れる（\.github\/workflows\/fake\.yml）/,
      ],
      [
        // 途中のコミットで足して、あとのコミットで消した
        prWorld({
          commitFiles: {
            c1: [{ filename: ".github/workflows/x.yml" }],
            c3: [{ filename: ".github/workflows/x.yml" }],
          },
        }),
        /ワークフローに触れる（\.github\/workflows\/x\.yml）/,
      ],
      // どれか 1 つのコミットだけで触れても当たる（最初、base を取り込んだマージのコミット、最後）
      ...["c1", "c2", "c3"].map((sha) => [
        prWorld({
          commitFiles: { [sha]: [{ filename: `.github/actions/${sha}.yml` }] },
        }),
        new RegExp(
          `ワークフローに触れる（\\.github\\/actions\\/${sha}\\.yml）`,
        ),
      ]),
      [prWorld({ commitCount: 251 }), /ファイルかコミットを読みきれず/],
      [
        prWorld({
          files: [
            {
              filename: "docs/x.yml",
              previous_filename: ".github/actions/a/action.yml",
            },
          ],
        }),
        /\.github\/actions\/a\/action\.yml/,
      ],
      [prWorld({ changedFiles: 3001 }), /ファイルかコミットを読みきれず/],
    ]) {
      const { api, calls } = fakeGitHub(world);
      const d = deps(api);
      assert.equal(mergePr(["--pr", "5"], d), EXIT_NOT_READY);
      assert.match(d.output(), /✗ OK が要る変更/);
      assert.match(d.output(), why);
      assert.ok(!merged(calls));
    }
    // 変わったファイル、PR のコミットの一覧、1 つのコミットのどれを読む途中で失敗しても要る
    for (const route of [
      "GET repos/o/r/pulls/5/files",
      "GET repos/o/r/pulls/5/commits",
      "GET repos/o/r/commits/c2",
    ]) {
      const { api: failing, calls } = fakeGitHub({
        ...prWorld(),
        [route]: () => {
          throw new ToolError("x", { status: 502 });
        },
      });
      const d = deps(failing);
      assert.equal(mergePr(["--pr", "5"], d), EXIT_NOT_READY, route);
      assert.match(d.output(), /✗ OK が要る変更/, route);
      assert.match(d.output(), /ファイルかコミットを読みきれず/, route);
      assert.ok(!merged(calls), route);
    }
  });

  it("PR の言うコミットの数が分からないときと、コミットを渡さないときは、読みきれないとして要るとする", () => {
    const { api } = fakeGitHub(prWorld());
    const unknown = readPrCommits(api, "o/r", 5, undefined);
    assert.equal(unknown.complete, false);
    assert.equal(
      changedWorkflows(api, "o/r", 5, { changedFiles: 1, commits: unknown }),
      null,
    );
    assert.equal(changedWorkflows(api, "o/r", 5, { changedFiles: 1 }), null);
    assert.deepEqual(
      changedWorkflows(api, "o/r", 5, {
        changedFiles: 1,
        commits: readPrCommits(api, "o/r", 5, 3),
      }),
      [],
    );

    const world = prWorld();
    delete world["GET repos/o/r/pulls/5"].commits;
    const { api: noCount, calls } = fakeGitHub(world);
    const d = deps(noCount);
    assert.equal(mergePr(["--pr", "5"], d), EXIT_NOT_READY);
    assert.match(d.output(), /ファイルかコミットを読みきれず/);
    assert.ok(!merged(calls));
    assert.equal(mergePr(["--pr", "5", "--ok", "OK"], d), 0);
    assert.match(
      calls.find((call) => call.method === "PUT").body.commit_message,
      /- （PR のコミットの数が分からず、全部を読めたか確かめられなかった）\n\nSilMo さんの OK: OK$/,
    );
  });

  it("PR のコミットは 1 回だけ読み、読みきれなかったことをマージのコミットに書く", () => {
    const { api, calls } = fakeGitHub(prWorld({ commitCount: 251 }));
    assert.equal(mergePr(["--pr", "5", "--ok", "OK"], deps(api)), 0);
    assert.equal(
      calls.filter((call) => call.path.startsWith("repos/o/r/pulls/5/commits"))
        .length,
      1,
    );
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(
      put.body.commit_message,
      "- feat: 足す\n- fix: 指摘を直す\n- ほか 248 件（GitHub が返すのは 250 件までで、読みきれなかった）\n\nSilMo さんの OK: OK",
    );
  });

  it("--ok が空白だけなら、OK がないとしてマージしない", () => {
    const { api, calls } = fakeGitHub(prWorld({ body: okBody("要る") }));
    assert.equal(
      mergePr(["--pr", "5", "--ok", "  "], deps(api)),
      EXIT_NOT_READY,
    );
    assert.ok(!merged(calls));
  });

  it("OK が要らない PR では、--ok を渡してもコミットに残さない", () => {
    const { api, calls } = fakeGitHub(prWorld());
    assert.equal(mergePr(["--pr", "5", "--ok", "念のため"], deps(api)), 0);
    const put = calls.find((call) => call.method === "PUT");
    assert.equal(put.body.commit_message, "- feat: 足す\n- fix: 指摘を直す");
  });

  it("GitHub がマージしなかったと返せば、エラーにする", () => {
    const { api } = fakeGitHub(
      prWorld({ merge: { merged: false, message: "だめ" } }),
    );
    assert.throws(() => mergePr(["--pr", "5"], deps(api)), /だめ/);
  });

  it("--dry-run はマージしない", () => {
    const { api, calls } = fakeGitHub(prWorld());
    assert.equal(mergePr(["--pr", "5", "--dry-run"], deps(api)), 0);
    assert.ok(!merged(calls));
  });

  it("GitHub がマージを断れば、エラーにする", () => {
    const { api } = fakeGitHub(
      prWorld({
        merge: () => {
          throw new ToolError("x", { status: 409 });
        },
      }),
    );
    assert.throws(() => mergePr(["--pr", "5"], deps(api)), /push があった/);
  });
});
