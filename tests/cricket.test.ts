import assert from 'node:assert/strict'
import test from 'node:test'
import { playBall } from '../server/cricket.ts'
import type { Outcome, Score } from '../shared/cricket.ts'

function play(...outcomes: Outcome[]) {
  let score: Score | null = null
  for (const outcome of outcomes) score = playBall(score, outcome).score
  assert.ok(score)
  return score
}

const dots: Outcome[] = Array(120).fill('0')
const allOut: Outcome[] = Array(10).fill('W')

test('extras do not consume legal balls, and a free hit survives a wide', () => {
  const score = play('Nb', 'Wd')
  assert.equal(score.freeHit, true)
  assert.equal(score.runs, 2)
  assert.equal(score.overs, '0.0')
  assert.equal(score.batters[0].balls, 0)
  assert.equal(score.bowlers[0].balls, 0)
  const next = playBall(score, 'W')
  assert.equal(next.delivery.ball, 1)
  assert.equal(next.delivery.outcome, '0')
  assert.equal(next.score.wickets, 0)
  assert.equal(next.score.freeHit, false)
  assert.equal(next.score.runRate, 12)
  assert.equal(score.legalBalls, 0)
})

test('scores a mixed over and rotates strike and bowling at the right time', () => {
  const score = play('4', '1', 'Wd', '6', 'W', '2', '0')
  assert.equal(score.runs, 14)
  assert.equal(score.extras, 1)
  assert.equal(score.overRuns, 14)
  assert.equal(score.wickets, 1)
  assert.equal(score.overs, '1.0')
  assert.equal(score.runRate, 14)
  assert.equal(score.batters[0].strikeRate, 250)
  assert.equal(score.batters[0].fours, 1)
  assert.equal(score.batters[1].sixes, 1)
  assert.equal(score.batters[1].out, true)
  assert.equal(score.batters[2].runs, 2)
  assert.equal(score.bowlers[0].economy, 14)
  assert.equal(score.bowlers[0].wickets, 1)
  const { delivery, score: next } = playBall(score, '2')
  assert.equal(delivery.batter, score.batters[0].name)
  assert.equal(delivery.bowler, score.bowlers[1].name)
  assert.equal(delivery.over, 2)
  assert.equal(delivery.ball, 1)
  assert.equal(next.overRuns, 2)
  assert.deepEqual(next.thisOver, ['2'])
  assert.equal(next.runRate, 13.71)
})

test('odd runs on ball six swap ends twice and a last-ball wicket changes the partner', () => {
  const five = dots.slice(0, 5)
  const single = play(...five, '1')
  assert.equal(single.striker, 0)
  const extra = play(...five, 'Wd')
  assert.equal(extra.overs, '0.5')
  assert.equal(extra.striker, 0)
  const wicket = playBall(extra, 'W').score
  assert.equal(wicket.striker, 1)
  assert.equal(wicket.nonStriker, 2)
})

test('all out starts a chase, winning extras end it and the demo loops', () => {
  const first = play('6', ...allOut)
  assert.equal(first.finished, true)
  assert.equal(first.wickets, 10)
  assert.equal(first.result, null)
  const second = playBall(first, '6').score
  assert.equal(second.team, 'Australia')
  assert.equal(second.target, 7)
  assert.equal(second.requiredRate, 0.05)
  assert.equal(second.firstInnings?.wickets, 10)
  const win = playBall(second, 'Wd').score
  assert.equal(win.result, 'Australia won by 10 wickets')
  assert.equal(win.legalBalls, 1)
  assert.equal(win.requiredRate, null)
  const restart = playBall(win, '1').score
  assert.equal(restart.innings, 3)
  assert.equal(restart.team, 'India')
  assert.equal(restart.target, null)
  assert.equal(restart.firstInnings, null)
  assert.equal(restart.overs, '0.1')
  assert.equal(restart.runs, 1)
  assert.equal(restart.lastResult, win.result)
})

test('T20 ends after 120 legal balls per innings with ties or a winning margin', () => {
  const first = play('Wd', ...dots)
  assert.equal(first.overs, '20.0')
  assert.ok(first.bowlers.every((bowler) => bowler.balls === 24))
  assert.equal(play('1', ...dots.slice(1), ...dots).result, 'India won by 1 run')
  assert.equal(play(...dots, ...dots).result, 'Match tied')
  assert.equal(play('4', ...allOut, '3', ...allOut).result, 'India won by 1 run')
  assert.equal(play(...dots, ...dots.slice(1), '4').result, 'Australia won by 10 wickets')
})
