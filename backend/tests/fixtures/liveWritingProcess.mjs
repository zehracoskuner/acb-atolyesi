import mongoose from 'mongoose';
import Achievement from '../../models/LiveWritingAchievement.js';
import Text from '../../models/LiveWritingText.js';
import Notification from '../../models/Notification.js';
import { LiveWritingCommand as Command } from '../../models/LiveWritingParticipation.js';
import { LiveWritingResult as Result, LiveWritingReview as Review } from '../../models/LiveWritingReview.js';
import { participantCommand } from '../../services/liveWritingParticipation.js';
import { updateOwnLiveText } from '../../services/liveWritingRoom.js';
import { saveLiveWritingReview } from '../../services/liveWritingReviews.js';
import { advanceLiveWritingReviews } from '../../services/liveWritingReviewResults.js';

const writes = { participation: [Command, 'insertOne'], text: [Text, 'updateOne'], review: [Review, 'updateOne'],
  results: [Result, 'insertMany'], awards: [Achievement, 'bulkWrite'], notices: [Notification, 'bulkWrite'] };
const operations = {
  participation: (id, user, body, now) => participantCommand(id, user, 'join', body, now),
  save: (id, user, body, now) => updateOwnLiveText(id, user, 'save', body, now),
  submit: (id, user, body, now) => updateOwnLiveText(id, user, 'submit', body, now),
  review: (id, user, { assignment, ...body }, now) => saveLiveWritingReview(id, user, assignment, body, now),
  admin: advanceLiveWritingReviews,
};

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = process.env.LIVE_WRITING_TEST_DB;
const send = message => new Promise((resolve, reject) => process.send(message, error => error ? reject(error) : resolve()));
const hold = () => new Promise(() => {});

process.once('message', async ({ operation, event, user, at, body, stop }) => {
  if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri) || !/^review_[a-f\d]{32}$/.test(dbName)) {
    await send({ failure: 'Requires an isolated loopback review database.' });
    process.disconnect();
    return;
  }
  try {
    await mongoose.connect(uri, { dbName });
    if (writes[stop]) {
      const [model, method] = writes[stop];
      const collection = model.collection;
      const original = collection[method];
      collection[method] = async function (...args) {
        const result = await original.apply(this, args);
        if (args.some(arg => arg?.session?.inTransaction())) {
          await send({ reached: stop });
          await hold();
        }
        return result;
      };
    }
    const result = await operations[operation](event, user, body, new Date(at));
    if (stop === 'committed') {
      await send({ reached: stop });
      await hold();
    }
    await send({ result });
  } catch (error) {
    await send({ failure: error.message, status: error.status });
  } finally {
    await mongoose.disconnect();
    if (process.connected) process.disconnect();
  }
});
