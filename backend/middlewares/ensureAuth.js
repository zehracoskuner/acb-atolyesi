import User from "../models/User.js";
import { validWebSession, hashSession, requestSession } from "../services/authSession.js";
import { hasCurrentTerms, TERMS_VERSION } from "../config/terms.js";
import { isHumanAccount } from "../config/accountTypes.js";

function authenticate(optional, allowPending = false) {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.vary("Cookie");
    res.vary("Authorization");
    delete req.user;
    const reject = (status, message) => optional ? next() : res.status(status).json({ message });
    try {
      const credential = requestSession(req);
      if (!credential) return reject(401, 'Giriş yapmanız gerekiyor.');
      const decoded = credential.claims;
      const user = await User.findById(decoded.id).select("_id accountType email role profileComplete termsVersion termsAcceptedAt birthYear matureAcknowledgements +blockedCharacters sifreHash").lean();
      if (user && !isHumanAccount(user)) return reject(401, "Geçersiz oturum.");
      if (!user) return reject(401, "Yetkisiz veya token geçersiz.");
      if (!await validWebSession(decoded, user)) return reject(401, "Oturumunuz sona erdi. Lütfen yeniden giriş yapın.");
      req.webSession = credential.web;
      req.sessionHash = hashSession(decoded.sid);
      if (user.role === "banned") return reject(403, "Hesabınız askıya alınmış.");
      const profileIncomplete = user.profileComplete === false || !Number.isInteger(user.birthYear);
      if (!allowPending && (!hasCurrentTerms(user) || profileIncomplete)) {
        // Public reads remain available as anonymous reads, without member privileges.
        if (optional) return next();
        return res.status(403).json({
          code: profileIncomplete ? "PROFILE_INCOMPLETE" : "TERMS_ACCEPTANCE_REQUIRED",
          message: profileIncomplete
            ? "Profilinizi tamamlayıp güncel sözleşmeyi kabul edin."
            : "Devam etmek için güncel Kullanıcı Sözleşmesi'ni kabul edin.",
          currentTermsVersion: TERMS_VERSION,
        });
      }
      req.user = { id: String(user._id), email: user.email, role: user.role ?? "user", birthYear: user.birthYear,
        matureAcknowledgements: user.matureAcknowledgements || [], blockedCharacters: user.blockedCharacters || [] };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export const optionalAuth = authenticate(true);
// Only identity/me, profile completion and explicit terms acceptance use this.
export const ensureIdentity = authenticate(false, true);
export default authenticate(false);
