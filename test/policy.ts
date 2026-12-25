import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify } from '../electron/policy'

const win = process.platform === 'win32'
const root = win ? 'C:\\Users\\pc\\Documents\\project' : '/home/me/project'
const kind = (c: string) => classify(c, root, root).kind

test('policy: cmd /c is looked into like sh -c, and its switches are no folders', { skip: !win }, () => {
  assert.equal(kind('cmd /c "npm.cmd test > .wt\\logs\\test.log 2>&1"'), 'write')
  assert.equal(kind('cmd.exe /s /c "copy a.txt b.txt"'), 'write')
  assert.equal(kind('cmd /c npm test'), 'write')
  assert.equal(kind('cmd /c "echo hi > C:\\Windows\\x.txt"'), 'outside')
})

test('policy: a wipe wrapped in cmd /c is as blocked as without it', { skip: !win }, () => {
  assert.equal(kind('rd /s /q C:\\'), 'blocked')
  assert.equal(kind('cmd /c "rd /s /q C:\\"'), 'blocked')
  assert.equal(kind('cmd /c rd /s /q C:\\'), 'blocked')
  assert.equal(kind('cmd.exe /s /c "rd /s /q C:\\"'), 'blocked')
})

test("policy: a Windows program's switches are no folders, its paths still count", { skip: !win }, () => {
  assert.equal(kind('robocopy node_modules .wt\\x\\node_modules /E /MT:32 /XJ'), 'write')
  assert.equal(kind('robocopy node_modules D:\\elsewhere /E'), 'outside')
  // Paths as Git Bash writes them stay paths.
  assert.equal(kind('cp a.txt /tmp/b.txt'), 'outside')
  assert.equal(kind('cp a.txt /c/Windows/b.txt'), 'outside')
  assert.equal(kind('cp a.txt /tmp'), 'outside')
})

test('policy: sh -c is still looked into', () => {
  assert.equal(kind("bash -c 'echo hi > out.txt'"), 'write')
  assert.equal(kind("sh -c 'echo hi > ../elsewhere.txt'"), 'outside')
})
