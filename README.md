# Claude export viewer

A local viewer for a claude.ai account export. Point it at the folder you unzipped the download
into and browse your conversations, projects, memories, and sign in history.

It reads the JSON files in place. Nothing is copied, extracted, rewritten, or uploaded. Drop a newer
export in the same folder and reload.

It reads the Claude Code sessions on the same machine too, straight out of `~/.claude`. A switch at
the top of the sidebar picks which archive you are reading. Neither source needs the other, and
either one on its own is enough to run the viewer.

![A conversation, with the copy menu open](docs/conversation.png)

## Why it exists

An account export arrives as a pile of JSON. `conversations.json` alone can pass 100 MB, which is
too much for a text editor and too much for a browser tab to hold as parsed objects. This viewer
indexes the file once, then reads a single conversation back by byte offset, so opening a chat costs
one small HTTP range request instead of a re-parse.

## Get an export

On claude.ai, go to Settings, then Privacy, then Export data. Claude emails a zip. Unzip it. You
should end up with a folder holding:

```
conversations.json
memories.json
users.json
login_history.json
projects/<uuid>.json
```

## Run it

```bash
git clone git@github.com:buildatscale-tv/claude-viewer.git
cd claude-viewer
npm install
npm run dev
```

Open the address it prints. If the export is not found, the page asks for the folder. Paste the path
and press the button.

For a build that runs without Vite:

```bash
npm run build
npm start
```

## Where it looks for the export

The first of these that holds `conversations.json` wins:

1. `--export-dir <path>` on the command line, for example
   `npm start -- --export-dir ~/Downloads/claude-export`
2. the `CLAUDE_EXPORT_DIR` environment variable, for example
   `CLAUDE_EXPORT_DIR=~/my-export npm run dev`
3. the folder saved by the setup screen, kept in `.export-dir`, which is not committed
4. a short search: the current folder, the folder above this one, and an `export` or `data` folder
   beside either

The setup screen accepts a `~`, surrounding quotes, and escaped spaces, so a path dragged out of a
file manager works. The choice is saved for the next start, and the Account section can change it
later.

## What it shows

- **Conversations**, grouped by month, newest first. The sidebar filter matches titles and openers.
  The button under the filter reads every message in the file instead.
- **Projects**, with the custom instructions, the project memory, and every project document.
- **Memories**, both the conversations memory and one entry per project.
- **Account**, with the sign in history.

![The overview](docs/overview.png)

A project page carries the instructions, the memory, and the documents together.

![A project](docs/project.png)

An artifact inside a tool call renders as what it is. Code gets a highlighted code block, markdown
gets rendered, and an update shows its old and new text side by side. HTML and SVG are shown as
source and are never injected into the page.

![A code artifact](docs/artifact.png)

Below 768 px the sidebar becomes a drawer behind a menu button. It closes as soon as you choose
something, so the content gets the whole screen.

<img src="docs/mobile.png" alt="The drawer on a phone" width="393">


## Addresses and keys

The address bar always holds a link to what you are reading, so it can be bookmarked or sent. Back
and forward work, including the back gesture on a phone.

```
#/                           the overview
#/c/<uuid>                   one conversation
#/c/<uuid>/m/<messageUuid>   one message
#/p/<uuid>                   one project
#/memory/global              the conversations memory
#/memory/<uuid>              one project memory
#/account                    account and sign in history
#/search?q=...               a set of results
```

An id that no record carries falls back to the overview.

| Key | What it does |
| --- | --- |
| `/` | Jump to the filter field |
| `Esc` | Close the drawer, or clear the filter |
| Arrow up and down | Walk the list and open each item |

## Searching

Words match in any order, and every word has to be present. Wrap the whole query in double quotes to
match that phrase exactly.

Quotes, backslashes, and accented or curly characters all work. An export escapes them in the file,
so the search tests every spelling the bytes can hold. Without that, a search for a curly apostrophe
silently finds nothing.

![Search results](docs/search.png)

A hit says where it landed: the title, the summary, or one message. Opening a message hit scrolls to
it and marks it.

## Copying

Every conversation, message, project, document, memory, and sign in has a copy control. The button
copies the node as **markdown**. A sign in record has no words of its own, so its button copies a
reference instead.

The dropdown beside it gives three more formats. The first is the **agent reference**, a line that
points a coding agent at the exact node:

```
@file:/path/to/export/conversations.json @ /487/chat_messages/12 (JSON Pointer; assistant message 13 of conversation "Foo"; message uuid 8c18…)
```

The path is absolute, the pointer is RFC 6901, and the label carries the uuid, so the node is still
findable if a later export moves it to another position in the array. The rest of the menu holds a
ready to run `jq` command and the raw JSON.

