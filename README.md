# OpenCode Stargate

**Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.**

[Start with the design and screens](design/README.md) · [15 agreed decisions](design/decisions.md) · [Keyboard guide](design/interaction.md) · [Review rules](design/review.md) · [Verification plan](design/engineering.md)

Stargate is a proposed terminal plugin for OpenCode. It has two independent fullscreen entry points. Each remembers where you left off.

| Milestone | Open with | What it does |
| --- | --- | --- |
| **1 · Explorer** | `Alt+E` or `/sge` | Browse a project, search paths and text, read highlighted code, copy lines and ask the agent a question. |
| **2 · Review** | `Alt+R` or `/sgr` | Review the feature across commits, comment on lines, submit feedback to the agent and check what changed afterwards. |

A clean working tree can still contain a whole feature worth reviewing. Stargate starts from the branch's common ancestor with the base and includes work on disk. When the agent addresses feedback, the next review opens on the changes since submission.

**Status:** Design only. The shortcuts describe the planned experience. There is no installable release. The project will use the MIT licence. The initial scope is local development and feedback to an OpenCode agent. Publishing comments or pull requests to GitHub is outside these milestones.
