import { twoPagePdf } from "../../support/pdf.js"
import test from "node:test"
import assert from "node:assert/strict"
import { access, symlink, truncate, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { thumbnail, previewImages, detailSize } from "../../../dist/explorer/thumbnail.js"
import { tempDirectory } from "../../support/temp.js"

test("thumbnails fit the terminal, reuse unchanged paths and respect cache invalidation", async (t) => {
  const root = await tempDirectory(t)
  const svg = join(root, "test.svg")
  const raster = join(root, "[1] & name.png")
  const signal = new AbortController().signal
  await writeFile(
    svg,
    '<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1000"><rect width="100%" height="100%" fill="red"/></svg>',
  )
  const first = await thumbnail(svg, root, signal)
  assert.equal(first.bytes.readUInt32BE(16), 800)
  assert.equal(first.bytes.readUInt32BE(20), 400)
  await writeFile(raster, first.bytes)
  const target = { width: 320, height: 240 }
  const small = await thumbnail(raster, root, signal, undefined, target)
  assert.equal(small.bytes.readUInt32BE(16), 320)
  assert.equal(small.bytes.readUInt32BE(20), 160)
  assert.equal(await thumbnail(raster, root, signal, small, target), small)
  await writeFile(raster, "broken")
  await assert.rejects(thumbnail(raster, root, signal, small), /No thumbnail/)
})

test("invalid or cancelled previews never follow links or accept arbitrary file types", async (t) => {
  const root = await tempDirectory(t)
  const signal = new AbortController().signal
  const path = join(root, "photo.jpg")
  await writeFile(path, "")
  await symlink(path, join(root, "alias.jpg"))
  await assert.rejects(thumbnail(join(root, "alias.jpg"), root, signal), /Link/)
  await assert.rejects(thumbnail(path, join(root, "sub"), signal), /Outside/)
  await assert.rejects(thumbnail(join(root, "file.md"), root, signal), /Outside/)
  await assert.rejects(thumbnail(path, root, AbortSignal.abort()), { name: "AbortError" })
  await truncate(path, 65 * 1024 * 1024)
  await assert.rejects(thumbnail(path, root, signal), /Preview limit/)
})

test("PDF previews default to page one and fit the requested page without reusing a different page", async (t) => {
  const root = await tempDirectory(t)
  const file = join(root, "report & notes.PDF")
  await writeFile(file, twoPagePdf())
  const signal = new AbortController().signal
  for (const compact of [true, false]) {
    const target = compact ? { width: 320, height: 240 } : undefined
    const first = await thumbnail(file, root, signal, undefined, target)
    const second = await thumbnail(file, root, signal, first, target, 2)
    assert.deepEqual([first.page, first.width, first.height], compact ? [1, 160, 320] : [1, 400, 800])
    assert.deepEqual([second.page, second.width, second.height], compact ? [2, 320, 160] : [2, 800, 400])
    assert.equal(await thumbnail(file, root, signal, second, target, 2), second)
  }
  for (const page of [0, -1, 1.5, 3, Infinity])
    await assert.rejects(thumbnail(file, root, signal, undefined, undefined, page))
  await writeFile(file, "%PDF-broken")
  await assert.rejects(thumbnail(file, root, signal), /No thumbnail/)
})

test("settled previews refine page one, skip small panes and cancel on navigation", async (t) => {
  const root = await tempDirectory(t)
  const file = join(root, "test.pdf")
  await writeFile(file, twoPagePdf())
  const store = previewImages()
  const pane = { width: 2200, height: 1800 }
  const images = []
  const show = (image) => images.push(image)
  const signal = new AbortController().signal
  await store.load(file, root, signal, pane, show)
  assert.deepEqual(
    images.map((i) => i.height),
    [800, 1600],
  )
  assert.equal(store.has(file), true)
  assert.equal(detailSize(images[0], { width: 500, height: 720 }), undefined)
  assert.equal(detailSize(images[1], pane), undefined)
  const c = new AbortController()
  await store.load(file, root, c.signal, pane, (img) => {
    show(img)
    c.abort()
  })
  assert.equal(images.length, 3)
  assert.equal(images[2], images[0])
  await store.load(file, root, signal, undefined, show)
  assert.equal(images.length, 4)
  assert.equal(images[3].height, 320)
  await store.load(file, root, signal, pane, show)
  assert.equal(images[5], images[1])
})

test("PDF cursor clamps at either end, sharpens the requested page and aborts stale turns", async (t) => {
  const root = await tempDirectory(t)
  const file = join(root, "pages.pdf")
  await writeFile(file, twoPagePdf())
  const store = previewImages()
  const controller = new AbortController()
  t.after(() => controller.abort())
  const frames = []
  const flip = store.watch(
    file,
    root,
    controller.signal,
    () => ({ width: 1800, height: 1800 }),
    (image) => frames.push(image),
    assert.fail,
    5,
  )
  // Navigation can start even before the initial decode completes.
  flip(1)
  await t.waitFor(() => assert.equal(frames.at(-1)?.pages, 2), { timeout: 3000 })
  await t.waitFor(() => assert.equal(frames.at(-1)?.width, 1600), { timeout: 3000 })
  assert.equal(frames.at(-1).page, 2)
  assert.ok(store.has(file, 1) && store.has(file, 2))
  flip(1)
  flip(-1)
  flip(-1)
  await t.waitFor(() => assert.equal(frames.at(-1)?.page, 1))
  const before = frames.length
  flip(1)
  controller.abort()
  flip(-1)
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(frames.length, before)
})

test("missing PDF metadata leaves navigation usable and a failed page turn keeps the previous frame", async (t) => {
  const root = await tempDirectory(t)
  const file = join(root, "pages.pdf")
  await writeFile(file, twoPagePdf())
  await writeFile(join(root, "pdfinfo"), '#!/bin/sh\n: > "$0.attempt"\nexit 1\n', { mode: 0o755 })
  const original = process.env.PATH
  process.env.PATH = root + ":" + original
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    process.env.PATH = original
  })
  const frames = []
  const flip = previewImages().watch(
    file,
    root,
    controller.signal,
    () => undefined,
    (image) => frames.push(image),
    assert.fail,
    0,
  )
  await t.waitFor(() => access(join(root, "pdfinfo.attempt")), { timeout: 3000 })
  flip(1)
  await t.waitFor(() => assert.equal(frames.at(-1)?.page, 2))
  assert.equal(frames.at(-1).pages, undefined)
  flip(1)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(frames.at(-1).page, 2)
  flip(-1)
  await t.waitFor(() => assert.equal(frames.at(-1)?.page, 1))
})
