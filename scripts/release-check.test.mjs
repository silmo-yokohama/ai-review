// 仕様: README.md#release-から-main-の-pr-で省く条件
// git は、その場で作る本物のリポジトリで動かす。GitHub だけを偽物にする。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ToolError } from "../tools/lib/github.mjs";
import { latestAiReview } from "../tools/lib/pr.mjs";
import { gitIn, main, MAX_CALLS, MAX_COMMITS } from "./release-check.mjs";

const REPO = "o/r";
const RELEASE = "release/v2";
const PR = 99;
const BOT = { login: "github-actions[bot]", type: "Bot" };
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true })));

/** main と release を持つ本物のリポジトリ。origin/ の ref は、PR を出したときの checkout と同じ形で置く */
function repository() {
  const dir = mkdtempSync(join(tmpdir(), "release-check-"));
  dirs.push(dir);
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  const commit = (files, message = "変える") => {
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(dir, name), text);
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  commit({ "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n" });
  git("branch", RELEASE);
  const on = (branch, files) => {
    git("checkout", "-q", branch);
    return commit(files);
  };
  /** main を release に取り込む。ぶつかったら、resolve の中身で直す */
  const takeMain = (resolve, options = []) => {
    git("checkout", "-q", RELEASE);
    try {
      git("merge", "-q", "--no-ff", ...options, "main", "-m", "main を取り込む");
    } catch {
      // ぶつかったときは、下で直してコミットする
    }
    return resolve ? commit(resolve) : git("rev-parse", "HEAD");
  };
  return { dir, git, on, takeMain };
}

const review = (sha, { verdict = "マージ可", ok = "要らない", ...extra } = {}) => ({
  body: `## レビュー結果\n\n${verdict}\n\n- SilMo さんの OK: ${ok}\n`,
  commit_id: sha,
  user: BOT,
  state: "COMMENTED",
  ...extra,
});

/** release に squash で入った PR。mergedAs は、squash でできたコミット */
const pull = (number, mergedAs, extra = {}) => ({
  number,
  merged_at: "2026-12-27T00:00:00Z",
  merge_commit_sha: mergedAs,
  base: { ref: RELEASE, repo: { full_name: REPO } },
  head: { sha: `head${number}` },
  body: "## SilMo さんの OK\n\n要らない: 当たらない\n",
  changed_files: 1,
  commits: 1,
  reviews: [review(`head${number}`)],
  files: [{ filename: "a.txt" }],
  ...extra,
});

/** GitHub の偽物。決めていない道は 404 にする */
function github(repo, pulls, { reviews = [], pr = {}, post, activity = {} } = {}) {
  const head = repo.git("rev-parse", RELEASE);
  repo.git("update-ref", "refs/remotes/origin/main", "main");
  const posted = [];
  const routes = {
    [`pulls/${PR}`]: {
      base: { ref: "main", repo: { full_name: REPO, default_branch: "main" } },
      head: { ref: RELEASE, sha: head, repo: { full_name: REPO } },
      ...pr,
    },
    [`pulls/${PR}/reviews`]: reviews,
  };
  for (const item of pulls) {
    const {
      reviews: itemReviews,
      files,
      events = [],
      list = [{ sha: `c${item.number}` }],
      ...rest
    } = item;
    routes[`commits/${item.merge_commit_sha}/pulls`] = [rest];
    routes[`pulls/${item.number}`] = rest;
    routes[`pulls/${item.number}/reviews`] = itemReviews;
    routes[`pulls/${item.number}/files`] = files;
    routes[`pulls/${item.number}/commits`] = list;
    routes[`issues/${item.number}/events`] = events;
    for (const { sha } of list) routes[`commits/${sha}`] = { files };
  }
  const api = (method, path, body) => {
    if (path.startsWith(`repos/${REPO}/activity?`)) {
      const query = new URLSearchParams(path.split("?")[1]);
      assert.equal(query.get("ref"), `refs/heads/${RELEASE}`);
      const type = query.get("activity_type");
      return type in activity ? activity[type] : [];
    }
    const key = path.replace(`repos/${REPO}/`, "").split("?")[0];
    if (method === "POST") {
      if (post) post();
      posted.push({ key, body });
      return {};
    }
    // コミットに PR がないとき、GitHub は空の並びを返す
    if (!(key in routes) && key.endsWith("/pulls")) return [];
    if (routes[key] === undefined) throw new ToolError(`${key}: 404`, { status: 404 });
    return routes[key];
  };
  return { api, head, posted };
}