The markdown of a conversation carries a `#` title, a `## Conversation Overview` section when the
export holds a summary, and one `## You` or `## Claude` heading per message. A thinking block is
left out, because the UI keeps it folded and it is not part of the reply. **Download .md** writes
the same markdown to a file, named after the date and the title. It writes every message, not only
the ones drawn on screen.

## How the big file is handled

On the first load the app streams `conversations.json` once and records the byte range of every
conversation, then caches that index in IndexedDB against the file size and modification date. After
that:

- opening a conversation sends one HTTP Range request and parses only those bytes,
- a full text search streams the file once, tests the raw bytes of each conversation, and parses
  only the ones that match,
- a reload never reads the big file at all.

Replacing the export changes the size or the date, which invalidates the index and rebuilds it. If a
replacement somehow keeps both, the Account section has a rebuild button.

If the server ignores Range requests, the reader falls back to loading the whole file once. The
bundled server and the Vite dev server both support Range.

## Claude Code sessions

Claude Code writes every session it runs to your own machine, one JSONL file per session under
`~/.claude/projects`. That is a second archive, and the viewer reads it the same way it reads the
export. Nothing is copied, rewritten, or deleted, and Claude Code can keep writing while you read.

![The Claude Code overview](docs/code-overview.png)

### Where it looks for the sessions

The default is `~/.claude` on macOS, Linux, and Windows alike, because it is built from the home
folder the platform reports. A folder counts as a Claude home when it holds a `projects` directory.
An empty one still counts, so a fresh install is not a failure.

The first of these wins:

1. `--claude-dir <path>` on the command line, for example
   `npm start -- --claude-dir ~/.claude`
2. the `CLAUDE_CONFIG_DIR` environment variable, for example
   `CLAUDE_CONFIG_DIR=~/other-claude npm run dev`
3. the folder saved by the setup screen, kept in `.claude-dir`, which is not committed
4. the platform default

The setup screen names the one that answered and lists everything it tried. It takes a new path in
the same forms the export screen accepts: a `~`, surrounding quotes, and escaped spaces.

### What it shows

- **Sessions**, grouped by month across every folder, newest first. The filter matches the title,
  the path, and the start of the session id.
- **Folders**, one for each directory under `projects/`.
- **Prompts**, the prompt history from `history.jsonl`.
- **Search**, over every session on the machine.

A session opens on its turns. The header carries the folder it ran in, the branch, the model, how
long the work took, the token total, and the number of tool calls. Thinking stays folded, the same
as on the claude.ai side. Long sessions open on the last 200 records with a control to load earlier
ones, because the biggest ones hold tens of thousands of lines.

![A session](docs/session.png)

A tool call is one collapsed row carrying a summary of its input. `Bash` shows the command, `Read`
the file and the line span, `Edit` the file, `Grep` and `Glob` the pattern and the match count.
Open a row for the full input and the result. `Edit` lays the old text and the new text out as a
before and after. `TodoWrite` draws the checklist. Output is clamped to about 40 lines, and the row
says how many lines and how many bytes there were.

![Tool calls, with the input and the result](docs/tool-calls.png)

Output too large for the session file is written beside it by Claude Code. The row names that file,
gives its size, and fetches it only when you ask for it. An API error, an attachment, and the point
where the context was compacted each appear in place in the turn list. A `progress` record is the
streaming trace of a turn that is already there in full, so those are counted in the session summary
and not drawn.

A `Task` call starts a subagent, and the subagent writes its own transcript file. The transcript
opens under the call that started it, and nothing is read until you open it. A transcript that no
call names is listed on the session header instead, because the link between the two is a field
that is often missing.

![A subagent transcript under the Task call that started it](docs/subagent.png)

A folder page gives the working directory, whether that path still exists, the branches seen, the
Claude Code version that wrote the sessions, and the session list. A session with no title record is
titled by its first prompt, and the list says which ones those are.

![A project folder](docs/code-project.png)

**A folder name is not a path.** Claude Code encodes the working directory into the folder name, and
a slash, a dot, and a real dash all become `-`, so `-Users-you--config` cannot be turned back into
anything trustworthy. The viewer never tries. Every path you see is the `cwd` field read out of a
record inside the session file, which is why the paths look right.

### Searching sessions

The archive is far too large to send to a browser, so this search runs on the server and streams the
results back. Hits appear while the scan is still going. The rules are the ones the export search
uses: words match in any order, all of them have to be present, and a query in double quotes matches
that phrase.

A session file can hold a non-ASCII character in either spelling, the raw UTF-8 bytes or a `\uXXXX`
escape. Both reach the disk, so the search tests both. A curly apostrophe or an accented word finds
its line whichever way it was written. Tool input and output are left out by default, because they
are most of the bytes and rarely what you are looking for.

![Searching every session](docs/code-search.png)

### Addresses

