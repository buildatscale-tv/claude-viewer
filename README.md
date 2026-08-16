# Claude export viewer

A local viewer for a claude.ai account export. Point it at the folder you unzipped the download
into and browse your conversations, projects, memories, and sign in history.

It reads the JSON files in place. Nothing is copied, extracted, rewritten, or uploaded. Drop a newer
export in the same folder and reload.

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

## Reach it from another device

```bash
npm start -- --host --port 4173
```

`--host` binds every interface, which is what a phone on the same network or a VPN peer needs.

The server only ever serves the files a Claude export contains: the four top level JSON files and
`projects/*.json`. No other path is readable. The setup screen can still repoint the folder, so add
`--no-setup` if the port is reachable by anyone you do not trust. There is no authentication. Do not
put this on the public internet.

## One limit of the export

The export does not record which project a conversation belongs to. A conversation record holds only
a uuid, a name, a summary, two timestamps, an account, and the messages. Grouping chats under their
project is therefore not possible from this data. Conversations are grouped by month instead, and
each project page has a button that searches every message for the project name.

The export also holds claude.ai chats only. Claude Code sessions live on your own machine under
`~/.claude` and are not part of an account export.

## Layout

```
server/exportRoot.mjs            finds the export folder and saves the choice
server/dataMiddleware.mjs        serves the export, with Range support
server.mjs                       static server for the build, same middleware
src/lib/exportData.ts            streaming index, Range reader, full text search
src/lib/view.ts                  routes, and the rows the sidebar and the keys share
src/lib/useHashRoute.ts          the address bar
src/lib/conversationMarkdown.ts  the markdown for copy and download
src/lib/reference.ts             the copy formats
src/components/                  the views, on shadcn/ui and Tailwind
```

Built with React, TypeScript, Vite, Tailwind CSS, and shadcn/ui.
