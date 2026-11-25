export const HUMAN_ACCOUNT = "human";
export const CHARACTER_ACCOUNT = "character";

// Documents created before accountType was introduced are human accounts.
export const humanAccounts = { accountType: { $in: [HUMAN_ACCOUNT, null] } };
export const isHumanAccount = user => !!user && (user.accountType == null || user.accountType === HUMAN_ACCOUNT);
