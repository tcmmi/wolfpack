# Architecture

Wolfpack is an Electron app. The main process runs the agents and holds the rules about what they may do. The renderer, in React, draws what the main process sends it.

## Layout

```
electron/
  start.ts          runs first and decides which Wolfpack opens: the one that shipped or the person's own
  main.ts           windows, IPC, keychain
  import.ts         chats read from Claude Code, Codex, Gemini CLI and Grok, made into rooms
  home.ts           which data folder is used: a new one, or the one from when Wolfpack was Lunchbox, and
                    the name its keys go by in the keychain
  store.ts          rooms as JSONL logs that only grow, settings, the usage ledger
  system.ts         PATH, shells and processes on each platform
  policy.ts         what each access mode lets a command do
  shell.ts          `!` commands and proof checks
  accounts.ts       further Claude Code and Codex logins: folders, sign in, removal, session carry
  limits.ts         plan windows read from each provider, per account
  models.ts         models that turn up in an agent's list, for the card in the corner
  pc/               agents on this PC: the tools, the helper that sees and clicks, the glow around the screen
  pictures.ts       pictures for the window, and how large each is before it is loaded
  media.ts          where the window loads videos, moving pictures and 3D models from
  recount.ts        corrects old Codex rows of the usage ledger once, from Codex's own logs
  workshop.ts       the person's own copy of this source: copy, build, try out, move to a new version
  live.ts           which of their builds is in use, and which source this app was built from
  local.ts          Ollama, LM Studio and llama.cpp: find, start, download
  agents/           one parser per stream format, CLI and HTTP runners; subs.ts keeps the chats of subagents,
                    agy.ts what Antigravity is started with and asked before each step
  room/engine.ts    turns, the main agent, bringing others in, limits, memory, proof, side by side
  room/kit.ts       the tools one agent can use to reach another during its turn
  room/hunt.ts      sends the crew out for agent skills and has one of them compare what comes back
  skillhub.ts       where skills come from and where they go: directories, GitHub, checks, installing
  setup.ts          looks through a project for /setup, writes what the person ticks and takes it out again
  room/context.ts   what each agent is sent (the conversation or a briefing), ordered for prompt caching
  room/trim.ts      long command output cut to its start, its end and the lines that look like problems
  room/scripts.ts   connected tools behind run_script: what a script calls, gets and gives back
  sandbox/          the hidden window such a script runs in, with no way out but the tools
  room/proof.ts     claims checked against the command history
shared/             types, prices, routing and plan parsing used by both sides
  logo.ts           the lines of the logo; scripts/brand.mjs draws every icon and picture from them
  links.ts          every address of ours outside the app; what has none stays out of the app
  former.ts         what the app wrote while it was called Lunchbox, until 0.1.9, and how it is read
src/                the React renderer
test/               unit tests, recorded CLI output and the fake agent
```

## A turn

