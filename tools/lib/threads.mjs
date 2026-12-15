// 仕様: README.md#作業する-ai-の道具
// PR の指摘のスレッド（行に付いたコメントのまとまり）を読み、畳む（解決済みにする）。
// GitHub の REST にはスレッドの道がないので、ふつうは GraphQL を使う。
// クラウドの Claude Code の環境は GraphQL を通さず、かわりに pulls/{番号}/ccr/ の REST の道を用意している。
// そこで ccr の道を先に試し、GitHub が 404 を返したら（手元の PC など）GraphQL に切り替える。

import { ToolError, tryCcr } from "./github.mjs";

const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved path comments(first: 100) { nodes { databaseId } } }
      }
    }
  }
}`;

const RESOLVE_MUTATION = `mutation($id: ID!) {
  resolveReviewThread(input: { threadId: $id }) { thread { isResolved } }
}`;

/**
 * PR のスレッドの一覧を返す。
 * @returns {Array<{resolved: boolean, path: string, commentIds: number[], threadId?: string}>}
 */
export function listThreads(api, repo, number) {
  const viaCcr = tryCcr(() =>
    api("GET", `repos/${repo}/pulls/${number}/ccr/review_threads?per_page=100`),
  );
  if (viaCcr !== undefined) {
    return (viaCcr ?? []).map((thread) => ({
      resolved: thread.resolved === true,
      path: thread.path,
      commentIds: thread.comment_ids ?? [],
    }));
  }
  const [owner, name] = repo.split("/");
  const threads = [];
  let after = null;
  for (let page = 0; page < 10; page += 1) {
    const result = api("POST", "graphql", {
      query: THREADS_QUERY,
      variables: { owner, name, number, after },
    });
    const connection = result?.data?.repository?.pullRequest?.reviewThreads;
    if (!connection) {
      throw new ToolError("GraphQL でスレッドを読めなかった");
    }
    for (const node of connection.nodes) {
      threads.push({
        resolved: node.isResolved === true,
        path: node.path,
        commentIds: node.comments.nodes.map((comment) => comment.databaseId),
        threadId: node.id,
      });
    }
    if (!connection.pageInfo.hasNextPage) {
      return threads;
    }
    after = connection.pageInfo.endCursor;
  }
  throw new ToolError("スレッドを 1,000 件までで読みきれなかった");
}

/** そのコメントを含むスレッドを畳む。もう畳んであれば何もしない */
export function resolveThread(api, repo, number, commentId) {
  const viaCcr = tryCcr(() =>
    api(
      "POST",
      `repos/${repo}/pulls/${number}/ccr/comments/${commentId}/resolve`,
    ),
  );
  if (viaCcr !== undefined) {
    return;
  }
  const thread = listThreads(api, repo, number).find((candidate) =>
    candidate.commentIds.includes(commentId),
  );
  if (!thread) {
    throw new ToolError(`コメント ${commentId} のスレッドが見つからない`);
  }
  if (thread.resolved) {
    return;
  }
  const result = api("POST", "graphql", {
    query: RESOLVE_MUTATION,
    variables: { id: thread.threadId },
  });
  if (result?.data?.resolveReviewThread?.thread?.isResolved !== true) {
    throw new ToolError(`コメント ${commentId} のスレッドを畳めなかった`);
  }
}
