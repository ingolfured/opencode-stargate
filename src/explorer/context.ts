import { lstat } from "node:fs/promises"
import { dirname, relative } from "node:path"
import type { Actions, Choice } from "../common/actions.js"
import { copy } from "../common/host.js"
import type { Row } from "../common/files.js"
import { compareFiles } from "../git/inspect.js"

export function scope(path: string, marks: ReadonlySet<string>) {
  return marks.has(path) ? [...marks] : [path]
}
async function identities(paths: string[]) {
  const ids: string[] = []
  for (let i = 0; i < paths.length; i += 16) {
    const chunk = await Promise.all(
      paths.slice(i, i + 16).map(async (p) => {
        const s = await lstat(p)
        return [s.dev, s.ino, s.ctimeMs].join("/")
      }),
    )
    ids.push(...chunk)
  }
  return ids.join("|")
}
export function treeActions(
  ui: Actions,
  row: Row,
  root: string,
  marks: ReadonlySet<string>,
  origins: ReadonlyMap<string, string>,
  media: boolean,
  staged: boolean,
  run: (key: string, paths: string[]) => unknown,
  point?: { x: number; y: number },
) {
  const paths = scope(row.path, marks),
    count = paths.length,
    group = count > 1
  const title = group ? count + " selected items" : relative(root, row.path)
  const snapshot = identities(paths).catch(() => "")
  const action = (name: string, key: string, hint?: string): Choice => ({
    name,
    hint,
    run: async () => {
      const first = await snapshot
      if (!first || first !== (await identities(paths))) throw Error("Selection changed")
      return run(key, paths)
    },
  })
  const menu: Choice[] = [action(group ? "Ask about " + count + "…" : "Ask OpenCode…", "ask")]
  const compare = (list: string[]) =>
    ui.load("Comparing…", async (signal) => ({
      title: "Compare · first → second",
      diff: true,
      body: await compareFiles(
        list,
        list.map((p) => origins.get(p) ?? root),
        signal,
      ),
      items: [
        {
          name: "Reverse order",
          run: (): Promise<void> => {
            return compare([...list].reverse())
          },
        },
      ],
    }))
  if (row.link)
    return ui.menu(title, [{ name: "Link", disabled: "Links are read-only", run: () => {} }], point)
  if (staged)
    menu.push(
      action("Paste into " + (relative(root, row.folder ? row.path : dirname(row.path)) || "./"), "pp", "pp"),
      action("Cancel staging", "cancel"),
    )
  else {
    if (count === 2) menu.push({ name: "Compare files", run: () => compare(paths) })
    if (!group) {
      if (row.folder)
        menu.push(
          action("Find in folder…", "find"),
          action("New file…", "a", "a"),
          action("New folder…", "A", "A"),
          action("Set as root", "C", "C"),
          action("Bookmark", "B", "B"),
        )
      else {
        if (!media) menu.push(action("Edit in Vim", "return", "Enter"))
        menu.push(action("Open in default app", "external", "o"))
      }
    }
    menu.push(action("Rename…", "cw", "cw"), action("Copy", "yy", "yy"), action("Move", "dd", "dd"))
  }
  menu.push({
    name: "Copy relative path" + (group ? "s" : ""),
    run: () => copy(paths.map((p) => relative(root, p)).join("\n")),
  })
  if (!staged)
    menu.push({
      name: "More…",
      run: () =>
        ui.menu(
          title,
          [
            action("Copy files to clipboard", "Y", "Y"),
            action("Move to Wastebasket", "delete", "Delete"),
            action("Undo last trash", "u", "u"),
          ],
          point,
        ),
    })
  ui.menu(title, menu, point)
}
