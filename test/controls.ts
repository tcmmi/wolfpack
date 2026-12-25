import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clockOf, days, move, seek, stepClock, widest } from '../src/lib/controls'

const items = (...labels: string[]) => labels.map((label) => ({ label, disabled: label.startsWith('-') }))

test('arrows step through the list, stop at its ends and pass over what cannot be chosen', () => {
  const list = items('Night', 'Day', '-Off', 'Dusk')
  assert.equal(move(list, 0, 1), 1)
  assert.equal(move(list, 1, 1), 3, 'the one that cannot be chosen is passed over')
  assert.equal(move(list, 3, 1), 3, 'the last stays the last')
  assert.equal(move(list, 0, -1), 0, 'the first stays the first')
  assert.equal(move(list, 3, -1), 1)
  assert.equal(move(list, 1, 10), 3, 'a page down stops at the end')
  assert.equal(move(list, 3, -10), 0)
  assert.equal(move(list, -1, 1), 0, 'with nothing chosen yet, down takes the first')
  assert.equal(move(items('-a', 'b', '-c'), 0, 0), 1, 'Home lands on the first that can be chosen')
  assert.equal(move(items('a', 'b', '-c'), 2, 0), 1, 'End lands on the last that can be chosen')
  assert.equal(move([], 0, 1), -1)
  assert.equal(move(items('-a'), 0, 1), -1)
})

test('typing finds the choice that starts with what was typed, as a select does', () => {
  const days = items('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')
  assert.equal(seek(days, 0, 't'), 1)
  assert.equal(seek(days, 1, 't'), 3, 'the same letter again goes on to the next one')
  assert.equal(seek(days, 3, 't'), 1, 'and round to the start')
  assert.equal(seek(days, 1, 'tt'), 3, 'a letter pressed twice is the next one, not a word')
  assert.equal(seek(days, 0, 'th'), 3, 'two letters narrow it')
  assert.equal(seek(days, 3, 'th'), 3, 'and keep the one that already fits')
  assert.equal(seek(days, 0, 'SU'), 6, 'case does not matter')
  assert.equal(seek(days, 2, 'x'), -1, 'nothing fits: nothing moves')
  assert.equal(seek(items('100%', '-110%', '125%'), 0, '1'), 2, 'what cannot be chosen is not found')
  assert.equal(seek(items('80%', '90%', '100% (usual)'), -1, '1'), 2)
})

test('a time is typed the way people write it and kept as 24 hour HH:MM', () => {
  const cases: [string, string | null][] = [
    ['22:00', '22:00'], ['7', '07:00'], ['07', '07:00'], ['730', '07:30'], ['0730', '07:30'], ['7:30', '07:30'],
    ['7.30', '07:30'], ['19 45', '19:45'], ['2200', '22:00'], [' 9:05 ', '09:05'], ['0', '00:00'], ['23:59', '23:59'],
    ['24:00', null], ['12:60', null], ['7:5', null], ['', null], ['ab', null], ['10 pm', null], ['1:2:3', null], ['12345', null],
  ]
  for (const [typed, want] of cases) assert.equal(clockOf(typed), want, JSON.stringify(typed))
})

test('arrow keys move a time by the hour or the minute, round the clock', () => {
  assert.equal(stepClock('22:00', 'hour', 1), '23:00')
  assert.equal(stepClock('23:30', 'hour', 1), '00:30')
  assert.equal(stepClock('00:00', 'minute', -1), '23:59')
  assert.equal(stepClock('07:59', 'minute', 1), '08:00')
  assert.equal(stepClock('nonsense', 'hour', 1), '01:00', 'a broken time starts again from midnight')
})

test('Later offers today, tomorrow and then each day by its name and date', () => {
  // A Tuesday evening, so the list runs over the end of the month and the year.
  const now = new Date(2026, 11, 29, 21, 15)
  const list = days(now, 10)
  assert.equal(list.length, 10)
  assert.deepEqual(list.slice(0, 5), [
    { value: '2026-12-29', label: 'Today' },
    { value: '2026-12-30', label: 'Tomorrow' },
    { value: '2026-12-31', label: 'Thursday 31 Dec' },
    { value: '2027-01-01', label: 'Friday 1 Jan' },
    { value: '2027-01-02', label: 'Saturday 2 Jan' },
  ])
  assert.deepEqual(list[9], { value: '2027-01-07', label: 'Thursday 7 Jan' })
  // Across the change to summer time a day is still one calendar day.
  const spring = days(new Date(2027, 2, 27, 12), 3).map((d) => d.value)
  assert.deepEqual(spring, ['2027-03-27', '2027-03-28', '2027-03-29'])
})

test('a field makes room for its longest choice, so it does not change width as the choice changes', () => {
  const sizes = ['80%', '100% (usual)', '200%']
  assert.deepEqual(widest(sizes), sizes, 'a short list keeps every label')
  // Sixty days from a Wednesday: the longest labels have a weekday of nine letters and a two digit day.
  const long = days(new Date(2026, 11, 23, 20), 60).map((d) => d.label)
  const room = widest(long)
  assert.ok(room.length <= 8, `a long list keeps a few labels, not ${room.length}`)
  assert.ok(room.includes('Wednesday 30 Dec'), JSON.stringify(room))
  assert.ok(room.every((l) => long.includes(l)))
  assert.equal(new Set(room).size, room.length, 'each label once')
  assert.deepEqual(widest(['a', 'a', 'bb']), ['a', 'a', 'bb'], 'a short list as it is')
  assert.deepEqual(widest([]), [])
})
