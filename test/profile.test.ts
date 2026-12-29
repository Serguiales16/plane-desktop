import assert from 'node:assert/strict'
import test from 'node:test'
import { profileAction, profileBounds } from '../src/main/profile-policy.ts'

const area = {width:1000, height:800}
test('inline profile follows zoom and stays in the client area', () => {
  assert.deepEqual(profileBounds([200,80,700,600],1.25,area), {x:250,y:100,width:750,height:700})
  assert.deepEqual(profileBounds([0,150,640,420],1,area), {x:0,y:150,width:640,height:420})
})
test('hidden and invalid panes cannot request a surface', () => {
  for (const rect of [null, [], [0,0,500,500], [0,60,-1,300], [NaN,30,400,400], [990,120,400,400], [1,40,400,Infinity]])
    assert.equal(profileBounds(rect,1,area), undefined)
})
test('inline settings cannot use capture or queue IPC', () => {
  for (const key of ['save','submit','retry','pick','clip','screen','open','close','compact','discard','search']) assert.ok(!profileAction(key))
  for (const key of ['configure','snapshot','model','update','voice','logout']) assert.ok(profileAction(key))
})