function check(repo, pulls, options = {}) {
  const { api, head, posted } = github(repo, pulls, options);
  let output = "";
  let summary = "";
  const args = [REPO, String(PR), options.head ?? head, repo.dir];
  const result = main([...args, ...(options.flags ?? [])], {
    api,
    git: gitIn(repo.dir),
    judge: options.judge ?? (() => ({ result: { approval: [] } })),
    write: () => {},
    output: (text) => (output += text),
    summary: (text) => (summary += text),
  });
  assert.equal(output, `skip=${result.skip}\n`);
  return { ...result, posted, summary, head };
}

/** 省かないと決め、知らせも残さず、理由に reason が入っていること */
function assertReviewed(result, reason) {
  assert.equal(result.skip, false);
  assert.deepEqual(result.posted, []);
  assert.match(result.reasons.join("\n"), reason);
  assert.match(result.summary, /## AI レビューを省かない/);
}

describe("release-check: 省く", () => {
  it("レビュー済みの PR と、ぶつかりのない main の取り込みだけなら省き、知らせを残す", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    repo.on("main", { "a.txt": "0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n" });
    repo.takeMain();
    const two = repo.on(RELEASE, { "c.txt": "c" });
    const result = check(repo, [pull(2, two), pull(1, one)]);
    assert.equal(result.skip, true);
    assert.equal(result.posted.length, 1);
    const [{ key, body }] = result.posted;
    assert.equal(key, `pulls/${PR}/reviews`);
    assert.equal(body.event, "COMMENT");
    assert.equal(body.commit_id, result.head);
    assert.match(body.body, /^## AI レビューを省いた\n/);
    assert.match(body.body, /レビュー済みの PR: 2 件（#1、#2）/);
    assert.match(body.body, /取り込み: 1 件/);
    assert.match(result.summary, /## AI レビューを省いた/);
    // 作業する AI の道具が、この知らせを読める
    const read = latestAiReview([
      { ...body, user: BOT, state: "COMMENTED" },
    ]);
    assert.equal(read.skipped, true);
    assert.equal(read.verdict, "");
    assert.equal(read.okRequired, false);
  });

  it("同じところを両方で変えても、git が自動でまとめられれば省く", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\nR\n" });
    repo.on("main", { "a.txt": "M\n2\n3\n4\n5\n6\n7\n8\n9\n" });
    repo.takeMain();
    assert.equal(check(repo, [pull(1, one)]).skip, true);
  });

  it("同じコミットに知らせがあれば、省いたまま、2 つ目は残さない", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const result = check(repo, [pull(1, one)], {
      reviews: [
        { ...review(one), body: "## AI レビューを省いた\n", commit_id: one },
      ],
    });
    assert.equal(result.skip, true);
    assert.deepEqual(result.posted, []);
  });

  it("前のコミットへの知らせだけなら、今のコミットに残し直す", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const result = check(repo, [pull(1, one)], {
      reviews: [
        { ...review("old"), body: "## AI レビューを省いた\n" },
      ],
    });
    assert.equal(result.skip, true);
    assert.equal(result.posted.length, 1);
    assert.equal(result.posted[0].body.commit_id, result.head);
  });

  it("--dry-run なら、省くと決めても知らせを残さない", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const result = check(repo, [pull(1, one)], { flags: ["--dry-run"] });
    assert.equal(result.skip, true);
    assert.deepEqual(result.posted, []);
    assert.match(result.summary, /## AI レビューを省いた/);
  });
});

