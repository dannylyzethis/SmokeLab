import { randomUUID } from 'node:crypto';
import { expect, test } from './fixture.js';

test('Session references stay local and invalid writes leave no events', async ({ app: { call } }) => {
  const post = (path, body, expected = 201) =>
    call('/batches' + path, 'POST', { request_id: randomUUID(), ...body }, expected);
  const a = await post('', { label: 'First fixture' });
  const b = await post('', { label: 'Second fixture' });
  const first = '/' + a.id;
  const second = '/' + b.id;
  const event = { event_type: 'note', text: 'Only in first' };
  const { events } = await post(first + '/events', event);
  const { phases } = await post(first + '/phases', { name: 'Prep' });
  await post(second + '/events', { ...event, phase_id: phases[0].id }, [404, 422]);
  await post(second + '/events', {
    event_type: 'correction', text: 'Wrong session', supersedes_event_id: events[0].id,
  }, [404, 422]);
  await post(second + '/ingredients', { name: 'Test', amount: '-1' }, 422);
  await post(second + '/events', { event_type: 'measurement', text: 'Temp', value: '34' }, 422);
  await call('/batches' + second + '/events', 'POST', event, 422);
  expect(await call('/batches' + second)).toEqual(b);
  expect((await call('/batches' + first)).events).toEqual(events);
});

test('A retry after later writes replays its receipt without reverting the batch', async ({ app: { call, restart } }) => {
  const start = { request_id: randomUUID(), label: 'Replay fixture' };
  const original = await call('/batches', 'POST', start);
  const path = '/batches/' + original.id;
  const note = { request_id: randomUUID(), event_type: 'note', text: 'First note' };
  const receipt = await call(path + '/events', 'POST', note);
  const latest = await call(path + '/ingredients', 'POST', { request_id: randomUUID(), name: 'Water' });
  await restart();
  expect(await call('/batches', 'POST', start)).toEqual(original);
  expect(await call(path + '/events', 'POST', note)).toEqual(receipt);
  expect(await call(path)).toEqual(latest);
  expect((await call('/batches?status=active&page_size=1')).total).toBe(1);
});
