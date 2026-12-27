# Birch plugins

Agent plugins for [Birch](https://www.birch.build/), the desktop developer tool for managing multiple coding agents and integrating them into the development workflow. They let Birch show, for each workspace, what the agent running there is doing: ready, working, waiting for you, done, or stopped with an error.

| Plugin | Agent | Directory | Marketplace manifest |
| --- | --- | --- | --- |
| `birch-status` | [Claude Code](https://code.claude.com/) | [`claude-code/`](claude-code/) | [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) |
| `birch-status` | [Codex](https://developers.openai.com/codex/) | [`codex/`](codex/) | [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json) |

Both marketplaces are named `birch`, so the plugin id is `birch-status@birch` in either agent.

## What the plugins do

Each plugin registers hooks for the agent's lifecycle events (session start, prompt submitted, tool use, waiting for permission or input, turn finished, session end, sub-agents starting and stopping).
Each hook invokes the birch command-line tool that ships with Birch. The CLI passes the event to the running Birch app. The Claude Code plugin also adds a `/birch` command that continues the current session in a Birch app. The per-plugin READMEs list every hook and what Birch shows for it.

**The plugins make no network requests.** The hooks pass the agent's payload — including the session ID, working directory, and event details - to the Birch app running on the same computer over a local named pipe. If Birch isn't running, the hooks exit silently within a second.

[`claude-control/`](claude-control/) holds two more Claude Code plugins that no marketplace lists. They do nothing by themselves: Birch passes its own copy of them to a session it starts, with the address of a private local socket, so that its owner can send that session a message, answer its question or stop its turn, with the commands that turn left running, from another device of theirs. Their part is experimental and off in every Birch release.

In such a session the two read what decides whether the agent asks before it acts: the permission mode and rules, the sites and paths allowed for this session, the `sandbox` settings, the `PreToolUse` and `PermissionRequest` hooks of the settings as they are written there (with their commands, and so with anything secret in a command), the names of the plugins, which settings switch a plugin called `birch-status` on or off or name a marketplace `birch`, what each plugin called `birch-status` brings (its folder, its hooks, servers and monitors with their commands, arguments and addresses, and the names of its other parts), and the folders added to the workspace. They also read the agent's question and the answer Claude took, whether the agent is working or at rest, what kind of dialog it waits on, whether something still runs in its background, whether somebody stopped it at the computer, how the input line is edited (`editorMode`, in Claude's settings or, where those name none, in its older file `.claude.json` or `.config.json`, of which nothing else is used), whether Claude signs in at an address of its own (`CLAUDE_CODE_CUSTOM_OAUTH_URL`, for the name of that file), and whether voice dictation is on. With all this they name the session, the Birch tab and the turn by their ids, and the folder of Claude's configuration, where Birch looks for your keyboard shortcuts (`keybindings.json`). In such a session they turn off Claude's survey about the session, which a figure typed on an empty line would answer: they set `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY` for that Claude and for whatever it starts afterwards.

In what a command, a slash command or a web fetch put out they look for the words with which Claude's sandbox refuses a site, a path or a local port, to know that Claude will ask about it; nothing of the output leaves the session. They send the rest over that local socket to the Birch that started the session, and nowhere else. Birch passes on to the owner's other device the agent's question and what became of it, whether the agent is working, whether something still runs in its background, and whether somebody stopped it at the computer. Of the settings it passes on only the permission mode, and whether something in them may let the agent act without asking.

The `birch` command must be on your `PATH`; Birch can install it from **Settings -> Status
integrations**.

## Installing

**You normally don't need to.** Birch installs and updates these plugins itself from **Settings -> Status integrations**, and offers them when you first use each agent. Birch bundles a pinned copy of this repository, writes it to its data directory, and registers that copy with each agent as a local marketplace. The installed plugin therefore always matches the Birch version you run, and installation requires no network access.

To install a plugin by hand instead:

```bash
# Claude Code
claude plugin marketplace add BirchHQ/birch-plugins
claude plugin install birch-status@birch

# Codex
codex plugin marketplace add BirchHQ/birch-plugins
codex plugin add birch-status@birch
```

Start a new agent session afterwards. Codex also asks you to review and trust the new hooks: open `/hooks` in the new session.

## Changing a plugin

Run `.github/check.sh` before a commit. It looks for the faults that keep a plugin from loading without a word: by the text of the plugins, and by `claude plugin validate --strict` where Claude Code is on the `PATH` (or `CLAUDE` names it).

## Reporting a security issue

Use [private vulnerability reporting](https://github.com/BirchHQ/birch-code/security/advisories/new). Do not open a public issue for a suspected vulnerability. See [SECURITY.md](SECURITY.md).
