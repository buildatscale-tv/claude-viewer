# Changelog

Notable changes to the viewer, newest first. Each heading is the date the work landed on `main`.

## 2026-08-15

### Added

- Claude Code sessions as a second archive. The viewer reads the session files under `~/.claude/projects` in place, and a switch at the top of the sidebar moves between them and the claude.ai export. Either source works on its own, and neither is disturbed when the other is missing.
- A session view built on the cards the chat view already uses. The header carries the folder the work ran in, the branch, the model, the duration, the token total, and the tool call count. Thinking stays folded, an API error and an attachment appear in place, and the point where the context was compacted is drawn as a divider. A long session opens on its last 200 records with a control to load earlier ones.
- One collapsed row per tool call, with a summary written by hand for the tools that appear most: `Bash`, `Read`, `Edit`, `MultiEdit`, `Write`, `Grep`, `Glob`, `WebSearch`, `WebFetch`, `Task`, `TodoWrite`, and `Skill`. A tool nobody wrote a summary for still renders. Output is clamped to about 40 lines and says how many there were. Output too large for the session file is read from the file Claude Code wrote beside it, and only when the row is opened.
- Subagent transcripts. A `Task` call opens the transcript it started, and a transcript that no call names is listed on the session header instead. Neither is read until its control is opened.
- Folder pages, one for each directory under `projects/`. Each gives the working directory, whether that path still exists, the branches seen, the version that wrote the sessions, and the session list.
- The prompt history from `history.jsonl`, grouped by day. Choosing a row searches the sessions for its words, because the history file carries no session id to link to.
- Full text search over every session, run on the server and streamed back so hits appear while the scan is still going. It tests both spellings of a non-ASCII character, the raw UTF-8 bytes and a `\uXXXX` escape, because both reach the disk. A search of 1.74 GB takes 7.6 seconds.
- A setup screen for the Claude Code folder, a `--claude-dir` flag, and the `CLAUDE_CONFIG_DIR` environment variable. The default is `~/.claude` on macOS, Linux, and Windows alike, since all three answer `os.homedir()`.
- A copy control on a session and on every turn, with the same four formats the export side offers. A session file is JSONL, so the agent reference names a line and a uuid rather than a JSON Pointer, and the uuid is carried because a session is appended to while you read it.
- Download .md for a session. It reads the whole file first rather than the part on screen, and names the file after the date and the title.
- A catalog built by reading only the head and the tail of every session file, cached on disk against the size and the modification date. 964 sessions over 1.74 GB take 260 ms cold and 17 to 36 ms warm. The line index of the largest session, 76.7 MB, takes 18 ms and is cached the same way, so opening it costs one HTTP Range request.
- Vitest, and tests over the line scanner, title resolution, the path allowlist, the search escape forms, the folding of records into turns, and the route round trips. The repository had no test runner before this.
- `scripts/make-demo-code.py`, which writes the synthetic session tree that every Claude Code screenshot in `docs/` comes from. Nothing in it is real and its output is byte reproducible, so a screenshot can be retaken from the same tree.
- `CHANGELOG.md`, date based and newest first.

### Changed

- The security note in the README says plainly what is served and what is not. A `.claude` folder holds settings, caches, shell snapshots, and a credentials file beside the sessions, so the server answers for an allowlist of four shapes and refuses everything else. Each path is checked against its shape and against its resolved real path, so a symlink out of the tree is refused too. There is still no authentication, and the note says so.
- The README no longer ends by saying Claude Code sessions are not part of an account export and leaving it there. That is still true, and the sessions are now a second archive the viewer reads from the same machine. Nothing links the two: a session carries no conversation id and a conversation carries no session id.
