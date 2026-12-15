import User, { userEmailIndex } from "../models/User.js";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Subscription from "../models/Subscription.js";
import SubscriptionPlan from "../models/SubscriptionPlan.js";

// Keep real email addresses unique throughout this explicit maintenance step.
export async function prepareCharacterAccountIndexes() {
  await User.collection.createIndex({ email: 1 }, userEmailIndex);
  await removeLegacyUserEmailIndex();
  await Promise.all([CharacterApplication, CharacterProfile, Subscription, SubscriptionPlan].map(model => model.createIndexes()));
}

export async function removeLegacyUserEmailIndex() {
  const indexes = await User.listIndexes();
  const legacy = indexes.find(index => index.name === "email_1");
  if (legacy) {
    if (legacy.key.email !== 1 || Object.keys(legacy.key).length !== 1 ||
        !legacy.unique || legacy.sparse || legacy.partialFilterExpression || legacy.collation) {
      throw new Error("Unexpected users.email_1 definition; inspect the index before proceeding.");
    }
    try {
      await User.collection.dropIndex(legacy.name);
    } catch (error) {
      if (error.code !== 27) throw error;
    }
  }
}