1. You send a message. It goes to the room's main agent, the first in the crew, unless you name someone with `@`.
2. `room/context.ts` builds the prompt with the stable part first (instructions, then the conversation) and the new part last (shared memory, then the person's message with the task, sent once), so providers can reuse the start from cache. The instructions depend only on what stays put in a room, not on its name. A crewmate that joins gets a briefing in place of the conversation.
3. The agent runs as its own CLI, or over HTTP for API keys and local models. A parser turns its stream into text, commands, file edits and usage. OpenCode, which is added as a connector, is asked for its events (`run --format json`), so its commands count and show like anyone else's; other connectors give plain text.
4. The main agent can ask a crewmate a question or bring one in for a task, through its tools or a line like `@grok: question`. Wolfpack sends the crewmate a briefing with the brief, shared memory, changed files and its task. The answer goes into shared memory and the main agent carries on.
   A crewmate works until it is done, and the one that asked waits that long. Agents drop a tool that stays silent for five minutes, so `hands.ts` answers a call that takes longer than ten seconds as a stream with a sign of life every fifteen, and the agents' own limits for the room's tools are a day. When someone else answered because the one asked was out, the answer says so first, and when nobody could, the asker is told who was out, why and until when, and finishes without it. An answer that broke off is handed over as half an answer, with the reason. A turn is not over while help it called for still runs, so the queue never starts beside it. A reply that is stopped keeps the help it called for; what had reached the agent by then (`got`) is not sent to it again. A message that reviews an answer (`about`) takes that answer along when it is further up than the lines the reviewer gets.
   An agent that starts another agent from its own shell gets an answer nobody else sees, so `room/reach.ts` finds those commands. Claude Code is turned down by the hook before the command runs, in every mode, and told which tool to use. Every agent gets stand-ins for the agents' commands first on its PATH, which do the same where its shell keeps that PATH. One that gets through anyway is shown in the room with what it printed, marked as outside the room.
5. The engine checks claims such as "the tests pass" against commands that exited 0 after the last edit. `shared/command.ts` says what a script really ran, so text inside it, such as a file it writes, never counts. The room uses the same file to show any command in one line, with the whole script a click away. A command that waits for the person's answer is always shown whole.
6. The engine writes usage to the ledger, which Usage and Savings read.

## The plan

The plan beside the room is read from what agents do (`shared/plan.ts`), never kept on the side. What Claude Code writes between two tool calls may arrive shortened, as thinking, with any tick in it left out. So Claude and Gemini set the plan with the tool `update_plan` (`room/kit.ts`): the whole plan each time, so no tick can be lost or miss its step. Codex, OpenCode and Antigravity have a plan tool of their own, whose events the parsers read (`todo_list`, `todowrite`, `update_steps`). Any of these is kept as `steps`, on the live turn while it runs and on the reply it leaves, stopped or not. An agent without such a tool writes `- [ ] step` and `- [x] step` lines.

Only the agent that carries the room sets the plan. A crewmate helping out can tick a step of it, but the list it keeps for its own work does not replace it. When a turn leaves steps open, the next message names them to the agent, so it closes what is done or sets a new plan.

Each step also knows what it took, shown when the person rests on it, on the heading for the whole plan, or gets there with the keyboard. Nothing in it is estimated:

- **When.** The engine notes the time each time the plan moves. The stretch since the last move belongs to the steps that were closed by it, or to the first open one when nothing was closed (`worked` in `shared/plan.ts`). Steps ticked in one go share one time, and say so. A step taken up again in a later reply adds a stretch.
- **What.** The parsers keep when each action began and ended (`at` and `ms` on an `Act`). `shared/worked.ts` lays the actions, the crew's help and the waits for the person over a step's stretches. Every moment counts once, and what no action covers is thinking or writing. Waiting for the person is shown but is not work. OpenCode reports a tool only when it is done, with how long it took, and that is the time used.
- **Old rooms.** Replies from before this was kept have only their start and end. Their steps show that time, marked as shared by all steps the reply closed.

A click on a step goes to where it was done in the chat.

## Subagents

Claude Code, Codex, OpenCode and Antigravity send off subagents of their own. Each has a row in the turn that started it, and a chat beside the room's with what it was asked, said and did, so several can be followed at once.

- **What is known.** `agents/subs.ts` keeps rows and chats in step from what the parsers hear. Claude Code passes on everything its subagents do and, asked to (`CLAUDE_CODE_FORWARD_SUBAGENT_TEXT`), what they say, also for those in the background and those another subagent started. A call that only sends one off is not its end; that comes later, as a message of its own. Codex tells what each was told and what it reports, OpenCode only the report. Antigravity says little of them in its output and keeps a log of each, which the parser reads as it grows (`follow`).
- **Where it is kept.** A row is a step of the turn. The chats go to a file of their own, `subs/<room>.jsonl`, as the turn lands, so opening a room reads none of them. They stay out of the room's live state, which is sent whole many times a second: the window hears of what changed in them (`room:sub`) at most every 80 ms. A very long chat keeps its end and says how many steps went before.
- **Where they wait.** The room's side panel lists them under the crew (`src/ui/SubsSide.tsx`), the latest turn's first: what each was asked, what it does now or how it ended, who sent it off, its kind and model, its tools and its time. A click there, or on its row in the turn, opens its chat beside the room's. A chat opened once its subagent was done shows its entries settled, without the entrance of new ones.
- **When they open.** Only on a click, unless Settings, Rooms turns on "Open subagents' chats by themselves" (`subagentChatsOpen`, off by default; the older `subagentChats`, on by default, is no longer read). Then those at work open half a second after the last of a group was sent off, so a group moves the room once. When they are done they stay until they are closed or the next ones need the place. Closed while they work, the rest of that turn's stay away too. A row opens any of them, from old replies as well, and one that a subagent started stands under that one and opens from there.
- **Where they stand.** `src/lib/beside.ts` decides which are open, `src/lib/tiles.ts` how they share the room: next to the chat, over it where the room is narrower than 760 px, and on top of it, only when asked for, where it is low as well. The person moves the line between the two sides.

## Skill researcher

`/skills SEO audits, PDF forms` sends the crew out to find agent skills, folders with a `SKILL.md`, for each of these. An agent does the same in its turn with the tool `find_skills`.

- **Who goes where.** `shared/hunt.ts` gives each a corner of its own: the directories, GitHub, the makers, the web. Up to six go, each hands in at most four skills for a need, hurries after three minutes and is stopped after five. The part of one that fails goes to another, once. Claude Code, Codex, Gemini CLI, Antigravity, OpenCode 1 and connected models with tools can go; Grok's tool cannot.
- **What they can touch.** They read texts by strangers, so they start in an empty folder and hold only `search_skills`, `read_skill`, `hand_in` and a web search.
- **What leaves this PC** are the words of the search. `electron/skillhub.ts` asks skills.sh, skillsmp.com and GitHub, without a key, and keeps an answer for ten minutes.
- **What is shown** Wolfpack has read at its source itself; a claim by an agent is only ever its reason. `shared/skillscan.ts` looks for known tricks. A skill with one goes last, cannot be ticked, and is installed only from its sheet, asked twice.
- **Who compares.** The main agent, then the next. If neither answer can be read, the order goes by how many chose a skill and how much it is used, and the card says so. With nobody to send, it shows what the directories put first.
- **Installing** writes to `.claude/skills` and `.agents/skills`, whichever the agents here read, in the home folder or in the room's. `mark` is a fingerprint of all files: if they changed since they were shown, they are shown again first. `skills-installed.json` keeps what Wolfpack wrote. A `SKILL.md` that differs from it is the person's own, never replaced without asking and never removed. What is replaced or removed goes to the recycle bin.
- **In the window** it is one card from the first agent to the result (`src/ui/Hunt.tsx`), saved as a note whose text says the same to older builds. Those who look are `Sub`s with a `scout`, so their chats stand beside the room like those of subagents. The words of a skill are drawn inside `Foreign`: nothing in them opens or looks for a file here.

Tests and the lab point `LB_SKILLS_BASE` at `test/lab/skills-stub.mjs`, so nothing they do reaches the internet.

## Project setup

`/setup` looks through the folder of a room and puts a card in it with what fits the project: hooks, skills, MCP servers, subagents and flows. No agent is asked, and nothing leaves the computer for it.

- **What fits.** `electron/setup.ts` lists at most 8,000 files in at most three seconds, those near the top first, without what `.gitignore` leaves out. `factsOf` in `shared/setup.ts` turns them into facts: what the project is made with, its commands, a test and a component to go by, how it sets out its code, and for each offer what in the project speaks for it. Only these facts are saved, in the note of the card. `itemsFor` makes the offers from them, in the window and in the main process alike, so what Show shows is what a click writes. The window sends names, never what to write. A server its makers have given up is not offered.
- **Words from the project** go into a file or to an agent only where they have the plain shape of a path or a command. A path with a blank or a backtick in it is not taken as an example.
- **In the project's own style.** What is written passes the project's own check of the format. `shared/codestyle.ts` reads quotes, semicolons and indents without running anything: first what its Biome or Prettier is told, also where they tell it for some kinds of files only, then `.editorconfig`, then what most of its files do. The hooks are written so that no formatter breaks a line of them another way, and without the shapes that ESLint's layout rules disagree on. Rarer settings are not followed: lines of 72 characters or fewer, words that are wrapped to a width (`proseWrap: always`), objects that are always drawn together or always spread out (`objectWrap: collapse`, `expand: always`), and sections of `.editorconfig` for unusual patterns. An ESLint that wants types for every file has to leave `.claude` out.
- **For whom.** Only me: files stay out of git through lines in `.git/info/exclude`, between two lines that say they are Wolfpack's, and hooks go to `.claude/settings.local.json`. They are named by their whole path there, as Claude Code reads these settings from the main folder also in a worktree, which has no such file (on Windows a worktree only has its own). After the project was moved, `/setup` offers to put that right. The list is that of the repository a file really is in, which is another one where `.claude` is a repository of its own, and on Windows, where git goes through a link as through any folder, it names the file by every way that leads there. All worktrees of a repository have one list, so a line stays while another of them still needs it, and what would show or hide something there is not done and says why. As with every file git leaves out, a commit from somebody else that brings a file of the same name replaces it without a word. Everyone: the same files to commit, with `.claude/settings.json`. A flow is always the person's own. A room in a copy only has the second way, since only commits go back from there.
- **Skills and servers.** A skill is the same file in `.claude/skills`, which Claude Code reads, and in `.agents/skills`, which the others read. A server has two places as well, and one says nothing about the other: the Library, for the person's agents in every room, and `.mcp.json`, which only Claude Code reads and which names the variable a key is in, never the key.
- **What is there stays.** A file that says something else is left alone, and so is a settings file that cannot be read. A hook of the person's own with the same name is told apart by how their settings start it. A skill or subagent of that name in the person's own folder is no less theirs. Where git would take a file in that is meant for one person, because it has it already or an ignore file takes it back with `!`, and where git does not answer, nothing is written and the row says why. When a step fails, the ones before it are taken back.
- **Up to date.** Each file ends with a line that names Wolfpack and holds a sum of its words. By that line it is known again when the project or Wolfpack has changed since, and by the sum whether somebody has made it their own, also after a formatter went over it. One that nobody changed and that is older than the card can be brought up to date, for whoever has it. How each offer stands is read from the disk every time and kept nowhere else.
- **Taking it out** goes the same way back: only what still says what was written, to the recycle bin where it is a file, and settings keep the rest of what they hold.
- **The hooks** are Node scripts that Claude Code (2.1.139 or newer) starts without a shell. The one that formats uses the project's own formatter and never stops anything. The one that checks runs only when code was edited, gives each check four minutes and no way to ask anything, does not wait for a program a check leaves running, and sends Claude back at most once in a row.

`test/setup.ts` runs the hooks it writes and sets things up in real repositories.

## Pictures, videos and 3D models

A message that names a file with `![what it is](path)` shows it, whoever wrote the message. `shared/pictures.ts` says which files those are and finds them from the path an agent wrote.

- **One card for all that plays.** A video, a GIF (or a WebP or PNG that moves) and the movement in a 3D model are each a `Deck` (`src/lib/deck.ts`), so all of them answer to the same controls and keys. The controls stand under the picture, never on it. A video is one still picture until it is played, one plays at a time, and none starts by itself. A GIF runs while it is in sight and not at all for people who asked for less movement.
- **3D.** `src/lib/stage.ts` brings three.js along and is only loaded once a room shows a model. It reads glb, gltf, obj, stl, ply and fbx, lights every model the same way and stands it on the ground. One model is live at a time: the one under the pointer. The others are pictures, each the way it was left. What glTF files have packed is unpacked in a worker of its own (`unpack.worker.ts`), so the page itself may not run WebAssembly. Very large models wait until they are asked for.
- **The light table** (`src/ui/Viewer.tsx`, `src/ui/Lit.tsx`) opens any of them large, with the others of that message along the foot. A video goes on from where it was in the chat, and back again.
- **Where they come from.** Pictures are handed to the window whole. Videos and models can be hundreds of megabytes, so the window loads them from `wolfpack-file:`, an address that `electron/media.ts` gives out file by file and reads in pieces. It leads to that file, and for a model to the textures and shapes beside it. Only the app's own windows know it: the agent browser and the pages Expert looks at run in sessions where it does not exist.

## The queue

A message sent while anything runs in a room waits in the queue, shown in a tray over the message box, and runs as its own turn once the room is free, in the mode it was sent in. It never slips into the turn that is running: a queued task is the next task, not a change to this one. Each queued message adds one drain job, and each job takes whatever is first when it starts, so Edit (back to the message box), Remove and Send now keep the order the tray shows.

Send now (the button on a queued message, or Ctrl/Cmd+Enter while the crew works) puts the message first and stops what runs, as Stop would, but keeps the rest of the queue. What the stopped agent wrote stays in the room, marked as stopped, and its CLI session is kept, so the next turn reads it from cache instead of starting cold. That agent is told once that its last reply was cut short. A kept session that will not resume is started fresh (`cutoff` in the room's meta). Stop on its own still hands the whole queue back to the message box.

## Asking the person

"Needs you" holds what the work waits for: questions, decisions, commands to approve. An agent asks with the tool `ask_person` (`room/kit.ts`, and `agents/bench.ts` for agents behind an API), with up to five options and a line on each. One without the room's tools ends its reply with `@you: question [option | option]`. Either becomes a card in the room, on the Needs you page and on the phone, with a notification that carries the question.

A turn that asked through the tool waits up to four minutes (`askWait`), under the five minutes a short cache lives. An option, words of the person's own, a number, or whatever is typed into the message box goes straight back to it. After that the turn ends, the question stays, and the answer goes out as the agent's next message. Stop and Send now close a question with the turn that asked it, and any other message closes one left open. A flow has nobody to ask, so its agents are told to decide.

One call can carry up to five questions (`questions`, `askingOf`). Their cards share a `group` and are numbered; the room draws them as one card with the list and the first unanswered one open (`QuestionSet`), while the phone and Needs you show one at a time. Answered after the turn ended, they go back together once the last is in (`how: 'kept'`). An interview asked one question at a time is numbered from what was asked since the person last wrote something that was not an answer (`seriesAt`), with the agent's own estimate (`of`). `standing` words both.

A claim such as "the tests pass" that no command proves is not a question. It is marked on the line of the message that made it, with a way to check it, and never counts as needing the person. `room/proof.ts` reads only what an agent says it did: not what is quoted, denied, hoped for or asked. A push is also looked up in git itself.

## This PC

Agents can work the apps on a Windows PC, through three tools (`pc/index.ts`): `pc_open` an app, a document or a link, `pc_look` at a window, and `pc_do` a list of steps in it. They go to Claude Code, Codex, Gemini and Antigravity as tools of the room, and to agents behind an API through `agents/bench.ts`, each with pictures in the form it takes. Command line agents that take no tools from the room, such as Grok and OpenCode, ask one of these. A model that cannot see gets the list of controls, which is enough to work most apps.

- **Controls first.** A window is read the way a screen reader reads it, and each control gets a number that stays with it. Clicking and filling in by number goes through Windows' accessibility interface, so it needs neither the mouse nor the front, and the person carries on with their own work. Points in the picture and the keyboard are for what has no number. A window draws itself for its picture, so it can lie behind others.
- **The person comes first.** The mouse and the keyboard are taken only when their hands have been off them for a moment (`times.calm`). As long as an agent has them a glow runs around the screen with its name, and Esc, from any app, stops the room. One room works the PC at a time.
- **What is asked.** In Ask and Auto the person says yes to each app, to the list of open windows and to the whole screen, once per folder until Wolfpack quits. With full access they say yes once, or for every room. Plan has no such tools. Titles of windows show only for apps that were allowed.
- **What never happens.** Password managers, crypto wallets, Windows' own security windows and whatever the person adds (`settings.pc.never`) are neither shown nor used, and are painted over in a picture of the whole screen. Password fields are not filled in. Terminals, code editors and the Run box take clicks but no text, since typing there would run commands past the room's mode. Programs and scripts do not open by path. Windows keeps apps with administrator rights out of reach, and the desktop while it is locked.

`pc/hands.cs` does the work. Windows compiles it on first use with the compiler it brings along, so nothing is installed, and Wolfpack talks to it over a pipe only the two know. It decides nothing. Each request names the apps it may touch, and the helper checks what lies under the pointer or has the keyboard again right before each click and each piece of text, so a window that moves in between is not hit by mistake. It ends after ten minutes without use.

`shared/pc.ts` holds the lists of apps, reads steps and keys the way models write them, and puts what is in a window into words. After a step only what is new or changed is told, which keeps a long job small.

## Plan limits, resets and bonuses

`limits.ts` reads what each login reports, every limit the provider lists: the plan's own windows, those that hold for one model (`week-fable`, which only stops the agent while it runs that model), pay as you go and credits. A limit without a name is left out rather than shown as something it may not be. Three things keep the numbers there without making any up:

- Anthropic answers its usage page with "wait" when it is read often. It is read every 10 minutes, or 3 after a turn, and a wait is kept to, over a restart too. The others are read every 90 seconds.
- Claude Code names its 5 hour and week windows in its own output while it works (`rate_limit_event`), and that goes straight to the limits. When the page refuses, the last answer Claude Code saved for its own usage screen fills in, if it is for the same login.
- Each number keeps the time it was read and is saved in `state.json`. Older than 15 minutes it is shown with that time. Once its window has started over it is not shown any more. A mark of the login goes with it, so nobody sees the numbers of whoever was signed in before.

Grok's plan is read from xAI for a login of xAI's own. A Cursor login is not one, so it is never sent there: Grok Build 2 is asked itself (`grok usage --json`, `grokPlan` in `limits.ts`), which also renews that login. Tests: `test/grok.ts`.

Free resets come with it: from OpenAI as `rate_limit_reset_credits`, from Anthropic in a block with the code name `cedar_ember`, which is not documented and is read leniently. Wolfpack shows them with the day they run out and opens the provider's page. It never uses one itself. When a window empties well before it was due, a reset was used: the agent and its models are back at once, and rooms that stopped over the limit carry on.

No login says that a bonus is running, so announced ones are listed with their dates in `shared/promos.ts`. A plan's size in tokens is not shown: no provider reports it, and working it out from the percentage gave the same window sizes several times apart.

## Accounts

Claude Code and Codex can each have more than one login. An account is the same CLI started with a config folder of its own (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) under `accounts/` in the data folder, so its sign in, sessions and plan limits are separate. It is an agent like any other (`claude-work`, `@claude-work`), with `kin` naming the tool. `accounts.ts` creates, shares, signs in and removes them:

- The person's instructions, settings, skills, agents and commands from the tool's main folder come along (files copied at each start, folders linked). Credentials, sessions and history never do.
- Sign in runs the tool's own login (`claude auth login`, `codex login`) with the account's folder, opens its page in the browser and finishes the moment the login is written. A terminal is offered as a fallback.
- Removing an account unlinks the shared folders one by one before deleting the account's folder, so nothing in the main login is touched, and only folders under `accounts/` are ever removed.
- One login is one agent. When an account turns out to be signed in to a login that is listed already, compared by the provider's own ids for the person and the organisation, only the first is listed and names the other in `also` (`agents/index.ts`, `oneEach`). Its usage, crew places, budget and sessions count for the first. Rooms, flows and settings keep the ids they hold and are read through `shared/logins.ts`, so nothing is lost when one of the two signs in elsewhere. Where the ids are not known, the two stay apart.
- When an agent is out, another account of the same tool is tried first, and the session file is copied into its folder, so it picks up the same session instead of a briefing.

## Antigravity

Google's `agy` needs version 1.6.0 and runs on the person's Google account or on a Gemini API key, whichever they pick on the Agents page (`settings.antigravity`). Google allows other apps to run the unmodified tool either way since the end of November 2026 (section 6 of its [terms](https://antigravity.google/terms)). The login stays with `agy`: Wolfpack starts its sign in, asks it who is signed in and what the plan has left, and never reads the login or uses it for anything else. A key saved for Google's API is not put to work here unless that was picked.

- **What a run gets.** `agents/agy.ts` writes a folder for each run and lends it with `--add-dir`: the room's tools as an MCP server, a hook that asks the room before every step, and settings for that run alone (`--settings`). The person's own settings are only read, and rules they set there still hold. The folder has the same path every time an agent works in a room, since it stands in the prompt that is cached. `--no-server` keeps the work in the process Wolfpack can stop.
- **The room's mode.** What `agy` would ask a person about it refuses when nobody can answer, and ends the turn there without a word. So nothing is left to that question: `agyGate` answers each step with yes, with the reason why not, or leaves it to `agy`'s own rules where those let it through. Commands go through the same check as Claude Code's, changes in Ask and outside the folder wait for the person, and files `agy` never opens for its model, such as `.env`, get a reason instead of the end of the turn. When Wolfpack does not answer the hook, the hook itself says no, because `agy` would go on without it.
- **What it used** is the sum of its answers and those of its subagents. The total it prints covers the whole conversation and leaves the subagents out.
- **What is left of the plan** comes from `agy usage --json`, whose form Google does not describe. Only a share it states, for a span and models it names, is shown.

`test/fixtures/agy.json` holds what 1.6.2 really printed, and `test/fake-agent.mjs` does the same for whole rooms.

## Kimi Code, Devin, Qwen Code and Muse Code

These four ask before a step while they run, so Wolfpack talks with them instead of only reading what they print. `agents/talk.ts` is the line between them: what is sent, what is told to the room, when it is over.

| Agent | Maker | How it is spoken with | File |
| --- | --- | --- | --- |
| Kimi Code from 2.10 | Moonshot AI | Agent Client Protocol, `kimi acp` | `agents/acp.ts` |
| Devin from 3000.17.27 | Cognition | Agent Client Protocol, `devin acp`; hands its commands and files to Wolfpack | `agents/acp.ts` |
| Qwen Code from 0.30.8, below 1.0 | Alibaba Cloud | Stream JSON both ways, as Claude Code | `agents/qwen.ts` |
| Muse Code from 1.5 | Meta | Its own session protocol, `muse serve` | `agents/muse.ts` |

- **One judge.** `agents/judge.ts` answers for all of them by the room's access, with the same rules as for Antigravity: Plan reads only, Ask puts each change and command to the person, Auto works in the folder and asks about what `policy.ts` holds back, and Full access still refuses what no mode allows. A yes is always for this once: for one use of a connected tool, one save of a file, one place on the network. Only the button that says Always is remembered, until Wolfpack is closed. What it cannot read, a step it does not know included, gets a no in every mode but Full access.
- **Held in their mode.** None is started in a mode of its own that does not ask, not in Full access either. One that says it went into such a mode is stopped. Muse Code changes files in the folder unasked, so in Plan and Ask its tools for files are off, and it says what it would change instead. Qwen Code runs without its subagents, whose changes would not be asked about.
- **What was refused** says why, to the agent where its protocol has room for words, and in its step in the room. A change that was refused is not listed as one.
- **Versions and logins.** `agents/facts.ts` has the versions each client was written for and the files that say whether somebody is signed in. Wolfpack checks that a login is there and never uses it. Signing in goes through the tool; Qwen Code has only a page of its own server for it, which is started on this computer under a key made up for that sign in and ended with it.
- **Models and levels** come from the tools, from a session started only to be asked. No message is sent.
- **Makers' terms.** Kimi Code and Qwen Code do not run in flows, where nobody is there, and Qwen Code takes one account.
- **Tests** use stand-ins (`test/fake-acp.mjs`, `fake-qwen.mjs`, `fake-muse.mjs`) written from the makers' own source, schemas and recorded lines, which ask for more than each mode gives.

Cursor's command line agent became Grok Build in November 2026, so it has no entry of its own, and the page says so where a subscription is added. Grok's thinking levels differ by model. They come from one session started only to be asked (`grok agent stdio`, no message), which names every model with its levels (`learnGrok` in `agents/facts.ts`). It is asked when somebody looks at the levels, or before the first turn with one saved, and again when `grok models` names a model it did not. A turn gets `--effort` only with a level its model lists.

### Devin Cloud

Devin Cloud is Devin's own tool driving Devin's own computers: `devin acp --cloud` (from 3000.18.2) relays the same protocol to Devin's servers, signed in with Devin's login and billed to the Devin account. It is an agent of its own, `devin-cloud`, whose `cloud` names the tool it comes with, so the Agents page lists it after Devin and installs and signs it in with Devin.

- **Never this computer.** It is offered no files, terminal or room tools, has no modes, and whatever it asks of this computer gets a no. What it edits is a step of its work, not a change in the folder. On its own computer nothing holds it to reading or waits for a yes, so it does not run in Plan or Ask.
- **The repository.** Devin clones what its `repos` option picks before the first message. Wolfpack picks the one that matches the room folder's remote (`remoteIn` in `git.ts` reads git's own config) and tells Devin in one line whether it has a copy, and where the person connects the repository if not.
- **Models and levels.** A session that was never sent a word costs nothing, which is how the models are listed: its option `devin_version`, with Devin's own names. Devin lists a model that thinks at several levels once per level (`devin-swe21-high`); Wolfpack shows it once, named without the level, and its levels as its thinking levels (`families` and `versionFor` in `agents/acp.ts`). The level picked is the version it runs, Medium where none is. A faster way of a model is named after it: Fast is Normal Fast.
- **The session** goes on on Devin's computer after the turn. The next message resumes the session; one whose first message Devin refused stays a draft there and is told where it works when it begins. Its page on app.devin.ai is linked after the first turn and whenever Devin put the session to sleep.
- **Devin's own word.** What it tells beside the work (status, notices, what it is billed) is not a step. When Devin puts a session to sleep, the room says so in Devin's words; when it refuses one because the account has no usage left, the room says that in full instead of guessing a time it is back.

## The Agents page

One tray for each way of paying: Subscriptions (command line tools on the person's own login), Connectors (APIs on a key, nothing else) and On this computer. `src/lib/seats.ts` works out what stands where and in which words, from what the main process reports, and is tested without a window; `src/views/Agents.tsx` draws it, `AgentSheet.tsx` holds everything about one agent, `AddAgent.tsx` leads from a tool that is not there to one that is signed in, and `Connect.tsx` tries a key before it saves it.

- A tool shows up in Add account by itself once it is in the catalog of the main process and in `shared/makers.ts` (install line, page, what a person signs in with). An API needs one entry in `src/lib/apis.ts`.
- A compartment names the maker, the tool and the account first, then the plan and the login, then why the agent cannot take work, if it cannot. Numbers come from the provider or the ledger, and where neither says anything nothing is shown.
- An account made while adding and left without a sign in is taken away again, unless its sign in still waits in the browser.
- `navigate({ name: 'agents', add: true })` opens the page on the tools to add, `id` on the sheet of one agent.

## Command line tool updates

`electron/toolversions.ts` serves the Agents page. Use `toolFor(agent)` from `shared/versions.ts` to match a CLI to its row. All logins of one tool share a row. `tools:versions` lists installed tools without a network request. Call `tools:check` from Check again to get the same list with available releases. A successful answer is reused for an hour. Only `settings.toolUpdates === true` enables daily checks, starting after five minutes. A check never installs anything.

`tools:update(id)` accepts a known tool id only. It returns the final result and emits `tools:update` with `id` and `state` as the job moves through `queued`, `running`, then `done`, `old`, `failed` or `stopped`. A verified result has `version`. A failure has `error`. The current result also travels on the row as `update`. `tools:stop(id)` cancels a queued or running job.

The installer is identified from the executable and its links or shims. When `canUpdate` is false, `line` is only for the person to read or copy. Each manager runs one update at a time. CLI turns and background work share a lock with the updater until the original command answers `--version`. A turn requested during an update says when to try again.

## New models

The tools get new models without a word, so `models.ts` reads each agent's own list 25 seconds after the start and every four hours, remembers what stood there (`models/seen.json`) and tells what is new. A card in the corner names it, one click uses it and the same button takes that back. For two weeks the model also carries the word "New" where models are picked. Settings → Rooms turns it off and looks at once.

- **Where a list comes from.** Codex keeps its own in a file. OpenCode, Grok and Antigravity print theirs. Claude Code names its models when a program starts it to drive it, so it is started that way with hooks and MCP servers off, asked only for that, and stopped: no message is sent and nothing of the plan is used. Agents behind an API have a page for it.
- **What is news.** The first time a list is read, everything in it is new to Wolfpack and little of it to the person, so only what its maker dates to the last two weeks is told. A model that goes and comes back is not new again, and most of a list new at once is a list that is written another way now. OpenCode, OpenRouter and other lists of more than 60 offer something every day, so of those only what costs nothing is told.
- **What is in use already.** A name such as `opus` leads to the newest Opus by itself. The card says so instead of offering a button.

## Workshop

The Workshop is a copy of this source in the app's data folder, on a branch called `mine`, where agents build what the person asks for. `WORKSHOP.md` is what they are told. Their changes are commits on top of the source the running app was built from, so a new version of Wolfpack is the same commits moved onto its source.

- **Which source.** A release is copied from its tag on GitHub, one version deep. A build made on this computer writes its commit and its folder to `out/source.json` (`scripts/build.mjs`) and is copied from there. When that folder is gone the page says so, since the tag of the same number would be another app.
- **The first idea starts early.** An agent reads for a while before it runs anything, so its room opens once the source is there, while the packages still arrive. Later versions install packages only when the lock file asks for others.
- **Try it** checks the types, builds, copies the result to `.live/<id>` in the copy and starts it out of sight with an empty profile. Only when its pages have drawn does Wolfpack close and open as that build. Agents go on building in the copy without touching the version in use. Nothing is switched while an agent works anywhere, because the restart would end its turn.
- **Which one opens.** `start.ts` runs before anything else in either build. It opens the person's build in the same process when they chose it and it was made from this app's source. A build that has not drawn its page after 45 seconds, or fails before, is put aside with what it printed, and the standard one opens and says so. `--standard` on the command line opens the standard one whatever was chosen.
- **When something fails,** the page and the room show what was printed, and an agent can be sent to put it right with exactly that. A conflict with a new version leaves everything as it was. When only the lock file is torn, npm writes it anew and nobody is asked.
- **Undo** keeps the work on the branch `away`, so it can be brought back.

`npm test` runs the steps on a small made-up repository. `node test/lab/workshop.mjs` runs the whole of it on this source in a window of its own: first idea, a mistake an agent has to fix, the restart, switching back and a build that does not open.

## Saving

Three things Wolfpack does lower what a turn costs. Each is counted on its own turn in the ledger, with what it cost taken off. What an agent's own prompt caching saves is not counted as a saving of Wolfpack.

- **Shortened command output.** `hands.ts` answers a Claude Code hook before each command. A command that only logs and ends by itself, such as a test run, a build or an install, runs with its output going to a file, and `room/trim.ts` keeps the start, the end and the lines that look like problems. The agent gets that and the path of the file. Commands that print content, such as `cat`, `git diff` or a search, are never touched. Neither is a dev server or a watcher, or any command in Plan or Ask.
- **Cache lifetime.** Claude Code on a subscription stores its cache for an hour, which costs twice the input price to write. A session nobody is waiting on, a flow or a crewmate called for one job, stores for five minutes at 1.25 times instead. The lifetime is chosen when a session starts and kept, because a request asking for one lifetime does not find entries written for the other. For a session a person talks to, the engine reads it once more just before its cache runs out, in a copy of the session that is thrown away, so the next message finds it cached. The reads for one pause never add up to more than a fifth of what a cold start would cost.
- **Scripts over connected tools.** Instead of the tools of the connected MCP servers, an agent is lent two, `find_tools` and `run_script` (`room/scripts.ts`), after Anthropic's [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp). The script calls the tools itself, as in `await tools.github_list_issues({ ... })`, and only what it returns or logs reaches the agent, so a long result is filtered, counted or passed into the next call without being read. It runs in a worker inside a hidden window of its own (`sandbox/`): a session that cancels every request, a policy that allows no connection, no Node, no app API and no storage. `test/sandbox.ts` tries the ways out. The script reaches the tools it was given and nothing else, and every call goes through the room's mode, so Ask still asks. Stop ends it at once, a question still open when it ends is withdrawn, and the step in the chat names the tools it called. One that worked can be kept for the folder, in `scripts/` in the data folder. With **Hide emails and phone numbers** on, what a script hands back shows placeholders and the connected tools and the browser get the real values; what they stand for is kept in memory only. Switched off in Settings, the connected tools are lent as they are. Agents behind an API are lent no connected tools either way.

A resumed session also gets only what changed: not its own turns, what its tools brought back during them or the notes it saved, and a crewmate gets a briefing instead of the conversation. That is not counted, since without Wolfpack there would be no such memory to send.

Where the numbers come from:

- **Tokens** are what the agent reports for the turn. A turn that was stopped or hit a limit ends without a report, so `agents/log.ts` reads it from the log Claude Code or Codex keeps. The same goes for a resumed session whose running totals do not fit the last ones on file.
- **Dollars** are API list prices. Claude Code reports its own; Codex tokens are priced with OpenAI's rate card in `shared/prices.ts`. A model or an agent without a known price has tokens and no dollars, and the pages say so. Nothing is priced after the fact.
- **Served from cache** is cached input divided by all input, as reported.
- **The estimates** are shortened output and what a script kept back, at four characters to a token, priced as new input. For one script no more than 400,000 characters count, about half of what an agent can hold.

`npm run bench` runs the same tasks in plain Claude Code and in a room and prints what each cost. It uses real agents and real usage.

## Git in the room

A room whose folder is a git repository shows its branch, changed lines and the next useful step in the top bar (`src/ui/GitBar.tsx`, order: git, then the folder button). The step is a pure function (`nextAction` in `shared/git.ts`): changes to commit, then push, pull, or a pull request, with the reason on any button that is off. In a folder without git the bar shows nothing; the room menu offers "Keep versions of this folder", which runs `git init` with a sensible `.gitignore` and no first commit.

- **How git runs.** `electron/git.ts` starts the person's own git (`findGit`, no shell, `GIT_TERMINAL_PROMPT=0`), one writer per folder, capped output and timeouts, `-z` parsing. Status never lists Wolfpack's own `.wolfpack/` drawer or files seen through a linked folder. `into()` in `main.ts` finds `info/exclude` through `gitExcludePath`, which follows a worktree's `.git` file and `commondir`; the snapshot shadow repository (`snap.ts`) keeps its own git dir and is unaffected by worktree folders.
- **Committing.** The sheet (`src/ui/CommitSheet.tsx`, Ctrl+Shift+G) stages only the ticked files into a temporary index that starts from HEAD (`read-tree`), commits from there, then marks the ticked files clean in the real index. What was staged before stays staged for everything unticked, hooks and signing run as git runs them, and a slow hook streams into the sheet (`git:live`) and can be stopped. The message task goes to an agent of the room out of sight (`Engine.commitMessage`, over `errand`, summary and patch capped), arrives while the sheet is already usable, and never overwrites typing; the fallback is a plain sentence from the file names. Files that look like secrets start unticked. Undoing one file copies its current content to `.wolfpack/git-undo/<stamp>/` first.
- **Push, pull, pull request.** Push sets the upstream when missing. Pull is `--ff-only`; a refusal changes nothing and offers a drafted message in the box (un-sent) for the crew to reconcile. "Open pull request" builds the host's own compare page from the commits ahead of the default branch (GitHub, GitLab, Bitbucket; capped text).
- **A room in its own copy.** `electron/copies.ts` makes a git worktree on a new `wolfpack/<slug>` branch under `<Wolfpack rooms>/copies/`, never inside the repository, carrying uncommitted work only when asked (staged patch with `--index`, then unstaged, then untracked files; links are skipped, never followed). The room's `workspace` points at the copy and `RoomMeta.copy` remembers source, branch and base. Bring it back merges the branch into its base in the original folder (conflicts abort the merge, leaving both sides untouched, and offer the crew a drafted fix in the copy), then removes the worktree — links unlinked first — and the room moves back. The merged branch stays in the repository. Deleting such a room offers to delete the copy only when it is clean.

Tests (`test/git.ts`) make real repositories in temporary folders with a bare folder as the remote; `test/lab/probes/git.mjs` walks the same flows in the real window.

## Files and other tiles beside the chat

Tiles beside the room's own chat are kinds (`src/lib/kinds.ts`): the files, the subagents' chats, and the canvas next. `Beside.tsx` lays out whichever are open, from the chat outwards by `order`, each at its own saved width except the one that flexes. Their widths are what they are asked for but the flexing kind's, which takes the rest; where their least widths together do not fit, the tiles lie one above the other, and in a room narrower than 760 px they stand above the chat, covering it where that is too low as well (`src/lib/tiles.ts`).

How a kind is added, with files as the example (`src/ui/FilesTile.tsx`, last line):

1. Write the component, `view: ({ c, kind }) => …`; `c` has the room, its folder, the agents and what they are changing now.
2. Call `registerKind({ id: 'files', title, icon, order, least, width, key: 'e', view, host })` and import the file in `src/ui/kinds.ts`.
3. `least` is the width it still reads at, `width` the first one, `flex: true` makes it take what the others leave. The saved width is kept under `tile.<id>`.
4. Its button in the room's top bar is shown unless `button(c)` says no (the canvas will answer by whether the room has one); `key` is Ctrl+<key>, also in the palette and the shortcuts sheet (`App.tsx`, `Navigation.tsx`).
5. It opens and closes by code with `openTile(room, id, arg)` and `closeTile(room, id)`; the component reads what it was asked for from `c.tiles.get(id)` (files: a path and line, the canvas: what was drawn). `host` is mounted with the room even while the tile is closed, for keys and sheets (files: Ctrl+P).
6. A kind that keeps its own state sets `open` and `toggle` instead of using the room's list.

Files are read and written only by the main process (`electron/files.ts`; pure parts in `shared/files.ts`): every path from the window is checked there, links and `..` followed and refused where they lead out of the room's folder or into a `.git` or `.wolfpack` at any depth (short names included), with no network path, device name or stream, files over 12 MB are refused, and nothing starts through a shell. Saving keeps line ends, encoding, byte order mark and a missing last newline, and never overwrites what changed on disk (the hash read with the file is sent back and checked through the handle that writes; a write that breaks off is put back). The window then shows both copies line by line and offers Replace disk copy or Discard my edits, and a tab closes only once its text is on disk or let go. `files:find(room, words, max?)` ranks a listing from `git ls-files` (or a walk with `.gitignore`), changed and recent files first; 100,000 files take about 0.4 s the first time and a few ms after. "Open in" finds editors at their usual places and on the PATH, and starts the program itself with the path as one argument; a batch file is never started.

The text area holds the whole text and its own caret, undo and selection; under it only the visible lines are drawn, coloured (`src/lib/colourlines.ts`). Comments on lines (`src/lib/notes.ts`, `src/ui/Notes.tsx`) wait per room, kept in preferences, shown as chips above the message box, and added by `Room.tsx` to what is sent (`withNotes`), as `Note on <path>, lines a-b:` with the quoted lines and the note; the changes view (`Changes.tsx`) writes them the same way.

## Terminal and project buttons

A drawer under the message box (`Ctrl+J`, the terminal button in the room's top bar) holds real shells, and `Run` in the top bar starts what the folder offers. Files: `electron/terminal.ts` (shells, node-pty), `electron/runs.ts` (runs and the one `wireTerminal` that main calls), `shared/runs.ts` (pure: offers read from a folder, local addresses in output, quoting, typed lines), `src/lib/term.ts` (one xterm screen per shell, kept while the shell lives; xterm itself is `src/lib/screen.ts`, loaded with the first screen, so it is not in the window's first bundle), `src/ui/TerminalDrawer.tsx`, `src/ui/RunMenu.tsx`, `src/terminal.css`, `test/terminal.ts`, probe `test/lab/probes/terminal.mjs`.

- **The person's own, outside the access modes.** Only the main process starts a shell, in the room's own folder, from the list `findShells` made (PowerShell 7, Windows PowerShell, cmd, Git Bash, WSL; elsewhere the login shell and the usual others). The window sends a room id, a shell id and a size, never a path or a line to start. Agents have no tool to type in a terminal or to read one: nothing in the engine or the room's tools reaches `Terminals`, on purpose. What the person wants the crew to see goes over by hand: selected output into the message box (`Ctrl+Shift+Enter`, or `Send to message`) as a quoted block with its command, capped from the end.
- **Shells outlive the drawer.** They keep running when the drawer is hidden or the room is left, and end with the room (`room:remove` and the farewell callback close them) or when the app quits (`before-quit`, once, after the farewell wait). A window that attaches again gets the last 256 KB of output (`term:attach`) and then only what is new, by position in the stream.
- **Output** goes to the one window holding a tab, in bundles about every 16 ms. The window acknowledges what it drew (`term:ack`); above 1 MB unread the shell stops being read until it is below 256 KB. UTF-8 is set at start (PowerShell, cmd), `TERM` by hand, the scrollback-wiping clear (`ESC[3J`) is dropped, and output still on its way when a process ends is sent before the tab says it ended. A size under 2 columns (a hidden drawer) is never applied.
- **Runs.** `runs:offers` reads package.json scripts (dev, start, test, build, lint first; package manager from the lock file), Makefile, justfile, pyproject.toml, Cargo.toml, go.mod and compose files, by name; script names that are not plain are not offered. Nothing runs before a click. The window shows the command with what stands behind it (the script and its pre and post hooks, the lines of a recipe) and sends back the offer id and its `proof`, a hash of the folder, the command and the scripts of that file: anything changed meanwhile does not start, by the button or by Run again, and is shown again. The first time in a folder, and after every such change, the person is asked; the yes is kept once the run has started. A run is its own tab (`cmd /c` or `sh -c`, `BROWSER=none`), ends with its exit code, and again starts in the same tab. A loopback address in its output (`localAddress`) offers `Open` in Wolfpack's browser; `Stop` ends the process tree of that one tab (closing its pseudo console on Windows, the process group elsewhere). A closed tab hangs its shell up, since an interactive shell takes no notice of SIGTERM, and what is still there after three seconds is killed.
- **Keys.** In the terminal only `Ctrl+J`, `Ctrl+Shift+...`, `F1` and `F8` reach the app; `Ctrl+E`, `Ctrl+P` and the rest belong to the shell. `Ctrl+F` finds in the output, `Ctrl+C` copies when text is selected, several pasted lines are shown with the shell they would go to and asked about first, a question that another tab or room takes away; the line break at the end of a paste is left out, so that Enter stays the person's.
- **Packaging.** node-pty is the app's first native module. It is a dependency, `external` in `scripts/build.mjs`, loaded by name on first use, unpacked (`asarUnpack`), without sources, `.pdb`, `.map` and other platforms' prebuilds, and `npmRebuild` is off: its N-API prebuilds load in Electron without a compiler. On a Mac it starts shells through a small helper that npm unpacks without the right to run, so `scripts/after-install.mjs` gives it that right. There is no Linux prebuild: a Linux package needs `npm install` with scripts on the build machine, otherwise the drawer says in one line that the terminal could not start and `!` commands go on working.

## The canvas

Every room has one board beside the chat where agents draw screens, posters, diagrams and components while the person watches, points at things, changes them by hand and comments. It is a tile kind (`src/ui/Canvas.tsx`, registered like files), its button is in the room's top bar only once the room has a frame, and it opens by itself at an agent's first drawing in a turn (closed stays closed for that turn).

- **One static HTML document per frame**, in `<iframe srcdoc sandbox="allow-same-origin">`, never `allow-scripts`, with the policy `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:` written into the document. The iframe never takes the pointer: the stage asks `contentDocument.elementFromPoint`, walks up to the outermost element that does not fill the frame (Ctrl takes the deepest, double-click goes one in, text is edited where it stands) and draws the outlines.
- **Nothing reaches a frame uncleaned.** `shared/canvasdom.ts` parses with DOMParser (inert: nothing runs, nothing is fetched) and builds a new document from allowed tags, attributes and CSS, read by the browser's own CSS parser. Links lose their address, forms are unwrapped, buttons are `type=button`, addresses other than `data:` and `lb:<sha1>` pictures go, and every element is stamped `data-lb="e12"` (body `e0`, head `h0`). The result is re-read until it is its own fixed point, so what is shown is the tree that was checked. It runs in a hidden window of the main process (`electron/canvas/page.ts`) in a session of its own where every request but `data:` is cancelled, with no window it can open and no navigation. `test/lab/canvaswall.ts` is the proof, run by `test/canvas.ts` inside this repository's Electron: 33 hostile documents (`test/lab/hostile.ts`) go through the cleaner, are shown in a sandboxed iframe under the packaged policy, clicked and typed at, and drawn by the picture page; a server on this computer counts requests, windows and navigations and a marker shows scripts; nothing may leave. Controls check that the instruments work.
- **Steps** (`text style attr add replace move copy remove frame drop`) run in order, all or none, on the latest document; a step on what someone removed is refused by name. Each returns its inverse (an undo can also use `inner` and `n`, which put back exactly what a removal took). The person's Ctrl+Z undoes only their own steps; an agent's turn is put back by `canvas:turn`.
- **On disk** under the app's data, never in the room's folder: `canvas/<room>/canvas.json`, `docs/<sha1>.html` (never rewritten), `pics/<sha1>.<ext>`, `past.jsonl` (the board when each message was sent, and each frame as a turn first changed it). Fork copies the board as of the cut, delete removes it, rewind puts the message's board back and can be undone. Limits: 60 frames, 256 KB and 3,000 elements each, 100 steps, pictures 5 MB (named by path inside the room's folder; the reason a path was refused is told to the agent).
- **Agents** are lent `canvas_look`, `canvas_draw`, `canvas_edit` and `canvas_answer` in every mode (they touch nothing in the folder); a crewmate asked only a question gets `canvas_look`; side by side, agents change only their own frames. Each answer carries the elements as `e9 button 350x48 "Order now"`, what was dropped, what is cut off or overlaps, and a picture of at most 1,568 px.
- **The window** gets the event `canvas` (frames, comments, the changed documents) and calls `canvas:get`, `canvas:edit`, `canvas:frame`, `canvas:remark`, `canvas:turn`, `canvas:save`. New documents are morphed into the iframe by stamp (`src/lib/morph.ts`), so nothing flickers and the element being typed in is left alone. What is selected is a chip above the message box and joins the message as `[pointing at e9, button "Order now", in frame f2 "Checkout". "This" means that; look before you change it.]`.
- **Keys** count only while the canvas has the focus: V, H or Space, F, C, + - 0 1, arrows, Enter, Escape (which never stops the agents), Tab, Delete, Ctrl+D, Ctrl+Z.

## Windows

One process runs per profile, because two would write the same rooms over each other. That one process opens as many windows as wanted (New Window in the File menu, or a room's Open in new window), and each room has its own queue in the engine, so rooms work at the same time. Everything the main process sends goes to every window, which is what keeps two windows on one room in step. Only the app's own windows may call the main process; pages in the agent browser and the sign in windows it opens are refused. The browser's pages are drawn in one window at a time, the last one to open the Browser page.

## Imported chats

`import.ts` lists the sessions each agent keeps on the computer and turns one into a room: the person's messages, the agent's answers and a count of the commands and edits, never the raw records. The room is made in the folder the chat was held in. Claude Code, Codex and Grok are handed their own session back, so they remember all of it and are not sent it again. Gemini CLI cannot take a session back, and neither can any agent when the folder is gone, so those read the conversation from the room, the newest part first, with a short summary in shared memory.

## Data

The store keeps 30 recently used logs, plus any still needed by windows, phones, active turns or pending writes. Room summaries record open decisions and possible limit stops. At startup the store indexes older or stale logs once, yielding between rooms. Search reads one room at a time without filling the cache.

A room keeps its last 60 message checkpoints. The private Git repository stores each as an independent commit. After the room list saves, cleanup protects every room's references, including archived rooms, forks and Undo messages. The startup sweep runs one folder at a time after the window opens. It gives retained older commits shallow boundaries so their original IDs still work. An interrupted cleanup can resume on the next sweep.

Home pastes and phone uploads move from the app's staging folder into the room's `.wolfpack/attachments` on send. Files selected elsewhere keep their originals. Phone upload IDs follow the move so the same attachment can go with a retry.

Each room is one `.jsonl` file of events in the app's user data folder. Settings, the ledger and plan readings sit next to them as JSON. Wolfpack sends data to the agents you use and to the company behind each login when it reads plan limits. Feedback and the anonymous count go to the addresses in `shared/links.ts`; while those are empty nothing is counted, and feedback opens as a public issue on GitHub that you read before you post it.

## Rooms that say what happened

- **State.** `shared/roomstate.ts` is the one reading of a room: needs you, working, failed, done, or nothing, and which room F8 goes to (`nextRoom`). New optional fields on `RoomMeta` (also on `RoomSummary`): `ended` (set in `settle`), `looked` (last time the room was open in a focused window, not `seen`, which is what the agents were told), `unread`, `later`. Old rooms have none of them and stay quiet.
- **Taskbar.** `electron/taskbar.ts` paints the count (`shared/badge.ts` draws it by hand) and flashes once; `emit('rooms')` in `main.ts` feeds it.
- **Undo.** Deleting goes through `room:farewell`/`room:undo` (`electron/farewell.ts`): the room is hidden in `Engine.hide`, and removed after 6.5 s or when the app closes. Nothing is written until then. A toast takes one optional action (`Tell` in `src/lib/toast.ts`), also run by Ctrl/Cmd+Z.
- **Closing.** `electron/leaving.ts` is the one place that decides whether the app may go away when the last window closes: `exit.keep(() => …)` adds a reason to stay (a Mac, the tray the phone page uses), `exit.settle()` says no more questions (Windows shutting down, an update installing, a relaunch). `electron/closing.ts` asks in the `leave:ask` sheet when agents work, and never dead-ends: no answer in 3 s, or a second try to close, lets it go. The lab does not ask unless `LB_ASK_CLOSE=1`.
- **Cut short.** `RoomMeta.running` marks a turn while it runs; a crash leaves it, closing turns it into `cut` and keeps the queue (`queue`). After the start `Engine.recoverCuts` shows the panel at the top of the room (`src/ui/CutShort.tsx`), with the waiting messages and whoever else works in the folder; `continueCut` goes on in the same session. With `settings.carryOn` it does so by itself, at most twice in a row without a turn ending properly (`autos`).
- **Stopping.** Stop gives a talk agent 1.5 seconds to save its session. Quitting skips that wait. On Windows, `finishStops()` waits for `taskkill /t` on each live child started by Wolfpack, excluding detached editors and local servers. Kimi is asked once per new session to finish its commands before answering. Its optional usage updates cannot reliably identify when a background task ends.
- **Awake.** `electron/awake.ts` holds the one power save blocker for the phone page and for agents at work (`settings.keepAwake`, 60 s after the last turn, not for rooms only waiting). `launch()` in `electron/system.ts` lowers the priority of what it starts.

## Wolfpack on a phone

Settings, Phone turns it on. The main process then serves one web page on this computer's address in the home network, and on its Tailscale address where Tailscale runs, never on all addresses (`electron/phone/net.ts`). Callers from anywhere else are cut off, as are other host names, origins and methods (`server.ts`).

**Letting a phone in.** The code on the screen holds a secret behind the `#`, which no browser sends anywhere. It is good for one phone, five minutes and five wrong tries. Whoever has it may ask; only a yes on this computer, next to the four digits the phone shows, creates the phone (`phones.ts`), and the card says what it then gets: all rooms, up to which mode, and whether it may see the screen, which is a setting of its own and off at first. The app on an iPhone's home screen has a store of its own, so a phone that is in may ask for a code for it (`code`), which needs a yes like any other; a key never stands in an address. Its key is sealed with the system's keychain like the keys of services.

**What the two say to each other** is written down in `shared/phone.ts`. Every message is AES-256-GCM under a key of the session (`shared/seal.ts` on the page, `electron/phone/seal.ts` here), bound to what it is for and to its number, so one that is caught and sent again opens nothing. The page itself comes over plain http, which someone inside the same network could change; that is why the app says to use Tailscale in a network one does not trust.

**What a phone may do** is the table in `calls.ts`, and nothing else exists for it: no keys, accounts, settings, tools or paths. Modes stop at what Settings allows and never reach Full, a command is allowed once and never for good, lines that start with `!` are refused, and files come only from what the room shows: attachments and pictures of a step go under a mark (`markFor`), and a picture in an agent's words counts where the words show it, not where they name it. What leaves the computer is written out field by field in `view.ts`, where folders and files are named from the room's folder on. A file sent from a phone waits in `attachments/from-phone` until a message takes it, a day at most.

**The stream** carries the state first and then what changes: whole events in order, the work in progress at most every 300 ms and only what is new in it. A phone that was away says which event it has last and gets those after it. Calls that change something carry an id and run once, however often they arrive. A message keeps that id in the room's log and queue (`sent`), so this holds after the app was started again too.

**The page** (`phone.html`, `src/phone/*`, `src/phone.css`) is a second entry point that wears the same look as the window (`src/phone/look.ts` reads `src/lib/themes.ts`; the sheet holds only what is drawn before that has run). It has no bridge to the main process: `stand.ts` answers the few questions the shared parts ask from the page's own state, and everything else goes through the sealed calls above. One room is followed at a time, and the history it keeps decides what the next line asks for (`link.ts`), so a page that slept, was hidden for the home-screen page, or was loaded again loses no events and doubles none. A message written with no line waits in the outbox on the phone; once it has been attempted only a confirmation under the same id can settle whether it arrived, so it is never silently turned back into a draft. Stop, Send now and answers, those in one's own words included, are never queued on the phone: they need the line now or not at all. An answer names its card; an ordinary message from a phone never answers a question.

**Telling the person, waking, and the screen.** While the page is open a new need shows in the title as "(2) Wolfpack", buzzes once where the phone allows it and is spoken politely (`src/phone/alert.ts`); nothing leaves the computer. A hidden page sleeps and hears nothing, so a phone in a pocket is told nothing: that needs a push, either through a service the PC calls with a topic the person pastes (opt-in, no room text in it) or real Web Push, which needs HTTPS. After sleep or a returning network the list and cards are dimmed with "Checking your PC" until the first fresh `hello` (`State.checking`), so nobody taps old state. The root and the sheets follow the visual viewport (`top: var(--down)`, `height: var(--tall)`), written from the documentation and not yet tried on a real iPhone. The asked card in a room takes 45 % of the height at most with Deny on the left and Allow once on the right; a command is cut after 3 lines in the list and 4 in the room and says how many lines are left. A failure note stays until tapped, a good one goes after 3 s. `phone.html` names a web app manifest that `electron/phone/page.ts` makes from the icons the page names.

**Ceilings hold inside the engine, not only at the calls.** A phone's mode is capped where the call is made (`phoneAccess` in `shared/phone.ts`), and again where the work happens: an answer to an agent holding its turn keeps the turn's own access, a queued phone message is sent at the lower of the mode it was sent in and what Settings allows now, and a command allowed from a phone is allowed once even if the tool would otherwise remember it. The engine also remembers which phone queued what (`room/engine.ts`): Stop from a phone hands back only that phone's messages, renaming nothing on the computer, and removing a phone or turning access off gives every phone's queued messages back to the desktop instead of letting them run later. The written-down queue keeps the phone too, so after a restart a removed phone's messages go to the message box and the others run in what their phone may now (`continueCut`). Approvals that run something themselves (a flow, a retry) are answered on the computer only.

**The Telegram bot** (`electron/remote.ts`) is held to the same rules: a yes is for this once and goes through `answerPhone`, Plan gives none, a choice that runs a command, makes a flow or tries again is left to the computer, a line that starts with `!` is refused, and its mode is checked where it comes in (`Remote.set`) and stops at Auto, also when an older Settings saved Full.

While it is on, closing the last window leaves Wolfpack in the notification area and the computer stays awake (both in `electron/main.ts`). Tests and the lab listen on 127.0.0.1 only (`WOLFPACK_PHONE_LOOPBACK=1`). The probe `test/lab/probes/phone.mjs` pairs a phone-sized second window with the lab app through the real pairing code and walks every screen in both looks; `test/phonepage.ts` covers the link and the queue against the real server.

## The message box and long rooms

- `src/views/Composer.tsx` is the box. `@` offers agents, then the room's files and folders (`box:find`
  in `electron/box.ts`: `git ls-files` or a walk that skips heavy folders, ranked by `shared/finder.ts`,
  changed and lately touched first). A mention is the relative path, quoted when it has spaces;
  `shared/address.ts` never reads `@name.ext` or `@name/` as an agent. To use the full file finder
  once it exists, call `files:find` in place of `box:find` in the effect that fills `found`.
- A paste over 32 KB or 400 lines is saved as an attachment (`attach:data`, name `pasted-<lines>l-...txt`)
  and shows as a chip (`src/ui/Pastes.tsx`); `paste:read` returns it, and only files with that name in an
  `attachments` folder. Ctrl+Shift+V pastes text as it is.
- Ctrl+S puts the text and its attachments away (`src/lib/stash.ts`, `localStorage` key `lb.stash`, kept
  per room and as a whole). Ctrl+Enter on Home starts a room and stays there (`onBackground`). What it started is said on a line of Home itself (`.asidenote`, its place always kept, with Open), for as long as that room works or waits, not in a toast.
- Edit and send again: `room:redo` (`Engine.redo`) takes that message and what followed out of the same
  chat (`Store.splice`), with their subagent chats, pins, notes and decisions, starts fresh sessions,
  optionally puts the folder back first as rewind does, and sends the new text. `room:splice` tells the
  window and the phone, and `src/lib/unwind.ts` draws it: a seam rises from the message box to the cut and
  the rows drain away under it. What went is kept five minutes, or until the next message, for Undo
  (`room:unredo`). Nothing is archived and the view does not reload. A turn stopped by the change adds
  nothing afterwards.
- `/btw` and Ask beside: `electron/aside.ts` runs the lead agent in Plan access with the room so far as its
  brief. Its chat is a `SubChat` served by `Engine.sub` and drawn by the subagents' area (`Sub.aside`); it
  is never in the room's log and goes when its room is deleted or the app closes. Events: `room:aside`.
- Steps shown in the chat: `src/lib/calm.ts` (`lb.calm`: all, only what went wrong, none).
- Long rooms: rows are `memo`ed against a stable `actions` object, and `src/box.css` lets rows out of
  sight skip layout (`content-visibility`); the whole chat is drawn again while the room is searched.
  `src/ui/Marks.tsx` marks the person's messages once the chat is three screens long. Measure with
  `node test/lab/probe.mjs test/lab/probes/long.mjs`.
- Quiet rooms: rows land with `backwards` fill, never `both`. An animation that has ended but still fills keeps
  its element a layer of its own, and 1,200 such rows made every frame of a long room cost 5 to 9 ms. Clocks on
  screen go through `useNow` (`src/lib/now.ts`), which stands still while the window is hidden and catches up
  when it is back. Probe: `test/lab/probes/quiet.mjs`.
- Drawn rows: a room opens with its last 40 events drawn, from where a turn starts (`src/lib/earlier.ts`), and
  `src/ui/Earlier.tsx` draws 10 more each time the reader comes within two screens of the top, or on Earlier
  messages (from the keyboard only on Enter). The view is held by hand (`overflow-anchor` is off for that one
  update, the new rows are drawn whole for two frames, and `glide.settle()` keeps glide from reading it as rows
  moving); the browser's own anchoring broke there, as glide's translate switches it off. A search draws every
  row; a jump, a mark or a room opened at a message draws from that message's turn and goes there at once. Rows
  once drawn stay while the room is open. Probe: `test/lab/probes/earlier.mjs`.
  Idle time draws ahead (`useEarlier`): 10 events per idle callback, never within 500 ms of a key, a pointer, the
  wheel or typing, nor while an answer is written or the way up has the focus, up to 120 events beyond the opening
  40, and further while the reader is within 8 screens of the top. That cap holds a fast flick of 60,000 px
  (long.mjs) with no page drawn on the way: 0 frames over 25 ms, where drawing them on the way had 8 to 11.

## Accessibility

- A room speaks to a screen reader through `src/ui/Announce.tsx`: one polite region that says short facts together after 700 ms (`src/lib/announce.ts` decides what, and is tested in `test/announce.ts`), and one `role=alert` region for an approval or question that waits for the person. The urgent one also focuses the card (`data-needs` on the approval and on `QuestionCard`), unless the person is typing in a field or has a sheet open. The transcript is a named `role=log` with `aria-live=off`, since its text streams.
- Toasts: one permanent `.sr` live region in `App.tsx` whose text changes; the visible `.toast` waits while it has hover or focus, and a failure stays until Dismiss.
- `--control` is the edge of a field, switch or check: the ink thinned out to 3:1 on all three surfaces (`controlEdge()` in `src/lib/themes.ts`). Cards and chips with words keep `--line`. `test/lab/contrast.mjs` `edges()` checks the rendered edges and `a11y.mjs` fails on any under 3:1.
- Windows high contrast: `src/styles/forced.css`, one block that gives fields, chips, checks and cards an outline (box-shadow is dropped there) and keeps `Highlight` focus.
- `useModal` remembers what had focus before a sheet's own field took it, so Escape gives focus back to the opener. `test/lab/probes/keyboard.mjs` opens the main sheets by keyboard and also runs 480 x 320 and forced colours.

### Usage pass (23 Dec)

Setup step 2 (`src/views/Onboarding.tsx`) opens the Agents page's own `AddAgent` sheet on one tool, for each tool that is missing (Install) or signed out (Sign in); it no longer waits a fixed time after the scan. A question's "Let <agent> choose" shows its one-line meaning (`src/ui/Question.tsx`, the phone's `Needs.tsx`). Approvals read Run / Don't run, and Allow / Don't allow for edits, in the room, on Needs you, on the phone and in Telegram; the session button says what it does. `nextRoom` in `shared/roomstate.ts` takes `kind`: F8 uses `'needs'` only, the palette entry "Next finished or failed room" uses `'result'`. The Agents badge in the sidebar counts only agents that were set up and cannot be used. Every date and clock is `en-GB` (24 hours, day first), numbers and money `en-US`. A room with no events keeps its panel closed until the first message or until the person opens it. This pass's small rules live in `src/styles/use.css` (`--amber` for everything that waits, ink meters, the canvas inspector's fields); probe `test/lab/probes/use.mjs`.

## Errors and trust

- A message with no checkpoint is recorded in `RoomMeta.unsaved` (`Snapshots.attempt` says why); the room
  shows one line under it. The rewind confirmation names what a rewind leaves alone and that it stops the agent.
- `Engine.fallback` stays inside the crew (and other accounts of the same tool). Anyone else, or an agent
  paid per token, is offered in a `decide` card after a wall with `held: true`; a dropped connection
  (`isNetwork` in `shared/wall.ts`) offers "Try again" first. Flows have nobody to ask and keep the old rule.
- The mode the person chose last is saved and comes back at the next start, Full access too (`shared/access.ts`; the owner chose that on 23 Dec 2026). Anything that is not a mode starts in Auto.
- `LiveTurn.heard` is the last time the process produced anything. A command line agent silent for
  `Engine.silentAfter` (10 min) gets `silent`, shown as a row with Stop and Keep waiting (`room:keepwaiting`).
- `electron/trouble.ts` keeps what the window must tell: writes that fail twice (`Store.write`, the room list)
  and files set aside as damaged. Event and calls: `trouble`, `trouble:retry`, `trouble:ack`; the closing
  question also asks when lines wait (`Closing.unsaved`).
- `readJson` (`electron/store.ts`) moves a damaged file to `<file>.unreadable-<time>` and tells it before its
  fallback stands in; give it the window's words for the file as the third argument. One that cannot be moved
  is copied, one that cannot even be copied is never written over. Every write is flushed (`fsync`) before
  its rename. `rooms.json.bak` is the list before the last write; when neither can be read the list is made
  again from `rooms/*.jsonl` (`restored: 'logs'`), each room in the folder of its last command or
  attachment, else the Wolfpack folder.
- `wallFix` marks stops that are not bugs (not installed, signed out): they get a button into Agents, no Report this.
- `costWords` (`shared/cost.ts`): a figure is plain only for `via: 'api'`, else "worth 48¢ at API prices".
- `Flow.skipped` records runs the computer missed.

## Muting and quiet hours

`RoomMeta.muted` (set with `room:mark { muted }`) keeps a room out of the OS banner, the sound, the taskbar flash and the badge (`muted` in `RoomFacts`, read by `attention` and `startedNeeding`); the sidebar still shows its state and a muted mark. `Settings.quiet { on, from, to }` ('HH:MM', may cross midnight) stops banners and the flash between the two times, and `Settings.sound === false` makes banners silent. The rules are pure in `shared/hush.ts` (tests in `test/notify.ts`). Phone forwarding is not affected by either. All fields are optional.

## Text size and reduced motion

`settings.textSize` is the window zoom in percent, always one of `SIZES` in `shared/textsize.ts`; unset or anything else means 100. `electron/comfort.ts` answers the `size` call (-1, 0, 1 or an exact percent), saves it and zooms every window; each window takes it on `dom-ready`. The keys (Ctrl or Cmd with =, -, 0) are heard in `src/ui/Comfort.tsx`, not in the menu, whose View items only show them (`registerAccelerator: false`). `settings.still` puts `data-still="1"` on the root: `src/comfort.css` cuts every animation and transition to one millisecond, and script code asks `reduced()` in `src/lib/still.ts`, which is true for that or for the system's own setting. Use `reduced()`, not `matchMedia`, for any new motion in script.

## Sturdiness (drafts, error log, reload, update notes)

- `electron/keep.ts`: `Drafts` keeps each room's unsent message box in `data/drafts.json` (written within 600 ms, at once on quit); the window sends `draft:save` from `src/lib/drafts.ts` and `hydrate`s from `drafts` before it draws, so the main copy wins over the page's lazily written storage. `ErrorLog` appends the main process's errors (and the window's `error:log`) to `errors.log` in the profile folder, moved to `.old` at 200 KB; Settings has an Open row (`log:open`). `Revive` allows one reload per window per minute.
- A page that dies (`render-process-gone`) is reloaded by `createWindow`; the window asks `page:back` at start and says so in a toast.
- `UpdateState` `error` carries `during: 'download'` and the version when a download failed: `Notices.tsx` shows it with Retry (`update:check`). A failed check stays quiet there.
- The first row of Updates in Settings (`UpdateRow`) says which version runs and has one button for whatever comes next: look, download, restart, or the download page. `none` carries when that was looked up, as Wolfpack only looks by itself at the start, every four hours, and on coming back after an hour. A copy from the Microsoft Store (`store`) or run from its source (`source`) has no button. The window keeps the state in `desk.ts`, and `restartToUpdate` there waits until no room works.
- `settings.seenVersion` tells the app when the version changed; `env.updated` makes `src/ui/Updated.tsx` show one line on Home. The app has no release notes, so it says only the versions.

## Controls in the app's own look

The browser draws nothing of its own in the window. `src/ui/Picker.tsx` has `Picker` (a value from a list, in place of `<select>`: a `button[role=combobox]` with the `.select` field look; its list is the `.menu` raised into the top layer with `popover="manual"`, and focus stays on the field, which points at the row with `aria-activedescendant`. Enter, Space, Alt+Down and F4 open it, arrows, Page, Home and End move, typing jumps (`move` and `seek` in `src/lib/controls.ts`), Escape closes, Tab takes the row), `Suggest` (a typed field with suggestions, in place of `<datalist>`) and `TimeField` (HH:MM, 24 hours, typed as people write it). A picker's field reserves the width of its longest labels (`widest` in `src/lib/controls.ts`), so it does not change width with the choice. `src/controls.css` draws checkboxes, menu ticks, sliders, colour wells, number fields without spinners, placeholders, resize grips and the minus of an open `summary`, and sizes the picker beside the fields of the Agents sheets, Later and the canvas inspector; `src/phonefields.css` does the phone page's fields (no search look, no iOS inner shadow, Firefox's thin bar). Scrollbars are one look everywhere, menus included (styles.css: 8 px, a 4 px `--thumb` thumb while the pointer is over the box; in a `.menu` the thumb shows whenever it scrolls; the terminal's own bar is narrowed to match). Chromium draws a bar again only when its box's own style changes, so `:hover{--hovered:1}` (a registered, not inherited property that draws nothing) is what makes the hover thumb appear: keep it when touching the scrollbar rules. A global key handler leaves a focused `[role=combobox]` its keys (`Viewer.tsx`, `Canvas.tsx`). `test/lab/probes/controls.mjs` fails on any `<select>`, `<datalist>` or date or time input, on a control whose font, corners, height or colours do not come from the tokens, on a `summary` with the browser's triangle and on a scrollbar wider than 10 px or set by the standard `scrollbar-*` properties (which bring the system's bar back). Tooltips from `title` are still the system's.

## Hints

Every `title` shows as the app's own hint (`src/lib/tips.ts`, `src/tips.css`), never as the system's tooltip. A title moves to `data-tip` as soon as it is set and an empty `title` stays behind, so React can still change or remove it and the hint follows. A screen reader hears what it heard before: a control with no name of its own gets the hint as `aria-label`, any other as `aria-description` (`data-tip-own` says which, so only those are ever taken back). Frames keep their titles, which are their names. The hint shows after 550 ms of pointing, at once for the keyboard and for the next button along a row, can be pointed at itself, and goes with Esc, a press, a scroll or leaving. `test/lab/probes/tips.mjs` checks that no page leaves a title for the system. Checks find a control by its hint with `[data-tip=...]`.
