import test from "node:test";
import assert from "node:assert/strict";
import {AVAILABILITY_SYNC_MAX_AGE_MS, availabilitySyncFreshness} from "../fanduel-optimizer.js";

const now = Date.parse("2026-12-07T03:49:00Z");

test("availability sync freshness allows the current interval and one missed check", () => {
  const result = availabilitySyncFreshness({
    status:"ok",completedAt:"2026-12-07T03:15:15Z"
  },now);
  assert.equal(AVAILABILITY_SYNC_MAX_AGE_MS,45*60*1000);
  assert.equal(result.fresh,true);
});

test("availability sync freshness blocks an old successful sync", () => {
  const result = availabilitySyncFreshness({
    status:"ok",completedAt:"2026-12-07T03:00:00Z"
  },now);
  assert.equal(result.fresh,false);
});

test("availability sync freshness blocks failures, missing timestamps, and future timestamps", () => {
  assert.equal(availabilitySyncFreshness({status:"error",completedAt:"2026-12-07T03:40:00Z"},now).fresh,false);
  assert.equal(availabilitySyncFreshness({status:"ok"},now).fresh,false);
  assert.equal(availabilitySyncFreshness({status:"ok",completedAt:"2026-12-07T04:00:00Z"},now).fresh,false);
});