```
#/cc                            the Claude Code overview
#/cc/s/<folder>/<id>            one session
#/cc/s/<folder>/<id>/m/<uuid>   one message inside a session
#/cc/p/<folder>                 one folder
#/cc/prompts                    the prompt history
#/cc/search?q=...               a set of results
#/cc/setup                      point at a different .claude folder
```

The keys in the table above work on this side too.

### How the archive is handled

Measured against 964 sessions in 106 folders, 1.74 GB, beside 1,010 subagent transcripts of
218.5 MB:

- the catalog reads the head and the tail of every file and skips the middle, which is 260 ms cold
  and 17 to 36 ms warm from the cache in `.cc-catalog.json`,
- the line index of the largest session, 76.7 MB, takes 18 ms and is cached the same way,
- opening a session is one HTTP Range request over the lines being drawn,
- a full text search reads the 1.74 GB in 7.6 s, or 8.65 s with the transcripts included.

Both caches are keyed on the file size and the modification date, so a session that grew since the
last look is read again and one that did not is not.

A session and every turn in it carry the same copy control the export side has, with the same four
formats. The agent reference is the one difference. A session file is JSONL, where a JSON Pointer
means nothing, so a node is named by its line and its uuid instead:

```
@file:/Users/you/.claude/projects/<dir>/<uuid>.jsonl @ line 12 (assistant message; uuid 8c18…)
```

The uuid is in the label because a session is appended to while you read it, and a line number
alone would drift. The `jq` command in the menu selects on that uuid for the same reason.

**Download .md** writes every turn of a session, not only the ones on screen, so it reads the whole
file first. The file is named after the date and the title.

Below 768 px the sidebar becomes the same drawer the export side uses, and a session reads on a
phone without a sideways scroll.

<img src="docs/code-mobile.png" alt="A session on a phone" width="393">

## Reach it from another device

```bash
npm start -- --host --port 4173
```

`--host` binds every interface, which is what a phone on the same network or a VPN peer needs.

The server answers for an allowlist and refuses everything else. From the export folder it serves
the four top level JSON files and `projects/*.json`. From the Claude home folder it serves
`projects/<folder>/<id>.jsonl`, the overflowed tool output in `<id>/tool-results/*.txt`, a subagent
transcript in `<id>/subagents/agent-*.jsonl`, and `history.jsonl`. Nothing else in either folder is
readable.

That matters more on the Claude Code side. A `.claude` folder is not only sessions. It also holds
settings, shell snapshots, debug logs, caches, plugins, `.claude.json` with the MCP server blocks
that can carry an API key, and on some platforms a credentials file. None of those has the shape of
a session, so a request for one is refused before any file is opened. Every path is checked twice,
once against the shape and once against its resolved real path, so a symlink that points out of the
tree is refused as well.

There is no authentication. Anyone who can reach the port can read every chat and every session,
and the setup screens can repoint either folder. Add `--no-setup` when the port is reachable by
anyone you do not trust, and use `--bind <address>` to answer on one address rather than all of
them. Do not put this on the public internet.

## One limit of the export

The export does not record which project a conversation belongs to. A conversation record holds only
a uuid, a name, a summary, two timestamps, an account, and the messages. Grouping chats under their
project is therefore not possible from this data. Conversations are grouped by month instead, and
each project page has a button that searches every message for the project name.

The export also holds claude.ai chats only. Claude Code sessions are never part of an account
export. They live on your own machine under `~/.claude`, which is why the viewer reads them as a
separate archive rather than as part of this one. Nothing ties the two together either. A session
carries no claude.ai conversation id and a conversation carries no session id, so a chat and the
work that came out of it cannot be linked from this data.

## Layout

```
server/exportRoot.mjs            finds the export folder and saves the choice
server/claudeHome.mjs            finds the .claude folder and saves the choice
server/dataMiddleware.mjs        serves both archives, with Range support
server/codeSessions.mjs          the catalog, the line index, and the session search
server.mjs                       static server for the build, same middleware
src/lib/exportData.ts            streaming index, Range reader, full text search
src/lib/codeData.ts              the same three for a session, against the server
src/lib/codeTypes.ts             the record shapes Claude Code writes
src/lib/view.ts                  routes, and the rows the sidebar and the keys share
src/lib/useHashRoute.ts          the address bar
src/lib/conversationMarkdown.ts  the markdown for copy and download
src/lib/sessionMarkdown.ts       the same for a session
src/lib/reference.ts             the copy formats
src/lib/codeReference.ts         the copy formats for a line of a session file
src/components/                  the views, on shadcn/ui and Tailwind
src/components/code/             the Claude Code views
scripts/make-demo-code.py        the synthetic sessions the screenshots come from
```

Built with React, TypeScript, Vite, Tailwind CSS, and shadcn/ui.