describe("release-check: SilMo さんの OK", () => {
  const okLine = (pulls, options) => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const { posted } = check(repo, pulls(one), options);
    return latestAiReview([
      { ...posted[0].body, user: BOT, state: "COMMENTED" },
    ]).okRequired;
  };

  it("中の PR の本文か AI レビューが、1 つでも「要る」か読めなければ、要る", () => {
    for (const body of ["## SilMo さんの OK\n\n要る: APV-01\n", null]) {
      assert.equal(okLine((sha) => [pull(1, sha, { body })]), true);
    }
    for (const ok of ["要る（APV-01）", "はっきりしない"]) {
      assert.equal(
        okLine((sha) => [pull(1, sha, { reviews: [review("head1", { ok })] })]),
        true,
      );
    }
  });

  it("一覧の機械の判定で当たるか、判定できなければ、要る", () => {
    const pulls = (sha) => [pull(1, sha)];
    assert.equal(
      okLine(pulls, {
        judge: () => ({ result: { approval: [{ item: "APV-02" }] } }),
      }),
      true,
    );
    assert.equal(
      okLine(pulls, {
        judge: () => {
          throw new Error("一覧がない");
        },
      }),
      true,
    );
  });

  it("中の PR がワークフローに触れるか、確かめきれなければ、要る", () => {
    const files = [{ filename: ".github/workflows/x.yml" }];
    assert.equal(okLine((sha) => [pull(1, sha, { files })]), true);
    assert.equal(okLine((sha) => [pull(1, sha, { changed_files: 5 })]), true);
  });
});

