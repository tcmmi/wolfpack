# Security

Wolfpack runs agents that can read files and run commands. Please report any way around the rules that limit them.

## Reporting

Use **Security → Report a vulnerability** on this repository instead of a public issue. You'll get a reply within a few days.

Examples worth reporting:

- A command that runs in a mode that should refuse it
- A way for an agent to reach outside its folder in Plan, Ask or Auto
- A way for an agent to see or use an app on the PC that you have not allowed, or one that is off limits
- API keys or logins leaving the computer, other than to the company that issued them

## How Wolfpack handles secrets

- Wolfpack seals API keys with the system keychain through Electron's safe storage.
- What `/setup` writes for everyone on a project names the variable a key is in, never the key.
- Agent logins stay with each tool. To show plan limits, Wolfpack reads them and sends them only to the company that issued them. You can turn this off in Settings.
- Wolfpack stores rooms, settings and usage on your computer and uploads none of it.
- When an agent works an app on your PC, pictures of its window go to that agent and the company behind it, like the files it reads. Wolfpack keeps none, unless the agent saves one in the room's folder. Password fields are never filled in, and what they hold is never read.
- Feedback opens as a public issue in your browser, with keys and your home folder path removed first. Nothing is posted until you press the button there.
