import { once } from 'node:events';
import mongoose from 'mongoose';
import { changeEventStatus } from '../../services/liveWritingEvents.js';
import { extendMeetupBetaTarget } from '../../services/liveWritingMeetupBeta.js';
import { advanceLiveWritingReviews } from '../../services/liveWritingReviewResults.js';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = process.env.LIVE_WRITING_TEST_DB;
if (!process.connected || !/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri) || !/^meetup_beta_[a-f\d]{32}$/.test(dbName)) {
  throw new Error('An isolated loopback beta database is required.');
}
const send = message => new Promise((resolve, reject) => process.send(message, error => error ? reject(error) : resolve()));
try {
  await mongoose.connect(uri, { dbName });
  const command = once(process, 'message');
  await send({ ready: true });
  const [{ method, event, user, body, now }] = await command;
  const at = new Date(now);
  const result = method === 'target' ? await extendMeetupBetaTarget(user, body)
    : method === 'complete' ? await advanceLiveWritingReviews(event, user, body, at)
      : await changeEventStatus(event, body, user, at);
  await send({ result });
} catch (error) {
  await send({ status: error.status, message: error.message });
} finally {
  await mongoose.disconnect();
  process.disconnect();
}