describe("release-check: 省かない", () => {
  it("release に直接入れたコミットがある", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    repo.on(RELEASE, { "c.txt": "直接" });
    assertReviewed(check(repo, [pull(1, one)]), /squash で入った PR のコミットではない/);
  });

  it("ぶつかりを直した取り込みがある", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "a.txt": "R\n" });
    repo.on("main", { "a.txt": "M\n" });
    repo.takeMain({ "a.txt": "直した\n" });
    assertReviewed(check(repo, [pull(1, one)]), /ぶつかりを直した取り込み/);
  });

  it("ぶつかりのない取り込みに、手で変えたものを混ぜた", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    repo.on("main", { "c.txt": "c" });
    repo.takeMain({ "d.txt": "混ぜた" }, ["--no-commit"]);
    assertReviewed(check(repo, [pull(1, one)]), /自動のマージと中身が違う/);
  });

  it("main の変更を捨てた取り込みがある（-s ours）", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    repo.on("main", { "c.txt": "c" });
    repo.takeMain(undefined, ["-s", "ours"]);
    assertReviewed(check(repo, [pull(1, one)]), /自動のマージと中身が違う/);
  });

  it("main を取り込んでぶつかりを直した PR を、squash で入れた", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "a.txt": "R\n" });
    const onMain = repo.on("main", { "a.txt": "M\n" });
    // 中のブランチでの取り込みは、squash の 1 コミットになって、親から見分けられない
    const squashed = repo.on(RELEASE, { "a.txt": "直した\n" });
    const list = [{ sha: onMain }, { sha: "c2" }];
    assertReviewed(
      check(repo, [pull(1, one), pull(2, squashed, { list, commits: 2 })]),
      /#2 は、既定のブランチの取り込みを squash で入れた/,
    );
  });

  it("中の PR のコミットを読みきれない", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    assertReviewed(
      check(repo, [pull(1, one, { commits: 300 })]),
      /#1 のコミットを読みきれない/,
    );
  });

  it("中の PR の入れ先が変わったことがある（いつ変わったかは見ない）", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const having = (event) =>
      check(repo, [pull(1, one, { events: [{ event }] })]);
    for (const event of [
      "base_ref_changed",
      "base_ref_force_pushed",
      "automatic_base_change_succeeded",
    ]) {
      assertReviewed(having(event), /#1 は、入れ先が変わったことがある/);
    }
    // ほかの出来事は関わらない
    assert.equal(having("labeled").skip, true);
    assert.equal(having("head_ref_force_pushed").skip, true);
  });

  it("release を force push したか、消したことがある。動きを読めないときも省かない", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    for (const type of ["force_push", "branch_deletion"]) {
      assertReviewed(
        check(repo, [pull(1, one)], {
          activity: { [type]: [{ activity_type: type }] },
        }),
        /force push したか、消したことがある/,
      );
    }
    assertReviewed(
      check(repo, [pull(1, one)], { activity: { force_push: null } }),
      /ブランチの動きを読めない/,
    );
  });

  it("GitHub の API を呼ぶ回数が、上限を超える", () => {
    const repo = repository();
    // 中の PR のコミットが多いと、ワークフローに触れたかを見る回数が増える
    const list = Array.from({ length: 99 }, (_, i) => ({ sha: `x${i}` }));
    const pulls = (count) =>
      Array.from({ length: count }, (_, i) =>
        pull(i + 1, repo.on(RELEASE, { "b.txt": `${i}` }), {
          list,
          commits: list.length,
        }),
      );
    const few = pulls(2);
    assert.equal(check(repo, few).skip, true);
    const many = [...few, ...pulls(Math.ceil(MAX_CALLS / list.length))];
    assertReviewed(check(repo, many), /呼ぶ回数が、上限の/);
  });

  it("main のほかのブランチを取り込んだ", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    repo.git("checkout", "-q", "-b", "feat/x", "main");
    repo.on("feat/x", { "x.txt": "x" });
    repo.git("checkout", "-q", RELEASE);
    repo.git("merge", "-q", "--no-ff", "feat/x", "-m", "x");
    assertReviewed(check(repo, [pull(1, one)]), /既定のブランチのほかを取り込んだ/);
  });

  it("中の PR に、最後のコミットへの「マージ可」の AI レビューがない", () => {
    for (const [reviews, reason] of [
      [[], /#1 に AI レビューがない/],
      [[review("old")], /#1 の最後のコミットに AI レビューがない/],
      [[review("head1", { verdict: "マージ不可" })], /「マージ可」でない/],
      // いちばん新しいものを見る
      [
        [review("head1"), review("head1", { verdict: "マージ不可" })],
        /「マージ可」でない/,
      ],
      [[review("head1", { state: "DISMISSED" })], /#1 に AI レビューがない/],
      [
        [review("head1", { user: { login: "someone", type: "User" } })],
        /#1 に AI レビューがない/,
      ],
      [
        [{ ...review("head1"), body: "## AI レビューを省いた\n" }],
        /#1 に AI レビューがない/,
      ],
    ]) {
      const repo = repository();
      const one = repo.on(RELEASE, { "b.txt": "b" });
      assertReviewed(check(repo, [pull(1, one, { reviews })]), reason);
    }
  });

  it("コミットに付く PR が、この release に squash で入ったものではない", () => {
    for (const extra of [
      { merged_at: null },
      { base: { ref: "main", repo: { full_name: REPO } } },
      { base: { ref: RELEASE, repo: { full_name: "x/y" } } },
    ]) {
      const repo = repository();
      const one = repo.on(RELEASE, { "b.txt": "b" });
      assertReviewed(
        check(repo, [pull(1, one, extra)]),
        /squash で入った PR のコミットではない/,
      );
    }
    // PR のコミットを、そのまま release に入れた（rebase など）。最後のコミットだけが merge_commit_sha と同じになる
    const repo = repository();
    const first = repo.on(RELEASE, { "b.txt": "b" });
    const last = repo.on(RELEASE, { "c.txt": "c" });
    const result = check(repo, [pull(1, last)]);
    assertReviewed(result, new RegExp(first.slice(0, 7)));
  });

  it("この PR に AI レビューが一度でも出ている", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    for (const verdict of ["マージ不可", "マージ可"]) {
      assertReviewed(
        check(repo, [pull(1, one)], { reviews: [review("old", { verdict })] }),
        /もう AI レビューが出ている/,
      );
    }
  });

  it("release から既定のブランチへの PR ではない、head が変わった", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const base = { ref: "main", repo: { full_name: REPO, default_branch: "main" } };
    const head = { ref: RELEASE, sha: one, repo: { full_name: REPO } };
    const notRelease = /release から既定のブランチへの PR ではない/;
    for (const [pr, reason] of [
      [{ head: { ...head, ref: "feat/x" } }, notRelease],
      [{ head: { ...head, ref: "release/a/b" } }, notRelease],
      [{ head: { ...head, repo: { full_name: "fork/r" } } }, notRelease],
      [{ base: { ...base, ref: "release/v1" } }, notRelease],
      [{ head: { ...head, sha: "f".repeat(40) } }, /新しいコミットが入った/],
    ]) {
      assertReviewed(check(repo, [pull(1, one)], { pr }), reason);
    }
  });

  it("コミットがない、多すぎる、形が違う", () => {
    const repo = repository();
    assertReviewed(check(repo, []), /確かめるコミットがない/);
    assertReviewed(check(repo, [], { head: "--all" }), /形が正しくない/);
    const tree = repo.git("rev-parse", `${RELEASE}^{tree}`);
    let tip = repo.git("rev-parse", RELEASE);
    const add = () => {
      tip = repo.git("commit-tree", tree, "-p", tip, "-m", "空");
      repo.git("update-ref", `refs/heads/${RELEASE}`, tip);
    };
    for (let i = 0; i < MAX_COMMITS; i += 1) add();
    // ちょうど上限なら、1 つずつ確かめる
    const full = check(repo, []);
    assertReviewed(full, /squash で入った PR のコミットではない/);
    assert.equal(full.reasons.length, MAX_COMMITS);
    add();
    assertReviewed(check(repo, []), /コミットが \d+ 個あり、確かめる上限の/);
  });

  it("リポジトリの形が違えば、GitHub を読まない", () => {
    for (const name of ["", "o", "o/r/../x", "o/r?x=1"]) {
      let calls = 0;
      const result = main([name, String(PR), "a".repeat(40)], {
        api: () => (calls += 1),
        write: () => {},
        output: () => {},
        summary: () => {},
      });
      assert.equal(result.skip, false);
      assert.match(result.reasons.join("\n"), /リポジトリの形が正しくない/);
      assert.equal(calls, 0, name);
    }
  });

  it("途中で失敗したとき、知らせを残せなかったときも、省かない", () => {
    const repo = repository();
    const one = repo.on(RELEASE, { "b.txt": "b" });
    const broken = pull(1, one);
    delete broken.reviews;
    assertReviewed(check(repo, [broken]), /確かめられなかった/);
    assertReviewed(
      check(repo, [pull(1, one)], {
        post: () => {
          throw new Error("HTTP 403");
        },
      }),
      /確かめられなかった: HTTP 403/,
    );
  });
});

