import User from '../models/User.js';
import { humanAccounts } from '../config/accountTypes.js';
import { resultAppearance, resultThemeAvailable } from '../../shared/liveWritingResultThemes.js';
import { fail } from './liveWritingParticipation.js';

const field = 'liveWritingResultAppearance';
const account = id => ({ _id: id, ...humanAccounts });

function preference(user) {
  if (!user) throw fail(401, 'Hesap artık etkin değil.');
  return resultAppearance(user[field]);
}

export async function readResultAppearance(id) {
  return preference(await User.findOne(account(id)).select(field).lean());
}

export async function updateResultAppearance(id, body) {
  const changes = body && !Array.isArray(body) && typeof body === 'object' ? Object.keys(body) : [];
  if (!changes.length || changes.some(key => !['themeId', 'motion'].includes(key)) ||
      (changes.includes('motion') && typeof body.motion !== 'boolean')) {
    throw fail(400, 'Geçerli bir görünüm tercihi gönderin.');
  }
  if (changes.includes('themeId') && body.themeId !== null && !resultThemeAvailable(body.themeId)) {
    throw fail(400, 'Bu sonuç teması kullanılamıyor.');
  }
  const fields = Object.fromEntries(changes.map(key => [`${field}.${key}`, body[key]]));
  return preference(await User.findOneAndUpdate(account(id), { $set: fields },
    { new: true, runValidators: true, projection: field, timestamps: false }).lean());
}