describe("review.yml と release-check のつなぎ", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/review.yml", import.meta.url),
    "utf8",
  );

  it("省けるかを確かめたあとのステップは、どれも「省く」のときだけ飛ばす", () => {
    // ステップの始まり（6 つの空白と -）で分ける
    const steps = workflow.split(/\n(?= {6}- )/);
    const at = steps.findIndex((step) => step.includes("id: release\n"));
    assert.ok(at > 0);
    assert.match(steps[at], /\n {8}continue-on-error: true\n/);
    const rest = steps.slice(at + 1);
    assert.equal(rest.length, 5);
    for (const step of rest) {
      assert.match(step, /\n {8}if: steps\.release\.outputs\.skip != 'true'\n/);
    }
  });

  it("action の入力の名前が、ワークフローの渡す名前とそろっている", () => {
    const action = readFileSync(
      new URL("../release-check/action.yml", import.meta.url),
      "utf8",
    );
    const inputs = action.slice(action.indexOf("\ninputs:"), action.indexOf("\noutputs:"));
    const declared = [...inputs.matchAll(/^ {2}([a-z-]+):$/gm)].map(([, name]) => name);
    const step = workflow.slice(workflow.indexOf("ai-review/release-check@v1"));
    const passed = [
      ...step.slice(0, step.indexOf("\n\n")).matchAll(/^ {10}([a-z-]+): /gm),
    ].map(([, name]) => name);
    assert.deepEqual(passed, declared);
  });
});
